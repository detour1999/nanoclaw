import fs from 'fs';
import path from 'path';

import { CronExpressionParser } from 'cron-parser';

import {
  DATA_DIR,
  DOCS_TASKS_DIR,
  GROUPS_DIR,
  IPC_POLL_INTERVAL,
  REPO_ROOT,
  TIMEZONE,
} from './config.js';
import { executeSSHLocalhost, shellQuote } from './ssh-helper.js';
import { BOOKDROP_TIMEOUT_MS, describeBookDropFailure } from './bookdrop.js';
import {
  buildSecretHint,
  formatSecretMiss,
  parseOpReference,
  pickSearchVaults,
  pickSecretField,
  rankCandidateTitles,
  OpField,
  SecretCandidate,
  VaultItemSummary,
} from './op-secrets.js';
import { ExistingItem, planSecretSave } from './op-save.js';
import { AvailableGroup } from './container-runner.js';
import { createTask, deleteTask, getTaskById, updateTask } from './db.js';
import { isValidGroupFolder, resolveGroupIpcPath } from './group-folder.js';
import { logger } from './logger.js';
import {
  parseTaskDoc,
  renderTaskDoc,
  substituteVars,
  TaskDocFrontmatter,
} from './task-doc.js';
import { RegisteredGroup } from './types.js';

export interface IpcDeps {
  sendMessage: (jid: string, text: string) => Promise<void>;
  sendDocument: (
    jid: string,
    filePath: string,
    caption?: string,
  ) => Promise<void>;
  registeredGroups: () => Record<string, RegisteredGroup>;
  registerGroup: (jid: string, group: RegisteredGroup) => void;
  syncGroups: (force: boolean) => Promise<void>;
  getAvailableGroups: () => AvailableGroup[];
  writeGroupsSnapshot: (
    groupFolder: string,
    isMain: boolean,
    availableGroups: AvailableGroup[],
    registeredJids: Set<string>,
    allowedTargetJids?: string[],
  ) => void;
}

let ipcWatcherRunning = false;
// Circuit breaker: prevent runaway task delegation loops.
// Tracks per-(sourceGroup, targetFolder) dispatch timestamps in a rolling window.
// Configurable via CIRCUIT_BREAKER_WINDOW_MS, CIRCUIT_BREAKER_MAX_TASKS env vars.
const CB_WINDOW_MS = parseInt(
  process.env.CIRCUIT_BREAKER_WINDOW_MS || '1800000',
  10,
); // 30 min
const CB_MAX_TASKS = parseInt(
  process.env.CIRCUIT_BREAKER_MAX_TASKS || '10',
  10,
);
const cbDispatchLog = new Map<string, number[]>();

function circuitBreakerAllow(
  sourceGroup: string,
  targetFolder: string,
): boolean {
  const key = sourceGroup + '|' + targetFolder;
  const now = Date.now();
  const cutoff = now - CB_WINDOW_MS;
  const timestamps = (cbDispatchLog.get(key) ?? []).filter((t) => t > cutoff);
  if (timestamps.length >= CB_MAX_TASKS) {
    return false; // tripped
  }
  timestamps.push(now);
  cbDispatchLog.set(key, timestamps);
  return true;
}

export function startIpcWatcher(deps: IpcDeps): void {
  if (ipcWatcherRunning) {
    logger.debug('IPC watcher already running, skipping duplicate start');
    return;
  }
  ipcWatcherRunning = true;

  const ipcBaseDir = path.join(DATA_DIR, 'ipc');
  fs.mkdirSync(ipcBaseDir, { recursive: true });

  const processIpcFiles = async () => {
    // Scan all group IPC directories (identity determined by directory)
    let groupFolders: string[];
    try {
      groupFolders = fs.readdirSync(ipcBaseDir).filter((f) => {
        const stat = fs.statSync(path.join(ipcBaseDir, f));
        return stat.isDirectory() && f !== 'errors';
      });
    } catch (err) {
      logger.error({ err }, 'Error reading IPC base directory');
      setTimeout(processIpcFiles, IPC_POLL_INTERVAL);
      return;
    }

    const registeredGroups = deps.registeredGroups();

    // Build folder→privilege lookups from registered groups
    const folderIsMain = new Map<string, boolean>();
    const folderHasHostAccess = new Map<string, boolean>();
    for (const group of Object.values(registeredGroups)) {
      if (group.isMain) folderIsMain.set(group.folder, true);
      if (group.isMain || group.containerConfig?.hostAccess) {
        folderHasHostAccess.set(group.folder, true);
      }
    }

    for (const sourceGroup of groupFolders) {
      const isMain = folderIsMain.get(sourceGroup) === true;
      const hasHostAccess = folderHasHostAccess.get(sourceGroup) === true;
      const messagesDir = path.join(ipcBaseDir, sourceGroup, 'messages');
      const tasksDir = path.join(ipcBaseDir, sourceGroup, 'tasks');

      // Process messages from this group's IPC directory
      try {
        if (fs.existsSync(messagesDir)) {
          const messageFiles = fs
            .readdirSync(messagesDir)
            .filter((f) => f.endsWith('.json'));
          for (const file of messageFiles) {
            const filePath = path.join(messagesDir, file);
            try {
              const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
              if (data.type === 'message' && data.chatJid && data.text) {
                // Authorization: verify this group can send to this chatJid
                const targetGroup = registeredGroups[data.chatJid];
                if (
                  isMain ||
                  (targetGroup && targetGroup.folder === sourceGroup)
                ) {
                  await deps.sendMessage(data.chatJid, data.text);
                  logger.info(
                    { chatJid: data.chatJid, sourceGroup },
                    'IPC message sent',
                  );
                } else {
                  logger.warn(
                    { chatJid: data.chatJid, sourceGroup },
                    'Unauthorized IPC message attempt blocked',
                  );
                }
              }
              fs.unlinkSync(filePath);
            } catch (err) {
              logger.error(
                { file, sourceGroup, err },
                'Error processing IPC message',
              );
              const errorDir = path.join(ipcBaseDir, 'errors');
              fs.mkdirSync(errorDir, { recursive: true });
              fs.renameSync(
                filePath,
                path.join(errorDir, `${sourceGroup}-${file}`),
              );
            }
          }
        }
      } catch (err) {
        logger.error(
          { err, sourceGroup },
          'Error reading IPC messages directory',
        );
      }

      // Process tasks from this group's IPC directory
      try {
        if (fs.existsSync(tasksDir)) {
          const taskFiles = fs
            .readdirSync(tasksDir)
            .filter((f) => f.endsWith('.json'));
          for (const file of taskFiles) {
            const filePath = path.join(tasksDir, file);
            try {
              const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
              // Delete before processing to prevent restart loops: if a task
              // kills the process (e.g. ssh_localhost running launchctl),
              // the file must already be gone so it isn't re-executed on boot.
              fs.unlinkSync(filePath);
              // Pass source group identity to processTaskIpc for authorization
              await processTaskIpc(
                data,
                sourceGroup,
                isMain,
                hasHostAccess,
                deps,
              );
            } catch (err) {
              logger.error(
                { file, sourceGroup, err },
                'Error processing IPC task',
              );
              // Only move to errors if the file still exists (wasn't already deleted)
              if (fs.existsSync(filePath)) {
                const errorDir = path.join(ipcBaseDir, 'errors');
                fs.mkdirSync(errorDir, { recursive: true });
                fs.renameSync(
                  filePath,
                  path.join(errorDir, `${sourceGroup}-${file}`),
                );
              }
            }
          }
        }
      } catch (err) {
        logger.error({ err, sourceGroup }, 'Error reading IPC tasks directory');
      }
    }

    setTimeout(processIpcFiles, IPC_POLL_INTERVAL);
  };

  processIpcFiles();
  logger.info('IPC watcher started (per-group namespaces)');
}

