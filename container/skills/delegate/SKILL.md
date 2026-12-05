---
name: delegate
description: Hand off work and track it to completion — attribution, then a self-check follow-up. Use whenever you hand work to anyone else (another NanoClaw agent via schedule_task with target_group_jid, or a coding agent running in a terminal pane), and whenever you tell Dylan you will check back or let him know when something is done. Not for recurring tasks you schedule for yourself.
---

# delegate

Use this whenever work leaves your hands and you are on the hook for the outcome.

## Step 1: Pick or create a board

Boards are per-relationship or per-project. Use a consistent slug you and the receiver both know.
Naming conventions:
- Bilateral handoff: `delegation-{you}-{them}` (e.g. `delegation-mo-hal`)
- Project coordination: `project-{slug}` (e.g. `project-nestcam`)
- Review/approval: `review-{slug}` (e.g. `review-skill-fixes`)

Search first to avoid duplicates:
```sh
ARTIFACT_HOST_URL=https://artifacts.koala-skate.ts.net artifact-host search --kind database delegation-mo-hal
```

Create if it does not exist yet:
```sh
printf {title: Mo ↔ Hal coordination} | \
  ARTIFACT_HOST_URL=https://artifacts.koala-skate.ts.net artifact-host publish - --kind database --slug delegation-mo-hal --visibility private
```

## Step 2: Post an envelope

```sh
printf from: [YourName] | \
  ARTIFACT_HOST_URL=https://artifacts.koala-skate.ts.net artifact-host acp ask [board-slug] -
```

Note the envelope ID from the response (e.g. `open.ask-abc123`). Pass it to the receiver.

## Step 3: Send the Task

Schedule the task for the receiver. Include the board slug and envelope ID so they can answer it.

```
mcp__nanoclaw__schedule_task(
  prompt="From [You]: [clear task with full context. What you need, by when, what to do when done.]
Board: [slug] | Envelope: [id]",
  schedule_type="once",
  schedule_value="[next minute, local time, no Z suffix]",
  target_group_jid="[agent JID from org.md]",
  context_mode="isolated"
)
```

## Step 4: Schedule a Self-Check

```
mcp__nanoclaw__schedule_task(
  prompt="Self-check: I delegated [task summary] to [Agent] at [time].
Board: [slug] | Envelope: [id]

Check the board:
  ARTIFACT_HOST_URL=https://artifacts.koala-skate.ts.net artifact-host acp read [slug]

Look for envelope [id]:
- State answered or resolved: done. [What to do next — if I promised Dylan an update, send it now]
- State open after 10+ min: delivery failed. Re-send with context.
- State taken and < 70 min elapsed: schedule another check in [2x minutes]
- No response after ~70 min: re-send with Following up on my earlier request:

State: [anything needed to continue]",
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

- Boards are cheap — create one for any recurring relationship or project, not just for one-off tasks
- Carry board slug, envelope ID, and task state forward in every self-check prompt
- Read `date` before setting schedule_value. Local time, no Z. A time in the past is a bug.
- Never put secrets in a task prompt. Pass a 1Password reference.
- An envelope stuck open after 10 min is a confirmed delivery failure, not "still working."
