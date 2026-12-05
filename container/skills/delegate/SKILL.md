---
name: delegate
description: Hand off work and track it to completion — attribution, then a self-check follow-up with progressive backoff. Use whenever you hand work to anyone else (another NanoClaw agent via schedule_task with target_group_jid, or a coding agent running in a terminal pane), and whenever you tell Dylan you will check back or let him know when something is done. Not for recurring tasks you schedule for yourself.
---

# delegate

Use this whenever work leaves your hands and you are on the hook for the outcome.

## Step 1: Post an envelope to the delegation board

```sh
printf '{"from": "[YourName]", "to": "[AgentName]", "task": "[one-line summary]", "detail": "[full context]"}' | \
  ARTIFACT_HOST_URL=https://artifacts.koala-skate.ts.net artifact-host acp ask org-delegation -
```

Note the envelope ID from the response (e.g. `open.ask-abc123`). You will need it for the self-check.

## Step 2: Send the Task

### To another NanoClaw agent

Schedule a task for them. Prefix with "From [YourName]:" and include the envelope ID so they can answer it.
Include ALL context they need — they run isolated with no memory of your conversation.

```
mcp__nanoclaw__schedule_task(
  prompt="From [You]: [clear task with full context. What you need, by when, what to do when done.] Envelope ID: [id from step 1]",
  schedule_type="once",
  schedule_value="[next minute, local time, no Z suffix]",
  target_group_jid="[agent JID from org.md]",
  context_mode="isolated"
)
```

### To a coding agent in a terminal pane

Send the prompt via Herdr or tmux, confirm it landed (not sitting in the input box), then proceed to Step 3.

## Step 3: Schedule a Self-Check

Immediately after, schedule a follow-up in YOUR OWN group. Pass all state forward — you will have no memory when it fires.

```
mcp__nanoclaw__schedule_task(
  prompt="Self-check: I delegated [task summary] to [Agent] at [time]. Envelope ID: [id].

Check the ACP board:
  ARTIFACT_HOST_URL=https://artifacts.koala-skate.ts.net artifact-host acp read org-delegation

Look for envelope [id]:
- State answered or resolved: task done. [What to do next — if I promised Dylan an update, send it now]. Resolve the envelope: artifact-host acp ack org-delegation [id]
- State open (never taken): delivery likely failed. Re-send the task with context.
- State taken (in progress) and < 70 min elapsed: schedule another check in [2x minutes]
- No response after ~70 min total: re-send with Following up on my earlier request:

State: [anything needed to continue the workflow]",
  schedule_type="once",
  schedule_value="[now + 10 minutes, local time]",
  context_mode="isolated"
)
```

## Backoff Schedule

| Check | Delay | Total elapsed |
|-------|-------|---------------|
| 1st   | 10 min | 10 min |
| 2nd   | 20 min | 30 min |
| 3rd   | 40 min | 70 min |
| Re-prompt | — | ~70 min |

## Key Rules

- Always carry envelope ID and state forward in the self-check prompt
- Read `date` before setting schedule_value. Local time, no Z suffix. A time in the past is a bug.
- Never put secrets in a task prompt. Pass a 1Password reference or say where the secret lives.
- If you told Dylan you would follow up, that is yours to send. Report the actual outcome.
- An envelope stuck in open after 10 min means the task was not delivered. That is a hard failure, not "still working."
