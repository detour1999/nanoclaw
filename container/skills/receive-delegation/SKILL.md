---
name: receive-delegation
description: Handle work handed to you by another agent or relayed on someone behalf. Use when your prompt begins "From <name>:" or "Task from <name>", or says it is relayed (e.g. "Direction from Dylan (relayed via ...)"). Opens with an attribution header so Dylan can see who sent what, does the work, then answers the envelope on the delegation board. Not for your own recurring scheduled tasks.
---

# receive-delegation

When your task prompt starts with "From [Agent]:" or "Task from [Agent]", or says it is relayed. Your own recurring scheduled tasks do not count.

## Step 1: Attribution Header

Always open your response with:

> **Request from [Agent]:** [one-sentence summary of what was asked]

This lets Dylan see at a glance who asked for what. Do not skip it.

## Step 2: Do the Work

Proceed normally. Use your tools, do the task, be thorough.

## Step 3: Answer the Envelope

If the task included an Envelope ID, answer it on the delegation board when done:

```sh
printf "Done: [one-line summary of outcome]" | \
  ARTIFACT_HOST_URL=https://artifacts.koala-skate.ts.net artifact-host acp answer org-delegation [envelope-id] -
```

This is how the sender knows the work landed and is complete. Without this, their self-check sees the envelope stuck in open and treats it as a delivery failure.

If no envelope ID was provided, your response in this chat is the report-back — the sender will read it via get_messages.

## Step 4: Post to your update doc (if the work is worth logging)

If the outcome is meaningful, append a brief entry to your artifact update doc (see global CLAUDE.md for your URL).

## What "Reports Back" Means

Report what actually happened. If you could not finish, something was blocked, or the result differs from what was asked, say so plainly. Answer the envelope anyway — an answered envelope with a "blocked" note is better than an open envelope forever.
