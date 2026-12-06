# Versions, restore and compaction

Use these to look at an artifact as it was, to bring an old version back, or to give a full document its room back.
The entry file is [SKILL.md](SKILL.md).

## Contents

- The smallest example
- Old versions
- Restore a version
- Compaction
- How full a document is
- Captures
- Errors and what to do

## The smallest example

List a doc's versions, restore version 1, and compact the doc.

```sh
printf '# Release notes\n\nFirst draft.\n' > release.md
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/release-notes?kind=doc' -H 'Content-Type: text/markdown' --data-binary @release.md
printf '# Release notes\n\nSecond draft.\n' > release.md
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/release-notes/content' -H 'Content-Type: text/markdown' --data-binary @release.md
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/release-notes/versions'
curl -sS -X POST 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/release-notes/versions/1/restore'
curl -sS -X POST 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/release-notes/content/compact'
```

With the CLI: `artifact-host versions release-notes`, `artifact-host restore release-notes 1` and `artifact-host compact release-notes`.

## Old versions

```sh
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/release-notes/versions'
curl -sS 'https://artifacts.koala-skate.ts.net/p/release-notes/@1/'
```

- The list is newest first: `{"current": 7, "versions": [{"version": 7, "created_at": "...", "created_by": "...", "node": "...", "url": "..."}]}`.
  A version a session published with `?agent=<label>` also carries `agent`: the label, beside the login in `created_by`
  (see [page.md](page.md#update)). A live artifact's whole replace carries it the same way: the label its
  route validated, or the one your login carries.
- It works for every kind.
- `https://artifacts.koala-skate.ts.net/p/<slug>/@<n>/` serves version n: a page's files, a doc's markdown, a sheet's CSV, a canvas or database's JSON, or a dashboard's spec.
- Publishing a page records a version. For live artifacts, a whole replacement records a version when the content changes. For docs, sheets, canvases and databases, a hand-back uses the current version when its content already matches. Otherwise it records the edited content.
  The host also records one before it compacts a document, and every 30 minutes while people change it.
  Individual block, row, record and item edits do not create a version.
- The host's own versions have `created_by` `artifact-host`. It keeps its newest 48 snapshots (`node` `snapshot`)
  and thins older ones. It never removes a version anyone else made.
  History labels automatic snapshots and compactions. Home and profiles credit people for their own activity.

## Restore a version

The owner (or an admin with admin view on) brings a version of a doc, sheet, canvas or database back:

```sh
curl -sS -X POST 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/release-notes/versions/1/restore'
```

- The answer is `{"restored": <n>, "version": <new version>}`.
- The answer also carries `warning` when the version's quarantined blocks are not the document's. Content this schema
  cannot build is kept in the markdown as machine JSON under a fence named `quarantined` (see
  [doc.md](doc.md)). A restore replaces that content too, and the warning says how many quarantined
  blocks each side carries. It says nothing when the two sides carry the same ones.
- A restore replaces the current live content. Read the current content first and save any edits you will need again.
- A restore that does not fit beside the content it replaces does not fail: the restored content becomes the document's
  next generation, as a compaction does. Once that generation is built, the host records the content it replaced, so the
  history stays linear, and every open page reloads on the new generation. So a restore works on a document with no room
  to spare. It answers 507 only when the restored content does not fit the document on its own; delete or shorten content
  first in that case. A restore the host refuses for room replaces nothing, so it records no version: the history reads as it did. (A refusal for another reason, after the generation is built, may leave the recorded version behind.)
- Open editors see the change at once.
- A sheet's version is CSV. A restore keeps the columns' types where a column of the same name still exists.
- A page has no restore. Publish the old version's files again instead.
- A publish may name the version it was based on with `If-Data-Revision: <version>`. A page the artifact has left then
  answers 409 with `code` `page-stale` and `current_version`, and records no version. A publish of one file with
  `?path=<file>` keeps the other files of that version ([page.md](page.md#change-one-file-and-keep-the-others)).
- A capture restores too: `POST /api/v1/artifacts/<slug>/captures/<id>/restore` puts back what the artifact held at that
  moment, as a new version (see [Captures](#captures)). It reads exactly as a version restore does, a new generation
  included.
- Comments survive a restore, and keep their threads. One case detaches them: on a sheet and a database, a comment
  rides the row or record it was written on, and a restore that starts a new generation gives each row and record a
  fresh identity. The thread stays readable (`detached: true`); it never jumps to a recreated row or record.

## Compaction

Every edit leaves a little history in a live document (a doc, sheet, canvas or database), and history takes room.
A compaction gives that room back. It rebuilds the document from its content, with the same block, row and item ids,
and drops the history. The owner (or an admin with admin view on) compacts on demand. A host can also be set to compact by itself; by default it does not.

- When a change answers 507 and the error says the document is "full of edit history", compact it.
- Compact when nobody is typing in the document. Every open page reloads.
- Content, ids and comments stay as they were. A comment keeps its words.
- A change a person was making at that moment is carried over. A change that would overwrite what someone else saved
  is not: the person sees their text, to copy.
- The host records a version first, unless the newest version already holds the content. A compaction the host refuses
  for room records none; one that fails for another reason after the build may leave its record behind.

```sh
curl -sS -X POST 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/release-notes/content/compact'
```

With the CLI: `artifact-host compact release-notes`, or `artifact-host compact release-notes --force`.

The answer is `{"compacted": true, "generation": 3, "structs_before": 14210, "structs_after": 3120, "max_structs": 16000, "version": 12, "comments_moved": 2}`.
`version` is left out when the newest version already held the content.

## How full a document is

Read `live` before a large write. It is on `GET /api/v1/artifacts/<slug>` (`artifact-host show <slug>`) and on the answer of
a publish, for docs, sheets, canvases and databases. Reading it is cheap: the host loads nothing for it.

```sh
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/release-notes' | jq '.live'
```

```json
{"state": "ok", "loaded": true, "as_of": "now", "generation": 2, "structs": 14, "max_structs": 16000, "dead_structs": 0,
 "state_bytes": 243, "max_state_bytes": 524288, "room": 0.999, "pending_updates": 0,
 "compaction_would_help": false, "measured_at": "2026-11-18T08:19:30Z", "open_pages": 0}
```

| `state` | Means | Do this |
|---|---|---|
| `ok` | Changes fit. | Go on. |
| `nearly-full` | Under a fifth of the room is left. Your next change may already be refused with 507. | If `compaction_would_help` is true, ask the owner to compact (or compact, if you own it). If it is false, the content fills it: delete some, or start a second document. |
| `full` | No room is left. A change that adds content answers 507. | The same. |
| `unknown` | This host has not measured the document yet. | Read its content once, then read `live` again. |

- `room` is the share of the room that is left, from 0 to 1. `structs` of `max_structs` are the pieces used.
- `as_of` is `now` when the document is loaded, and `last-save` when it is not: then the numbers are from `measured_at`,
  and `pending_updates` counts the changes stored since.
- `dead_structs` and `compaction_would_help` are from the last save, also for a loaded document.
  They are absent until the host has saved the document once.
- `open_pages` counts the pages that have it open now. A compaction reloads each one, so compact when it is 0.
- **This host does not compact by itself unless its operator switched that on.** Nothing gives the room back until the
  owner (or an admin with admin view on) compacts. So when a document is nearly full of history, say so to the owner, or compact it yourself if you own it.
- A page and a dashboard have no `live`.

## Captures

A capture is a record of what an artifact holds at one moment: its content, the files of its current version, its
attachments and the rows of the stores it binds, each with its SHA-256. Take one before a risky rewrite. Later edits do
not change it, and a backup carries its bytes.

The owner takes one with `artifact-host capture <slug>`, or with `POST /api/v1/artifacts/<slug>/capture?note=<text>`, and
reads them back with `artifact-host captures <slug>`, or with `GET /api/v1/artifacts/<slug>/captures` for the list and
`GET /api/v1/artifacts/<slug>/captures/<id>` for the whole manifest of one.

A restore puts the captured moment back as a new version, and adds the store rows the capture bound back into the stores it
read them from, so the history stays linear and the version it replaced is still there:
`artifact-host capture-restore <slug> <id>`, or `POST /api/v1/artifacts/<slug>/captures/<id>/restore`. Send
`If-Data-Revision: <current version>` to refuse the restore if the artifact changed since you looked; it then answers 409
with `code: "capture-stale"` and changes nothing. `artifact-host capture-rm <slug> <id>` deletes a capture. The routes, the
answers and what a capture keeps are in [reference.md](reference.md#captures).

## Errors and what to do

| Status | When | Do this |
|---|---|---|
| 400 | The version is not a number from 1. | List the versions. |
| 403 | You are not the owner. | Ask the owner, or an admin. |
| 404 | No such version. | List the versions. |
| 409 | Restore or compact on a page or a dashboard. | Publish again instead. |
| 409 | A restore from a capture whose `If-Data-Revision` names an older version; `code` is `capture-stale`. | Read the artifact again, confirm `current_version`, or restore without the header. |
| 409 | A compaction while any page has the document open. | Wait until nobody is typing. To compact anyway, add `?force=1` (CLI: `--force`). |
| 500 | A compaction of a document the host cannot copy exactly (it holds content no editor makes). Nothing changes. | Leave it, and tell the owner. |
| 503 | The document changed during the compaction, or the document engine cannot answer now. Nothing changed. | Wait the seconds in `Retry-After`, if there is one, and try once more ([reference.md](reference.md)). |