/** Translate a container path back to a host path. */
function resolveContainerPath(
  containerPath: string,
  groupFolder: string,
  group: RegisteredGroup | undefined,
): string | null {
  // /workspace/group/... → GROUPS_DIR/{folder}/...
  if (containerPath.startsWith('/workspace/group/')) {
    const rel = containerPath.slice('/workspace/group/'.length);
    return path.join(GROUPS_DIR, groupFolder, rel);
  }
  // /workspace/extra/... → look up in additionalMounts
  if (
    containerPath.startsWith('/workspace/extra/') &&
    group?.containerConfig?.additionalMounts
  ) {
    const rel = containerPath.slice('/workspace/extra/'.length);
    const firstSegment = rel.split('/')[0];
    const mount = group.containerConfig.additionalMounts.find(
      (m) => m.containerPath === firstSegment,
    );
    if (mount) {
      const restOfPath = rel.slice(firstSegment.length + 1);
      return restOfPath
        ? path.join(mount.hostPath, restOfPath)
        : mount.hostPath;
    }
  }
  return null;
}

export async function processTaskIpc(
  data: {
    type: string;
    taskId?: string;
    prompt?: string;
    schedule_type?: string;
    schedule_value?: string;
    context_mode?: string;
    groupFolder?: string;
    chatJid?: string;
    targetJid?: string;
    // For ssh_localhost
    command?: string;
    requestId?: string;
    // For send_file
    filePath?: string;
    caption?: string;
    // For register_group
    jid?: string;
    name?: string;
    folder?: string;
    trigger?: string;
    requiresTrigger?: boolean;
    containerConfig?: RegisteredGroup['containerConfig'];
    // For get_book
    title?: string;
    author?: string;
    // For pct_deploy
    ctid?: number | string;
    file_content?: string;
    remote_path?: string;
    encoding?: string;
    // For get_secret
    reference?: string;
    // For save_secret (also uses title)
    vault?: string;
    field?: string;
    value?: string;
    username?: string;
    overwrite?: boolean;
    // For get_messages
    limit?: number;
    // For check_kindle_library
    query?: string;
    // For document_task
    description?: string;
    force?: boolean;
    // For install_task
    docPath?: string;
    targetGroupJid?: string;
    varsOverride?: Record<string, string>;
    // For request_credential
    label?: string;
    fields?: string[];
    persist?: boolean;
  },
  sourceGroup: string, // Verified identity from IPC directory
  isMain: boolean, // Verified from directory path
  hasHostAccess: boolean, // isMain or containerConfig.hostAccess
  deps: IpcDeps,
): Promise<void> {
  const registeredGroups = deps.registeredGroups();

  switch (data.type) {
    case 'schedule_task':
      if (
        data.prompt &&
        data.schedule_type &&
        data.schedule_value &&
        data.targetJid
      ) {
        // Resolve the target group from JID
        const targetJid = data.targetJid as string;
        const targetGroupEntry = registeredGroups[targetJid];

        if (!targetGroupEntry) {
          logger.warn(
            { targetJid },
            'Cannot schedule task: target group not registered',
          );
          break;
        }

        const targetFolder = targetGroupEntry.folder;

        // Authorization: non-main groups can schedule for themselves or explicitly allowed targets
        const sourceGroupEntry = Object.values(registeredGroups).find(
          (g) => g.folder === sourceGroup,
        );
        const allowedTargetJids: string[] = (sourceGroupEntry?.containerConfig
          ?.allowedTargetGroups ?? []) as string[];
        if (
          !isMain &&
          targetFolder !== sourceGroup &&
          !allowedTargetJids.includes(targetJid)
        ) {
          logger.warn(
            { sourceGroup, targetFolder, allowedTargetJids },
            'Unauthorized schedule_task attempt blocked',
          );
          break;
        }

        const scheduleType = data.schedule_type as 'cron' | 'interval' | 'once';

        let nextRun: string | null = null;
        if (scheduleType === 'cron') {
          try {
            const interval = CronExpressionParser.parse(data.schedule_value, {
              tz: TIMEZONE,
            });
            nextRun = interval.next().toISOString();
          } catch {
            logger.warn(
              { scheduleValue: data.schedule_value },
              'Invalid cron expression',
            );
            break;
          }
        } else if (scheduleType === 'interval') {
          const ms = parseInt(data.schedule_value, 10);
          if (isNaN(ms) || ms <= 0) {
            logger.warn(
              { scheduleValue: data.schedule_value },
              'Invalid interval',
            );
            break;
          }
          nextRun = new Date(Date.now() + ms).toISOString();
        } else if (scheduleType === 'once') {
          const date = new Date(data.schedule_value);
          if (isNaN(date.getTime())) {
            logger.warn(
              { scheduleValue: data.schedule_value },
              'Invalid timestamp',
            );
            break;
          }
          nextRun = date.toISOString();
        }

        // Circuit breaker: block if dispatch rate limit exceeded
        if (!circuitBreakerAllow(sourceGroup, targetFolder)) {
          logger.warn(
            {
              sourceGroup,
              targetFolder,
              windowMs: CB_WINDOW_MS,
              maxTasks: CB_MAX_TASKS,
            },
            'Circuit breaker tripped: dispatch rate limit exceeded, task blocked',
          );
          const mainEntry = Object.entries(registeredGroups).find(
            ([, g]) => g.isMain,
          );
          if (mainEntry) {
            await deps.sendMessage(
              mainEntry[0],
              'Circuit breaker: ' +
                sourceGroup +
                ' dispatched >' +
                CB_MAX_TASKS +
                ' tasks to ' +
                targetFolder +
                ' within ' +
                CB_WINDOW_MS / 60000 +
                ' min. Task blocked. Possible runaway loop.',
            );
          }
          break;
        }

        const taskId =
          data.taskId ||
          `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const contextMode =
          data.context_mode === 'group' || data.context_mode === 'isolated'
            ? data.context_mode
            : 'isolated';
        createTask({
          id: taskId,
          group_folder: targetFolder,
          chat_jid: targetJid,
          prompt: data.prompt,
          schedule_type: scheduleType,
          schedule_value: data.schedule_value,
          context_mode: contextMode,
          next_run: nextRun,
          status: 'active',
          created_at: new Date().toISOString(),
        });
        logger.info(
          { taskId, sourceGroup, targetFolder, contextMode },
          'Task created via IPC',
        );
      }
      break;

    case 'pause_task':
      if (data.taskId) {
        const task = getTaskById(data.taskId);
        if (task && (isMain || task.group_folder === sourceGroup)) {
          updateTask(data.taskId, { status: 'paused' });
          logger.info(
            { taskId: data.taskId, sourceGroup },
            'Task paused via IPC',
          );
        } else {
          logger.warn(
            { taskId: data.taskId, sourceGroup },
            'Unauthorized task pause attempt',
          );
        }
      }
      break;

    case 'resume_task':
      if (data.taskId) {
        const task = getTaskById(data.taskId);
        if (task && (isMain || task.group_folder === sourceGroup)) {
          updateTask(data.taskId, { status: 'active' });
          logger.info(
            { taskId: data.taskId, sourceGroup },
            'Task resumed via IPC',
          );
        } else {
          logger.warn(
            { taskId: data.taskId, sourceGroup },
            'Unauthorized task resume attempt',
          );
        }
      }
      break;

    case 'cancel_task':
      if (data.taskId) {
        const task = getTaskById(data.taskId);
        if (task && (isMain || task.group_folder === sourceGroup)) {
          deleteTask(data.taskId);
          logger.info(
            { taskId: data.taskId, sourceGroup },
            'Task cancelled via IPC',
          );
        } else {
          logger.warn(
            { taskId: data.taskId, sourceGroup },
            'Unauthorized task cancel attempt',
          );
        }
      }
      break;

    case 'update_task':
      if (data.taskId) {
        const task = getTaskById(data.taskId);
        if (!task) {
          logger.warn(
            { taskId: data.taskId, sourceGroup },
            'Task not found for update',
          );
          break;
        }
        if (!isMain && task.group_folder !== sourceGroup) {
          logger.warn(
            { taskId: data.taskId, sourceGroup },
            'Unauthorized task update attempt',
          );
          break;
        }

        const updates: Parameters<typeof updateTask>[1] = {};
        if (data.prompt !== undefined) updates.prompt = data.prompt;
        if (data.schedule_type !== undefined)
          updates.schedule_type = data.schedule_type as
            | 'cron'
            | 'interval'
            | 'once';
        if (data.schedule_value !== undefined)
          updates.schedule_value = data.schedule_value;

        // Recompute next_run if schedule changed
        if (data.schedule_type || data.schedule_value) {
          const updatedTask = {
            ...task,
            ...updates,
          };
          if (updatedTask.schedule_type === 'cron') {
            try {
              const interval = CronExpressionParser.parse(
                updatedTask.schedule_value,
                { tz: TIMEZONE },
              );
              updates.next_run = interval.next().toISOString();
            } catch {
              logger.warn(
                { taskId: data.taskId, value: updatedTask.schedule_value },
                'Invalid cron in task update',
              );
              break;
            }
          } else if (updatedTask.schedule_type === 'interval') {
            const ms = parseInt(updatedTask.schedule_value, 10);
            if (!isNaN(ms) && ms > 0) {
              updates.next_run = new Date(Date.now() + ms).toISOString();
            }
          }
        }

        updateTask(data.taskId, updates);
        logger.info(
          { taskId: data.taskId, sourceGroup, updates },
          'Task updated via IPC',
        );
      }
      break;

    case 'refresh_groups':
      // Only main group can request a refresh
      if (isMain) {
        logger.info(
          { sourceGroup },
          'Group metadata refresh requested via IPC',
        );
        await deps.syncGroups(true);
        // Write updated snapshot immediately
        const availableGroups = deps.getAvailableGroups();
        deps.writeGroupsSnapshot(
          sourceGroup,
          true,
          availableGroups,
          new Set(Object.keys(registeredGroups)),
        );
      } else {
        logger.warn(
          { sourceGroup },
          'Unauthorized refresh_groups attempt blocked',
        );
      }
      break;

    case 'register_group':
      // Only main group can register new groups
      if (!isMain) {
        logger.warn(
          { sourceGroup },
          'Unauthorized register_group attempt blocked',
        );
        break;
      }
      if (data.jid && data.name && data.folder && data.trigger) {
        if (!isValidGroupFolder(data.folder)) {
          logger.warn(
            { sourceGroup, folder: data.folder },
            'Invalid register_group request - unsafe folder name',
          );
          break;
        }
        // Defense in depth: agent cannot set isMain via IPC
        deps.registerGroup(data.jid, {
          name: data.name,
          folder: data.folder,
          trigger: data.trigger,
          added_at: new Date().toISOString(),
          containerConfig: data.containerConfig,
          requiresTrigger: data.requiresTrigger,
        });
      } else {
        logger.warn(
          { data },
          'Invalid register_group request - missing required fields',
        );
      }
      break;

    case 'ssh_localhost':
      if (!hasHostAccess) {
        logger.warn(
          { sourceGroup },
          'Unauthorized ssh_localhost attempt blocked',
        );
        break;
      }
      if (data.command && data.requestId) {
        // Write response file so the container can poll for it synchronously
        const responseDir = path.join(
          resolveGroupIpcPath(sourceGroup),
          'responses',
        );
        fs.mkdirSync(responseDir, { recursive: true });
        const responseFile = path.join(responseDir, `${data.requestId}.json`);

        try {
          logger.info(
            { command: data.command, requestId: data.requestId, sourceGroup },
            'Executing SSH command for host access',
          );
          const sshHost = Object.values(registeredGroups).find(
            (g) => g.folder === sourceGroup,
          )?.containerConfig?.sshHost;
          const sshResult = await executeSSHLocalhost(data.command, sshHost);
          fs.writeFileSync(responseFile, JSON.stringify({ output: sshResult }));
        } catch (error: unknown) {
          const errMsg = error instanceof Error ? error.message : String(error);
          logger.error(
            { command: data.command, error: errMsg },
            'SSH command failed',
          );
          fs.writeFileSync(responseFile, JSON.stringify({ error: errMsg }));
        }
      } else {
        logger.warn({ data }, 'Invalid ssh_localhost request - missing fields');
      }
      break;

    case 'get_book':
      if (data.title && data.requestId) {
        const responseDir = path.join(
          resolveGroupIpcPath(sourceGroup),
          'responses',
        );
        fs.mkdirSync(responseDir, { recursive: true });
        const responseFile = path.join(responseDir, data.requestId + '.json');
        const title = String(data.title);
        const author = data.author ? String(data.author) : '';
        logger.info({ title, author, sourceGroup }, 'Running BookDrop');
        import('child_process').then(({ execFile }) => {
          const remoteArgs = ['python3', '/root/bookdrop/bookdrop.py', title];
          if (author) remoteArgs.push(author);
          const remoteCmd = remoteArgs.map(shellQuote).join(' ');
          execFile(
            'ssh',
            [
              '-o',
              'BatchMode=yes',
              '-o',
              'ConnectTimeout=10',
              '-o',
              'StrictHostKeyChecking=no',
              'root@100.112.19.152',
              remoteCmd,
            ],
            { timeout: BOOKDROP_TIMEOUT_MS },
            (err, stdout, stderr) => {
              if (err) {
                fs.writeFileSync(
                  responseFile,
                  JSON.stringify({
                    error: describeBookDropFailure(err, stdout, stderr),
                  }),
                );
              } else {
                fs.writeFileSync(
                  responseFile,
                  JSON.stringify({
                    output: stdout.trim() || 'Book sent to Kindle.',
                  }),
                );
              }
            },
          );
        });
      } else {
        logger.warn({ data }, 'Invalid get_book request - missing fields');
      }
      break;
    case 'check_kindle_library':
      if (data.requestId !== undefined) {
        const responseDir = path.join(
          resolveGroupIpcPath(sourceGroup),
          'responses',
        );
        fs.mkdirSync(responseDir, { recursive: true });
        const responseFile = path.join(responseDir, data.requestId + '.json');
        const query = data.query ? String(data.query) : '';
        logger.info({ query, sourceGroup }, 'Checking Kindle delivery log');
        import('child_process').then(({ execFile }) => {
          execFile(
            'ssh',
            [
              '-o',
              'BatchMode=yes',
              '-o',
              'StrictHostKeyChecking=no',
              '-o',
              'ConnectTimeout=10',
              'root@100.112.19.152',
              'cat /root/bookdrop/delivery-log.json 2>/dev/null || echo "[]"',
            ],
            { timeout: 15000 },
            (err, stdout, stderr) => {
              if (err) {
                fs.writeFileSync(
                  responseFile,
                  JSON.stringify({ error: stderr.trim() || err.message }),
                );
                return;
              }
              try {
                const log: Array<{
                  title: string;
                  author: string;
                  sent_at: string;
                  file: string;
                }> = JSON.parse(stdout.trim() || '[]');
                const q = query.trim().toLowerCase();
                let output: string;
                if (!q || q === '*') {
                  const recent = log.slice(-10).reverse();
                  if (recent.length === 0) {
                    output = 'No books in Kindle delivery log yet.';
                  } else {
                    const lines = recent.map(
                      (e) =>
                        '\u2022 ' +
                        e.title +
                        (e.author ? ' by ' + e.author : '') +
                        ' \u2014 ' +
                        e.sent_at.slice(0, 10),
                    );
                    output =
                      'Last ' + recent.length + ' sends:\n' + lines.join('\n');
                  }
                } else {
                  const matches = log.filter((e) =>
                    e.title.toLowerCase().includes(q),
                  );
                  if (matches.length === 0) {
                    output = query + ' not found in Kindle delivery log.';
                  } else {
                    const lines = matches.map(
                      (e) =>
                        '\u2022 ' +
                        e.title +
                        (e.author ? ' by ' + e.author : '') +
                        ' \u2014 sent ' +
                        e.sent_at.slice(0, 10) +
                        ' (' +
                        e.file +
                        ')',
                    );
                    output =
                      'Found ' +
                      matches.length +
                      ' match(es):\n' +
                      lines.join('\n');
                  }
                }
                fs.writeFileSync(responseFile, JSON.stringify({ output }));
              } catch (parseErr) {
                fs.writeFileSync(
                  responseFile,
                  JSON.stringify({
                    error: 'Failed to parse delivery log: ' + String(parseErr),
                  }),
                );
              }
            },
          );
        });
      } else {
        logger.warn(
          { data },
          'Invalid check_kindle_library request - missing requestId',
        );
      }
      break;
    case 'get_messages': {
      if (!data.requestId) {
        logger.warn(
          { data },
          'Invalid get_messages request - missing requestId',
        );
        break;
      }
      const responseDir = path.join(
        resolveGroupIpcPath(sourceGroup),
        'responses',
      );
      fs.mkdirSync(responseDir, { recursive: true });
      const responseFile = path.join(responseDir, `${data.requestId}.json`);

      // Hierarchy auth: main reads all; others read self + explicit reports
      // (reports = the allowedTargetGroups set they can also schedule tasks for).
      const sourceGroupEntry = Object.values(registeredGroups).find(
        (g) => g.folder === sourceGroup,
      );
      const allowedTargetJids: string[] = (sourceGroupEntry?.containerConfig
        ?.allowedTargetGroups ?? []) as string[];
      const readableFolders = new Set<string>([sourceGroup]);
      for (const jid of allowedTargetJids) {
        const g = registeredGroups[jid];
        if (g) readableFolders.add(g.folder);
      }
      const requestedFolder = String(data.folder || '');
      if (!isMain && requestedFolder === '') {
        fs.writeFileSync(
          responseFile,
          JSON.stringify({
            error:
              'Cross-group read not permitted; specify a folder you can read',
          }),
        );
        break;
      }
      if (!isMain && !readableFolders.has(requestedFolder)) {
        logger.warn(
          { sourceGroup, requestedFolder, readable: [...readableFolders] },
          'Unauthorized get_messages attempt blocked',
        );
        fs.writeFileSync(
          responseFile,
          JSON.stringify({
            error: `Not authorized to read "${requestedFolder}"`,
          }),
        );
        break;
      }

      try {
        const { execFile } = await import('child_process');
        const folder = requestedFolder;
        const limit = Math.min(
          parseInt(String(data.limit || '20'), 10) || 20,
          200,
        );
        const dbPath = path.join(process.cwd(), 'store', 'messages.db');
        const sql = folder
          ? `SELECT m.timestamp, COALESCE(m.sender_name, m.sender) AS sender, m.content, m.is_from_me
             FROM messages m
             JOIN registered_groups rg ON m.chat_jid = rg.jid
             WHERE rg.folder = '${folder.replace(/'/g, "''")}'
             ORDER BY m.timestamp DESC LIMIT ${limit};`
          : `SELECT rg.folder, rg.name, m.timestamp, COALESCE(m.sender_name, m.sender) AS sender, m.content, m.is_from_me
             FROM messages m
             JOIN registered_groups rg ON m.chat_jid = rg.jid
             ORDER BY m.timestamp DESC LIMIT ${limit};`;
        execFile(
          'sqlite3',
          ['-json', dbPath, sql],
          { timeout: 10000 },
          (err, stdout, stderr) => {
            if (err) {
              fs.writeFileSync(
                responseFile,
                JSON.stringify({ error: stderr?.trim() || err.message }),
              );
            } else {
              try {
                const rows = JSON.parse(stdout || '[]');
                // Sanitize lone surrogates to prevent API JSON errors
                const sanitized = rows.map((r: Record<string, unknown>) => ({
                  ...r,
                  content:
                    typeof r.content === 'string'
                      ? r.content.toWellFormed()
                      : r.content,
                }));
                fs.writeFileSync(
                  responseFile,
                  JSON.stringify({
                    messages: sanitized,
                    folder,
                    count: sanitized.length,
                  }),
                );
              } catch {
                fs.writeFileSync(
                  responseFile,
                  JSON.stringify({
                    error: 'Failed to parse sqlite output',
                    raw: stdout.slice(0, 500),
                  }),
                );
              }
            }
          },
        );
      } catch (error: unknown) {
        const errMsg = error instanceof Error ? error.message : String(error);
        const responseFile2 = path.join(
          resolveGroupIpcPath(sourceGroup),
          'responses',
          `${data.requestId}.json`,
        );
        fs.writeFileSync(responseFile2, JSON.stringify({ error: errMsg }));
      }
      break;
    }
    case 'get_secret': {
      if (!data.reference || !data.requestId) {
        logger.warn({ data }, 'Invalid get_secret request - missing fields');
        break;
      }
      const responseDir = path.join(
        resolveGroupIpcPath(sourceGroup),
        'responses',
      );
      fs.mkdirSync(responseDir, { recursive: true });
      const responseFile = path.join(responseDir, `${data.requestId}.json`);
      try {
        const { readEnvFile } = await import('./env.js');
        const env = readEnvFile(['OP_SERVICE_ACCOUNT_TOKEN']);
        const opToken = env['OP_SERVICE_ACCOUNT_TOKEN'];
        if (!opToken) {
          fs.writeFileSync(
            responseFile,
            JSON.stringify({
              error: 'OP_SERVICE_ACCOUNT_TOKEN not configured',
            }),
          );
          break;
        }
        const { execFile } = await import('child_process');
        const reference = String(data.reference);
        logger.info(
          { reference, sourceGroup },
          'Fetching secret from 1Password',
        );
        const opEnv = { ...process.env, OP_SERVICE_ACCOUNT_TOKEN: opToken };

        // Helper: which vaults can this service account actually see?
        const listAccessibleVaults = (): Promise<string[]> => {
          return new Promise((resolve) => {
            execFile(
              '/opt/homebrew/bin/op',
              ['vault', 'list', '--format', 'json'],
              { env: opEnv, timeout: 15000 },
              (e, out) => {
                if (e || !out) return resolve([]);
                try {
                  const vaults: Array<{ name: string }> = JSON.parse(out);
                  resolve(vaults.map((v) => v.name).filter(Boolean));
                } catch {
                  resolve([]);
                }
              },
            );
          });
        };

        // `op item list` omits the fields array entirely, so the secret-bearing
        // field label has to come from `op item get` per candidate. Bounded so
        // a broad term can't fan out into dozens of API calls.
        const MAX_ENRICHED_CANDIDATES = 5;

        const describeItem = (
          vault: string,
          id: string,
          title: string,
          updatedAt: string | null,
        ): Promise<SecretCandidate> => {
          return new Promise((resolve) => {
            execFile(
              '/opt/homebrew/bin/op',
              ['item', 'get', id, '--vault', vault, '--format', 'json'],
              { env: opEnv, timeout: 15000 },
              (e, out) => {
                let field = 'password';
                let username: string | null = null;
                if (!e && out) {
                  try {
                    const item: { fields?: OpField[] } = JSON.parse(out);
                    const fields = item.fields ?? [];
                    field = pickSecretField(fields);
                    username =
                      fields.find((f) => f.label === 'username')?.value ?? null;
                  } catch {
                    // fall through to the password default
                  }
                }
                resolve({
                  title,
                  username,
                  updated_at: updatedAt,
                  suggested_reference: `op://${vault}/${title}/${field}`,
                });
              },
            );
          });
        };

        // Helper: every item title and category in a vault (no values)
        const listVaultItems = (vault: string): Promise<VaultItemSummary[]> => {
          return new Promise((resolve) => {
            execFile(
              '/opt/homebrew/bin/op',
              ['item', 'list', '--vault', vault, '--format', 'json'],
              { env: opEnv, timeout: 15000 },
              (e, out) => {
                if (e || !out) return resolve([]);
                try {
                  const items: Array<{ title: string; category: string }> =
                    JSON.parse(out);
                  resolve(
                    items
                      .map((i) => ({
                        vault,
                        title: i.title.trim(),
                        category: i.category,
                      }))
                      .sort((a, b) =>
                        a.title
                          .toLowerCase()
                          .localeCompare(b.title.toLowerCase()),
                      ),
                  );
                } catch {
                  resolve([]);
                }
              },
            );
          });
        };

        // Helper: fuzzy-search vault for candidates matching a term
        const findCandidates = (
          vault: string,
          term: string,
        ): Promise<SecretCandidate[]> => {
          return new Promise((resolve) => {
            execFile(
              '/opt/homebrew/bin/op',
              ['item', 'list', '--vault', vault, '--format', 'json'],
              { env: opEnv, timeout: 15000 },
              async (e, out) => {
                if (e || !out) return resolve([]);
                try {
                  const items: Array<{
                    id: string;
                    title: string;
                    updated_at?: string;
                  }> = JSON.parse(out);
                  // Rank by shared words: agents guess names loosely, and a
                  // whole-term substring test misses "Homelab Anthropic Key"
                  // for a search of "Anthropic API Key".
                  const ranked = rankCandidateTitles(
                    items.map((i) => i.title),
                    term,
                  ).slice(0, MAX_ENRICHED_CANDIDATES);
                  const matches = ranked
                    .map((t) => items.find((i) => i.title === t))
                    .filter((i): i is (typeof items)[number] => Boolean(i));
                  resolve(
                    await Promise.all(
                      matches.map((i) =>
                        describeItem(
                          vault,
                          i.id,
                          i.title,
                          i.updated_at ?? null,
                        ),
                      ),
                    ),
                  );
                } catch {
                  resolve([]);
                }
              },
            );
          });
        };

        execFile(
          '/opt/homebrew/bin/op',
          ['read', reference],
          { env: opEnv, timeout: 15000 },
          async (err, stdout, stderr) => {
            if (err || !stdout.trim()) {
              logger.error(
                { reference, error: stderr || err?.message },
                '1Password op read failed — attempting fuzzy fallback',
              );
              // Searching the vault the agent named is a dead end when that
              // vault isn't one this service account can see — fall back to
              // every vault it can actually reach.
              const { vault, item: itemTerm } = parseOpReference(reference);
              const searchVaults = pickSearchVaults(
                vault,
                await listAccessibleVaults(),
              );
              const candidates = (
                await Promise.all(
                  searchVaults.map((v) => findCandidates(v, itemTerm)),
                )
              ).flat() as SecretCandidate[];
              const allItems =
                candidates.length > 0
                  ? []
                  : (
                      await Promise.all(searchVaults.map(listVaultItems))
                    ).flat();
              fs.writeFileSync(
                responseFile,
                JSON.stringify({
                  error: formatSecretMiss({
                    opError: stderr?.trim() || err?.message || 'empty result',
                    hint: buildSecretHint(itemTerm, searchVaults, candidates),
                    candidates,
                    allItems,
                  }),
                }),
              );
            } else {
              fs.writeFileSync(
                responseFile,
                JSON.stringify({ output: stdout.trim() }),
              );
            }
          },
        );
      } catch (error: unknown) {
        const errMsg = error instanceof Error ? error.message : String(error);
        fs.writeFileSync(responseFile, JSON.stringify({ error: errMsg }));
      }
      break;
    }
    case 'save_secret': {
      if (!data.requestId || !data.title || !data.value) {
        logger.warn(
          { sourceGroup, title: data.title },
          'Invalid save_secret request - missing fields',
        );
        break;
      }
      const saveResponseDir = path.join(
        resolveGroupIpcPath(sourceGroup),
        'responses',
      );
      fs.mkdirSync(saveResponseDir, { recursive: true });
      const saveResponseFile = path.join(
        saveResponseDir,
        `${data.requestId}.json`,
      );
      const respond = (body: { output?: string; error?: string }) =>
        fs.writeFileSync(saveResponseFile, JSON.stringify(body));

      try {
        const { readEnvFile } = await import('./env.js');
        const opToken = readEnvFile(['OP_SERVICE_ACCOUNT_TOKEN'])[
          'OP_SERVICE_ACCOUNT_TOKEN'
        ];
        if (!opToken) {
          respond({ error: 'OP_SERVICE_ACCOUNT_TOKEN not configured' });
          break;
        }
        const { execFile } = await import('child_process');
        const opEnv = { ...process.env, OP_SERVICE_ACCOUNT_TOKEN: opToken };
        // Arguments can carry the secret value, so errors report stderr only.
        const runOp = (args: string[]): Promise<string> =>
          new Promise((resolve, reject) => {
            execFile(
              '/opt/homebrew/bin/op',
              args,
              { env: opEnv, timeout: 15000 },
              (e, out, errOut) => {
                if (e) reject(new Error(errOut?.trim() || 'op failed'));
                else resolve(out);
              },
            );
          });

        const vaults: string[] = JSON.parse(
          await runOp(['vault', 'list', '--format', 'json']),
        ).map((v: { name: string }) => v.name);
        const vault = data.vault
          ? vaults.find((v) => v.toLowerCase() === data.vault!.toLowerCase())
          : vaults.length === 1
            ? vaults[0]
            : undefined;
        if (!vault) {
          respond({
            error: `Name a vault you can write to: ${vaults.join(', ') || '(none)'}.`,
          });
          break;
        }

        const title = String(data.title).trim();
        const items: Array<{ id: string; title: string }> = JSON.parse(
          await runOp(['item', 'list', '--vault', vault, '--format', 'json']),
        );
        const matches = items.filter(
          (i) => i.title.trim().toLowerCase() === title.toLowerCase(),
        );
        if (matches.length > 1) {
          respond({
            error: `${matches.length} items in "${vault}" are titled "${title}". Pick a distinct title, or ask Dylan which one to keep.`,
          });
          break;
        }
        let existing: ExistingItem | null = null;
        if (matches.length === 1) {
          const item = JSON.parse(
            await runOp([
              'item',
              'get',
              matches[0].id,
              '--vault',
              vault,
              '--format',
              'json',
            ]),
          );
          existing = {
            id: item.id,
            category: item.category,
            fields: item.fields ?? [],
          };
        }

        const plan = planSecretSave(existing, {
          vault,
          title: existing ? matches[0].title.trim() : title,
          value: String(data.value),
          field: data.field ? String(data.field) : undefined,
          username: data.username ? String(data.username) : undefined,
          overwrite: data.overwrite === true,
        });
        const itemTitle = existing ? matches[0].title.trim() : title;
        const reference = `op://${vault}/${itemTitle}/${plan.field}`;
        logger.info(
          {
            sourceGroup,
            vault,
            title: itemTitle,
            field: plan.field,
            action: plan.action,
          },
          'Saving secret to 1Password',
        );

        if (plan.action === 'refuse') {
          respond({ error: plan.reason });
          break;
        }
        if (plan.action !== 'unchanged') await runOp(plan.args);
        respond({
          output:
            plan.action === 'unchanged'
              ? `Already stored. Reference: ${reference}`
              : `Saved. Reference: ${reference}`,
        });
      } catch (error: unknown) {
        respond({
          error: error instanceof Error ? error.message : String(error),
        });
      }
      break;
    }
    case 'restart_nanoclaw':
      // Safe restart: uses process.exit so launchd restarts us cleanly.
      // No SSH, no SIGTERM race conditions.
      if (!hasHostAccess) {
        logger.warn(
          { sourceGroup },
          'Unauthorized restart_nanoclaw attempt blocked',
        );
        break;
      }
      logger.info({ sourceGroup }, 'Restart requested via IPC, exiting in 2s');
      if (data.chatJid) {
        try {
          await deps.sendMessage(data.chatJid, 'Restarting NanoClaw...');
        } catch {
          // Best effort notification
        }
      }
      setTimeout(() => process.exit(0), 2000);
      break;

    case 'document_task': {
      // Render an existing scheduled task to docs/tasks/<slug>.md
      if (!data.taskId) {
        logger.warn({ data }, 'document_task: missing taskId');
        break;
      }
      const task = getTaskById(data.taskId as string);
      if (!task) {
        logger.warn({ taskId: data.taskId }, 'document_task: task not found');
        if (data.chatJid) {
          await deps.sendMessage(
            data.chatJid as string,
            `document_task: task ${data.taskId} not found`,
          );
        }
        break;
      }
      // Authorization: non-main groups can only document their own tasks
      if (!isMain && task.group_folder !== sourceGroup) {
        logger.warn(
          { sourceGroup, taskGroup: task.group_folder },
          'Unauthorized document_task attempt blocked',
        );
        break;
      }
      const rawSlug =
        (data.name as string | undefined) || `task-${task.id.slice(0, 12)}`;
      const slug = rawSlug
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
      if (!slug) {
        logger.warn({ rawSlug }, 'document_task: invalid slug');
        break;
      }
      const targetPath = path.join(DOCS_TASKS_DIR, `${slug}.md`);
      const force = data.force === true;
      if (fs.existsSync(targetPath) && !force) {
        const msg = `document_task: ${path.relative(REPO_ROOT, targetPath)} already exists. Pass force:true to overwrite.`;
        logger.warn({ targetPath }, msg);
        if (data.chatJid) {
          await deps.sendMessage(data.chatJid as string, msg);
        }
        break;
      }
      const fm: TaskDocFrontmatter = {
        name: slug,
        schedule_type: task.schedule_type,
        schedule_value: task.schedule_value,
        context_mode: task.context_mode,
      };
      const description =
        (data.description as string | undefined) ||
        `Documented from task ${task.id}.`;
      const body = `# ${slug}\n\n${description}`;
      const rendered = renderTaskDoc(fm, body, task.prompt);
      try {
        fs.mkdirSync(DOCS_TASKS_DIR, { recursive: true });
        fs.writeFileSync(targetPath, rendered);
        const rel = path.relative(REPO_ROOT, targetPath);
        logger.info({ taskId: task.id, targetPath }, 'Task documented');
        if (data.chatJid) {
          await deps.sendMessage(
            data.chatJid as string,
            `Task documented to \`${rel}\``,
          );
        }
      } catch (err) {
        logger.error({ err, targetPath }, 'document_task: write failed');
        if (data.chatJid) {
          await deps.sendMessage(
            data.chatJid as string,
            `document_task: failed to write file — ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      break;
    }

    case 'install_task': {
      if (!data.docPath) {
        logger.warn({ data }, 'install_task: missing docPath');
        break;
      }
      const docPath = path.isAbsolute(data.docPath as string)
        ? (data.docPath as string)
        : path.resolve(REPO_ROOT, data.docPath as string);
      // Confine reads to docs/tasks/ to prevent arbitrary file reads
      const relToDocs = path.relative(DOCS_TASKS_DIR, docPath);
      if (relToDocs.startsWith('..') || path.isAbsolute(relToDocs)) {
        logger.warn(
          { docPath, sourceGroup },
          'install_task: path outside docs/tasks/',
        );
        if (data.chatJid) {
          await deps.sendMessage(
            data.chatJid as string,
            `install_task: path must be inside docs/tasks/`,
          );
        }
        break;
      }
      let parsed;
      try {
        const content = fs.readFileSync(docPath, 'utf-8');
        parsed = parseTaskDoc(content);
      } catch (err) {
        const msg = `install_task: parse error — ${err instanceof Error ? err.message : String(err)}`;
        logger.warn({ docPath, err }, msg);
        if (data.chatJid) {
          await deps.sendMessage(data.chatJid as string, msg);
        }
        break;
      }

      // Determine target group: main may target any group, others self only
      const targetJid =
        isMain && data.targetGroupJid
          ? (data.targetGroupJid as string)
          : data.chatJid
            ? (data.chatJid as string)
            : null;
      if (!targetJid) {
        logger.warn({ sourceGroup }, 'install_task: no target JID resolvable');
        break;
      }
      const targetGroupEntry = registeredGroups[targetJid];
      if (!targetGroupEntry) {
        logger.warn({ targetJid }, 'install_task: target group not registered');
        break;
      }
      const targetFolder = targetGroupEntry.folder;
      if (!isMain && targetFolder !== sourceGroup) {
        logger.warn(
          { sourceGroup, targetFolder },
          'Unauthorized install_task attempt blocked',
        );
        break;
      }
      // Enforce requires_host_access against the target group
      if (parsed.frontmatter.requires_host_access) {
        const targetHostAccess =
          targetGroupEntry.isMain === true ||
          targetGroupEntry.containerConfig?.hostAccess === true;
        if (!targetHostAccess) {
          const msg = `install_task: doc requires host access but target group "${targetFolder}" does not have hostAccess`;
          logger.warn({ targetFolder }, msg);
          if (data.chatJid) {
            await deps.sendMessage(data.chatJid as string, msg);
          }
          break;
        }
      }

      // Resolve vars: defaults from frontmatter overlaid with caller overrides
      const vars: Record<string, string> = {
        ...(parsed.frontmatter.vars || {}),
        ...((data.varsOverride as Record<string, string> | undefined) || {}),
      };
      const resolvedPrompt = substituteVars(parsed.prompt, vars);

      // Validate schedule_value
      let nextRun: string | null = null;
      const scheduleType = parsed.frontmatter.schedule_type;
      const scheduleValue = parsed.frontmatter.schedule_value;
      if (scheduleType === 'cron') {
        try {
          const interval = CronExpressionParser.parse(scheduleValue, {
            tz: TIMEZONE,
          });
          nextRun = interval.next().toISOString();
        } catch {
          const msg = `install_task: invalid cron "${scheduleValue}"`;
          logger.warn({ scheduleValue }, msg);
          if (data.chatJid) await deps.sendMessage(data.chatJid as string, msg);
          break;
        }
      } else if (scheduleType === 'interval') {
        const ms = parseInt(scheduleValue, 10);
        if (isNaN(ms) || ms <= 0) {
          const msg = `install_task: invalid interval "${scheduleValue}"`;
          logger.warn({ scheduleValue }, msg);
          if (data.chatJid) await deps.sendMessage(data.chatJid as string, msg);
          break;
        }
        nextRun = new Date(Date.now() + ms).toISOString();
      } else if (scheduleType === 'once') {
        const date = new Date(scheduleValue);
        if (isNaN(date.getTime())) {
          const msg = `install_task: invalid timestamp "${scheduleValue}"`;
          logger.warn({ scheduleValue }, msg);
          if (data.chatJid) await deps.sendMessage(data.chatJid as string, msg);
          break;
        }
        nextRun = date.toISOString();
      }

      const taskId = `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      createTask({
        id: taskId,
        group_folder: targetFolder,
        chat_jid: targetJid,
        prompt: resolvedPrompt,
        schedule_type: scheduleType,
        schedule_value: scheduleValue,
        context_mode: parsed.frontmatter.context_mode || 'isolated',
        next_run: nextRun,
        status: 'active',
        created_at: new Date().toISOString(),
      });
      logger.info(
        { taskId, sourceGroup, targetFolder, docPath },
        'Task installed from doc',
      );
      if (data.chatJid) {
        await deps.sendMessage(
          data.chatJid as string,
          `Installed task ${taskId} from \`${path.relative(REPO_ROOT, docPath)}\` (next run: ${nextRun || 'N/A'})`,
        );
      }
      break;
    }

    case 'send_file': {
      if (!data.filePath || !data.chatJid) {
        logger.warn({ data }, 'Invalid send_file request - missing fields');
        break;
      }
      const targetGroup = registeredGroups[data.chatJid];
      const hostPath = resolveContainerPath(
        data.filePath,
        sourceGroup,
        targetGroup,
      );
      if (!hostPath) {
        logger.warn(
          { filePath: data.filePath, sourceGroup },
          'Could not resolve host path for send_file',
        );
        break;
      }
      if (!fs.existsSync(hostPath)) {
        logger.warn(
          { hostPath, filePath: data.filePath },
          'send_file: resolved host path does not exist',
        );
        break;
      }
      try {
        logger.info(
          { filePath: hostPath, chatJid: data.chatJid, sourceGroup },
          'Sending file via channel',
        );
        await deps.sendDocument(data.chatJid, hostPath, data.caption);
      } catch (err) {
        logger.error({ err, filePath: hostPath }, 'send_file failed');
      }
      break;
    }

    case 'pct_deploy': {
      if (!data.requestId || data.ctid === undefined) {
        logger.warn({ data }, 'pct_deploy missing requestId or ctid');
        break;
      }
      if (data.file_content && !data.remote_path) {
        logger.warn(
          { data },
          'pct_deploy missing remote_path for file_content',
        );
        break;
      }
      if (!data.file_content && !data.command) {
        logger.warn({ data }, 'pct_deploy needs file_content or command');
        break;
      }
      if (!hasHostAccess) {
        logger.warn({ sourceGroup }, 'Unauthorized pct_deploy attempt blocked');
        break;
      }

      const responseDir = path.join(
        resolveGroupIpcPath(sourceGroup),
        'responses',
      );
      fs.mkdirSync(responseDir, { recursive: true });
      const responseFile = path.join(responseDir, data.requestId + '.json');
      const ctid = Number(data.ctid);
      const tmpFile = '/tmp/nc-deploy-' + data.requestId + '.tmp';

      logger.info(
        {
          ctid,
          hasFile: !!data.file_content,
          hasCommand: !!data.command,
          sourceGroup,
        },
        'Running pct_deploy',
      );

      const pctFileContent = data.file_content;
      const pctRemotePath = data.remote_path;
      const pctEncoding = data.encoding || 'text';
      const pctCommand = data.command;
      const pctTmpFile = tmpFile;
      const pctResponseFile = responseFile;

      import('child_process').then(({ spawn }) => {
        const sshHost = 'root@100.112.19.152';
        const sshBaseArgs = [
          '-o',
          'BatchMode=yes',
          '-o',
          'ConnectTimeout=10',
          '-o',
          'StrictHostKeyChecking=no',
          sshHost,
        ];

        const runSsh = (
          remoteCmd: string,
          stdinData?: string,
        ): Promise<string> =>
          new Promise((resolve, reject) => {
            const proc = spawn('ssh', [...sshBaseArgs, remoteCmd], {
              timeout: 60000,
            });
            let stdout = '';
            let stderr = '';
            proc.stdout.on('data', (d: Buffer) => {
              stdout += d.toString();
            });
            proc.stderr.on('data', (d: Buffer) => {
              stderr += d.toString();
            });
            proc.on('close', (code: number | null) => {
              if (code !== 0)
                reject(new Error('exit ' + code + ': ' + stderr.trim()));
              else
                resolve(
                  [stdout.trim(), stderr.trim()].filter(Boolean).join('\n'),
                );
            });
            if (stdinData !== undefined) {
              proc.stdin.write(stdinData);
              proc.stdin.end();
            }
          });

        (async () => {
          const outputs: string[] = [];

          if (pctFileContent) {
            const b64 =
              pctEncoding === 'base64'
                ? pctFileContent
                : Buffer.from(pctFileContent).toString('base64');
            const pushScript =
              'cat | base64 -d > ' +
              shellQuote(pctTmpFile) +
              ' && pct push ' +
              ctid +
              ' ' +
              shellQuote(pctTmpFile) +
              ' ' +
              shellQuote(pctRemotePath!) +
              ' && rm -f ' +
              shellQuote(pctTmpFile);
            const out = await runSsh(pushScript, b64);
            if (out) outputs.push(out);
          }

          if (pctCommand) {
            const execScript =
              'pct exec ' + ctid + ' -- bash -c ' + shellQuote(pctCommand);
            const out = await runSsh(execScript);
            if (out) outputs.push(out);
          }

          fs.writeFileSync(
            pctResponseFile,
            JSON.stringify({ output: outputs.join('\n') || 'Done.' }),
          );
        })().catch((err: Error) => {
          runSsh('rm -f ' + shellQuote(pctTmpFile)).catch(() => {});
          fs.writeFileSync(
            pctResponseFile,
            JSON.stringify({ error: String(err.message || err) }),
          );
        });
      });
      break;
    }

    case 'web_search': {
      if (!data.requestId || !data.query) {
        logger.warn({ data }, 'Invalid web_search request - missing fields');
        break;
      }
      const wsResponseDir = path.join(
        resolveGroupIpcPath(sourceGroup),
        'responses',
      );
      fs.mkdirSync(wsResponseDir, { recursive: true });
      const wsResponseFile = path.join(wsResponseDir, data.requestId + '.json');
      const wsQuery = String(data.query);
      logger.info(
        { query: wsQuery, sourceGroup },
        'Running web_search via Brave API',
      );

      (async () => {
        try {
          const { readEnvFile } = await import('./env.js');
          const wsEnv = readEnvFile(['OP_SERVICE_ACCOUNT_TOKEN']);
          const wsOpToken = wsEnv['OP_SERVICE_ACCOUNT_TOKEN'];
          if (!wsOpToken) {
            fs.writeFileSync(
              wsResponseFile,
              JSON.stringify({
                error: 'OP_SERVICE_ACCOUNT_TOKEN not configured',
              }),
            );
            return;
          }
          const { execFile: wsExecFile } = await import('child_process');
          const wsOpEnv = {
            ...process.env,
            OP_SERVICE_ACCOUNT_TOKEN: wsOpToken,
          };

          const wsApiKey = await new Promise<string>((resolve, reject) => {
            wsExecFile(
              '/opt/homebrew/bin/op',
              ['read', 'op://Homelab Agents/Brave API/credential'],
              { env: wsOpEnv, timeout: 15000 },
              (err, stdout, stderr) => {
                if (err || !stdout.trim()) {
                  reject(
                    new Error(
                      (stderr && stderr.trim()) ||
                        (err && err.message) ||
                        'op read failed',
                    ),
                  );
                } else {
                  resolve(stdout.trim());
                }
              },
            );
          });

          const wsUrl =
            'https://api.search.brave.com/res/v1/web/search?q=' +
            encodeURIComponent(wsQuery) +
            '&count=10';
          const wsResp = await fetch(wsUrl, {
            headers: {
              'X-Subscription-Token': wsApiKey,
              Accept: 'application/json',
            },
          });

          if (!wsResp.ok) {
            fs.writeFileSync(
              wsResponseFile,
              JSON.stringify({
                error:
                  'Brave API error: ' + wsResp.status + ' ' + wsResp.statusText,
              }),
            );
            return;
          }

          const wsJson = (await wsResp.json()) as {
            web?: {
              results?: Array<{
                title: string;
                url: string;
                description?: string;
              }>;
            };
          };
          const wsResults = wsJson?.web?.results ?? [];

          if (wsResults.length === 0) {
            fs.writeFileSync(
              wsResponseFile,
              JSON.stringify({ output: 'No results found for: ' + wsQuery }),
            );
            return;
          }

          const wsFormatted = wsResults
            .map((r, i) => {
              const line1 = String(i + 1) + '. ' + r.title;
              const line2 = '   ' + r.url;
              const line3 = r.description ? '\n   ' + r.description : '';
              return line1 + '\n' + line2 + line3;
            })
            .join('\n\n');

          fs.writeFileSync(
            wsResponseFile,
            JSON.stringify({ output: wsFormatted }),
          );
        } catch (wsErr: unknown) {
          const wsMsg = wsErr instanceof Error ? wsErr.message : String(wsErr);
          fs.writeFileSync(wsResponseFile, JSON.stringify({ error: wsMsg }));
        }
      })();
      break;
    }

    case 'request_credential': {
      if (!data.requestId || !data.label || !Array.isArray(data.fields)) {
        logger.warn({ data }, 'Invalid request_credential - missing fields');
        break;
      }
      const credRequestId = String(data.requestId);
      const credLabel = String(data.label);
      const credFields = (data.fields as unknown[]).map(String);
      const credPersist = !!data.persist;

      const credResponseDir = path.join(
        resolveGroupIpcPath(sourceGroup),
        'responses',
      );
      fs.mkdirSync(credResponseDir, { recursive: true });
      const credResponseFile = path.join(
        credResponseDir,
        credRequestId + '.json',
      );

      (async () => {
        const ttl = { timer: null as ReturnType<typeof setTimeout> | null };
        try {
          const { execFile } = await import('child_process');
          const http = await import('http');

          // Get Tailscale IP
          const tailscaleIp = await new Promise<string>((resolve, reject) => {
            execFile(
              'tailscale',
              ['ip', '-4'],
              { timeout: 5000 },
              (err, stdout) => {
                if (err) reject(err);
                else resolve(stdout.trim());
              },
            );
          });

          // Credential output path (visible in container as /workspace/group/credentials/...)
          const credTimestamp = Date.now();
          const credFileName = 'cred-' + credTimestamp + '.json';
          const credDir = path.join(GROUPS_DIR, sourceGroup, 'credentials');
          fs.mkdirSync(credDir, { recursive: true });
          const credentialPath = path.join(credDir, credFileName);
          const containerCredPath =
            '/workspace/group/credentials/' + credFileName;

          const fieldsHtml = credFields
            .map(
              (f) =>
                `<div class="field"><label>${f}</label><input type="password" name="${f}" required></div>`,
            )
            .join('\n');

          const formHtml = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${credLabel}</title>
<style>
body{font-family:system-ui,sans-serif;max-width:400px;margin:60px auto;padding:0 20px}
h1{font-size:1.2rem;margin-bottom:1.5rem}
.field{margin-bottom:1rem}
label{display:block;font-weight:500;margin-bottom:4px}
input{width:100%;padding:8px;border:1px solid #ccc;border-radius:4px;box-sizing:border-box;font-size:1rem}
button{width:100%;padding:10px;background:#2563eb;color:#fff;border:none;border-radius:4px;font-size:1rem;cursor:pointer;margin-top:.5rem}
button:hover{background:#1d4ed8}
</style>
</head>
<body>
<h1>${credLabel}</h1>
<form method="post" action="/submit">${fieldsHtml}<button type="submit">Submit</button></form>
</body>
</html>`;

          const doneHtml = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Done</title></head>
<body style="font-family:system-ui;max-width:400px;margin:60px auto;text-align:center">
<p style="color:#16a34a;font-size:1.2rem">Done — you can close this tab.</p>
</body></html>`;

          let submitted = false;
          const server = http.createServer((req, res) => {
            if (req.method === 'GET' && req.url === '/') {
              res.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
              });
              res.end(formHtml);
            } else if (
              req.method === 'POST' &&
              req.url === '/submit' &&
              !submitted
            ) {
              submitted = true;
              let body = '';
              req.on('data', (chunk: Buffer) => {
                body += chunk.toString();
              });
              req.on('end', () => {
                try {
                  const params = new URLSearchParams(body);
                  const creds: Record<string, string> = {};
                  for (const field of credFields) {
                    creds[field] = params.get(field) || '';
                  }
                  fs.writeFileSync(
                    credentialPath,
                    JSON.stringify(creds, null, 2),
                  );
                  if (!credPersist) {
                    fs.writeFileSync(credentialPath + '.persist=false', '');
                  }
                  res.writeHead(200, {
                    'Content-Type': 'text/html; charset=utf-8',
                  });
                  res.end(doneHtml);
                  if (ttl.timer) clearTimeout(ttl.timer);
                  server.close();
                  logger.info(
                    { credentialPath, sourceGroup },
                    'Credential submitted and written',
                  );
                } catch (writeErr) {
                  logger.error({ writeErr }, 'Failed to write credential file');
                  res.writeHead(500);
                  res.end('error');
                }
              });
            } else {
              res.writeHead(404);
              res.end();
            }
          });

          await new Promise<void>((resolve, reject) => {
            server.listen(0, tailscaleIp, () => resolve());
            server.on('error', reject);
          });

          const addr = server.address() as { port: number };
          const url = 'http://' + tailscaleIp + ':' + addr.port + '/';

          // Return URL and credential path to agent immediately
          fs.writeFileSync(
            credResponseFile,
            JSON.stringify({ url, credentialPath: containerCredPath }),
          );
          logger.info({ url, sourceGroup }, 'Credential server started');

          // 1-hour TTL: close server and clean up if never submitted
          ttl.timer = setTimeout(() => {
            server.close();
            try {
              fs.unlinkSync(credentialPath);
            } catch {}
            try {
              fs.unlinkSync(credentialPath + '.persist=false');
            } catch {}
            logger.info(
              { credentialPath, sourceGroup },
              'Credential TTL expired, cleaned up',
            );
          }, 3600000);
        } catch (credErr: unknown) {
          const errMsg =
            credErr instanceof Error ? credErr.message : String(credErr);
          logger.error(
            { err: errMsg, sourceGroup },
            'request_credential failed',
          );
          fs.writeFileSync(credResponseFile, JSON.stringify({ error: errMsg }));
        }
      })();
      break;
    }

    default:
      logger.warn({ type: data.type }, 'Unknown IPC task type');
  }
}
