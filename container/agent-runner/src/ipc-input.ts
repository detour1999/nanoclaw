// ABOUTME: Drains follow-up chat messages the host writes as JSON files into the IPC input directory.
// ABOUTME: Scheduled-task containers skip it, so chat messages wait for the group's own conversation.

import fs from 'fs';
import path from 'path';

function log(message: string): void {
  console.error(`[agent-runner] ${message}`);
}

/**
 * Read and remove every pending `*.json` message in `inputDir`, oldest first.
 *
 * The host never pipes chat into a scheduled-task container, so any message
 * found there was meant for the group's conversation and was left behind by a
 * container that stopped reading. A task run must leave it for the next chat
 * container rather than fold it into the task prompt, where it goes unanswered.
 */
export function drainIpcInput(
  inputDir: string,
  { isScheduledTask }: { isScheduledTask: boolean },
): string[] {
  if (isScheduledTask) return [];
  try {
    fs.mkdirSync(inputDir, { recursive: true });
    const files = fs
      .readdirSync(inputDir)
      .filter((f) => f.endsWith('.json'))
      .sort();

    const messages: string[] = [];
    for (const file of files) {
      const filePath = path.join(inputDir, file);
      try {
        const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        fs.unlinkSync(filePath);
        if (data.type === 'message' && data.text) {
          messages.push(data.text);
        }
      } catch (err) {
        log(
          `Failed to process input file ${file}: ${err instanceof Error ? err.message : String(err)}`,
        );
        try {
          fs.unlinkSync(filePath);
        } catch {
          /* ignore */
        }
      }
    }
    return messages;
  } catch (err) {
    log(`IPC drain error: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}
