# Reference: routes, parameters, limits and errors

Use these tables to look up app API routes, publish parameters, limits and common errors. The other files explain how to use them.
The entry file is [SKILL.md](SKILL.md).

## Contents

- Base URLs
- Named roles
- Routes
- Publish parameters
- Spaces and collections
- Tags
- Content types
- Limits
- Errors
- Agent names
- How the host is
- Rehearsing a restore
- Live events
- The home live socket
- The activity feed
- Captures
- Feedback to the makers
- The command-line client
- Instructions and the installable skill
- Words

## Base URLs

- App and API: `https://artifacts.koala-skate.ts.net`. Every route below starts there.
- An artifact's link: `https://artifacts.koala-skate.ts.net/p/<slug>/`. Version n: `https://artifacts.koala-skate.ts.net/p/<slug>/@<n>/`. An attachment: `https://artifacts.koala-skate.ts.net/p/<slug>/@files/<name>`.
- The details page for people: `https://artifacts.koala-skate.ts.net/a/<slug>`.

## Named roles

Inspect `capabilities` in artifact metadata or the sandbox page's `whoami`.
It names the effective role and source, plus read, comment, edit_content, write_data, publish, attach, share, delete and manage flags.
Owner powers also apply while an admin has explicitly enabled admin view.
Viewer grants allow reading. Commenter grants add threads, replies, and suggestions.
Editors may write data rows. They may also edit the content of docs, sheets, databases, canvases, and dashboards.
On HTML pages, editors may comment when comments are on. Publishing changes to the HTML requires owner access.
Only the author may edit a message. Commenters may resolve or reopen their own thread. Editors may decide suggestions.
Owners set individual named roles with `PUT /api/v1/artifacts/<slug>/grants/<login>` and a JSON body such as `{"role":"commenter"}`.
Use `DELETE` on that URL to revoke one role. Read the artifact again to verify the result.
The owner may replace the entire `grants` object, `allowed` list and `visibility` together with one PATCH.
Read the artifact first. Include its `sharing_revision` in the PATCH whenever you send `grants`. Read a fresh revision after a backup restore.
A missing revision returns 428 with `code: sharing-revision-required`. A stale revision returns 409 with `code: sharing-changed`.
On conflict, read the current settings and apply your edits to that version.
Canonical account names identify grants. Linking aliases keeps the strongest named role.

A restricted artifact admits each original allowed login as an editor and adds named roles.
Everyone gives the full audience the editor role. Only me suspends all grants until the owner chooses another audience.
An owner who wants to downgrade an allowed login removes it from `allowed` and sets its named role in the same PATCH.
If a write returns `503 access_changed`, read the artifact and its current permissions before retrying.
A denied action returns HTTP 403 with `code: capability-denied`. A hidden or missing artifact returns HTTP 404 with `code: not-found`.
Saving sharing changes closes existing sockets. On downgrade, copy unsaved edits locally before reloading.
If a role changes with unsent review drafts, the editor shows their text for copying before the reviewer reloads.

Who is an admin depends on how this host is run. With the host's admin lists, it is a login on one of them: named by the
operator (`--admin`), or stored and added at `/api/v1/admins`. On a host run with `--policy-grants`, the tailnet's policy
names the admins instead: the `2389.pub/cap/artifact-host` capability must name `admin`, and the admin lists grant nothing.
A 403 from an admin route says which of the two this host reads. An operator whose policy locked every admin out can
start the host once with `--policy-admin`, which hands admin back to the stored list for that run.

## Routes

`<slug>` is the artifact's slug. "Owner" means the owner, or an admin whose admin view is on (see below). "Viewer" means any login that may view the artifact.

| Method and path | Who | Kinds | Does |
|---|---|---|---|
| `GET /api/v1/whoami` | anyone | | Your login, account, display name, `external` and whether you are an admin. For an admin: `admin_view` and `until`. |
| `POST /api/v1/admin-view` | admin | | Switch the admin view on for 15 minutes. Only then does an admin see and manage other people's artifacts. The host records each private artifact the admin opens, for its owner. |
| `DELETE /api/v1/admin-view` | admin | | Switch the admin view off now. |
| `GET /api/v1/admins` | admin | | The host's admins. `source` is `configuration` (named by whoever runs the host) or `stored` (added here, with `added_by` and `added_at`). |
| `PUT /api/v1/admins/<login>` | admin | | Make a login an admin. No body. |
| `DELETE /api/v1/admins/<login>` | admin | | Remove a stored admin. 409 for an admin from the configuration, and for the last admin of a host that configures none. |
| `GET /api/v1/status` | anyone | | Read `document_workers` (1 or 2), engine health, total loaded documents and cache use, and whether search by meaning is on. Engine counters include every worker. A rebuild affects documents on that worker. |
| `GET /api/v1/live` | admin | | The heaviest live documents, up to 100, heaviest first. For an admin whose admin view is on: `slug`, `structs`, `generation`, `state_bytes`, `loaded`, and for a document that is not loaded `dead_structs` and `measured_at` (its last save). For an admin whose admin view is off, `live` is empty and `aggregate` holds the same numbers as totals that name no artifact: `loaded`, `stored_rows`, `structs`, `state_bytes`, `max_structs`, `nearly_full`. |
| `GET /people/<login>` | anyone | | A member’s profile. Use `/people/me` for your own. |
| `GET /api/v1/people/<login>` | anyone | | Profile fields, visible work, counts and activity. Pass `type=published`, `edited` or `commented` to filter the feed. Use its returned cursor for older rows; a paged read reaches at most the oldest day of the profile's 84-day grid. |
| `PATCH /api/v1/people/me` | self | | Update bio, time_zone or ordered showcase picks. People set their own status in the profile dialog. |
| `GET /api/v1/people/<login>/canvas` | anyone | | A person's profile canvas as markdown, with its revision in `ETag`. 404 until the canvas is written; a written empty canvas answers 200 with an empty body. |
| `PUT /api/v1/people/<login>/canvas` | self | | Replace the whole canvas: markdown, sent with `Content-Type: text/markdown`, at most 32768 bytes. Only the person whose profile it is: an admin's view gives no write here, and a login linked to that person writes it as them. Answers `revision`, `updated_by`, `updated_at` and, for an agent's write, `agent` and `agent_at`. `If-Match: <ETag>` writes only if the canvas still holds the revision you read, else 409 (the answer's `ETag` is the current one); no `If-Match` replaces whatever is there. `?agent=<label>` records the agent that wrote it, beside the markdown. |
| `GET /api/v1/people/<login>/agents` | anyone | | The agent names this person's logins claimed, so that an agent's own name leads to the person whose account it acts as: `label`, the `machine` that holds it and `first_seen`. A person who claimed none answers an empty list, and a login the host has no person for answers 404. |
| `PUT /api/v1/agent-names/<label>` | self | | Claim one agent name for this machine, before you rely on it: 200 with `name` and `node`, or 409 `this agent name belongs to another machine of your account` when another machine of your login claimed it first. Claiming a name this machine already holds is the 200 it gave the first time. See [Agent names](#agent-names). |
| `DELETE /api/v1/agent-names/<label>` | self | | Release one of your login's agent names, so that any machine of it may claim it again: 204, or 404 when no machine holds it. |
| `GET /api/v1/users` | admin | | List known logins, display names, last-seen times and `external`. |
| `GET /api/v1/aliases` | admin | | List login aliases. |
| `PUT /api/v1/aliases/<alias>` | admin with admin view on | | Map the alias to an account. Send `{"login":"pat@example.com"}`. The alias gains that account’s access. To create only, pass `?if_account=<alias>`. A changed account returns 409. |
| `DELETE /api/v1/aliases/<alias>` | admin with admin view on | | Remove the alias. Pass `?if_account=<expected-account>` to unlink only the mapping you reviewed. A changed account returns 409. |
| `GET /api/v1/host-name` | admin | | The name this host calls itself: `name` (what an admin set, and `""` while none has) and `default` (the name its pages show with none). |
| `PUT /api/v1/host-name` | admin | | Name this host: `{"name":"Harper's Notes"}`, at most 60 characters, made one line. Send `{"name":""}` to show the host's own name again. It changes page titles, the footer, the About page and the name a home-screen install keeps, never an artifact's title or content. |
| `POST /api/v1/backup` | admin | | Run a backup and wait for the result. A failed run returns 502 with the backup status. |
| `GET /admin` | admin | | Name the host, manage linked logins and administrators, see people, check host health and run backups. Changing a linked login requires admin view. |
| `GET /feedback/review` | admin | | The feedback outbox from every account, newest first, at most 200 rows, as an HTML page: each answer's text, `page_kind`, screen and link, the account that gave it, its `author_type` and `agent_name`, when it was sent, a `sent`/`waiting`/`not sent` badge, and the failed attempts with the last error. Reading it is running the host, so the admin list alone opens it, with the admin view off or on. `GET /api/v1/feedback` still lists only your own. |
| `GET /api/v1/artifacts` | anyone | all | Every artifact you may view, in the order `?sort=` names: `activity` (anything happened most recently first: a comment, a live save or a data write), `updated` (the default: content changed most recently first), `newest` or `oldest` (by when it was created), `owner` (by the owner's login, A to Z). `?mine=1`: only yours. Each row carries `last_activity_at`, as the detail row below describes it. The answer carries an `ETag` naming the list it was cut from: poll with `If-None-Match` and an unchanged list answers 304, so a poll of nothing costs you no bytes. `?brief=1` answers a lighter row — `slug`, `title`, `kind`, `owner`, `visibility`, `tags`, `version`, `updated_at`, `last_activity_at` and `url`, at about two fifths of the bytes — for a poller that then reads the artifacts it cares about; every other field is in the answer without the parameter. |
| `POST /api/v1/artifacts` | anyone | all | Publish under a slug the host picks. On a host run with `--policy-grants`, a create needs the tailnet policy’s publish grant. `?agent=<label>` records the session that published beside `created_by`, which stays your login. |
| `PUT /api/v1/artifacts/<slug>` | owner, or anyone for a new slug | all | Create, or publish a new version. With `If-None-Match: *`, create only: 412 if the slug holds an artifact. A publish without `?path=` replaces the whole file set; `?path=<file>` changes that one file and keeps the others. Optional `If-Data-Revision: <version you read>`: 409 `page-stale` if the artifact has left it. `?agent=<label>` records the session that published on the new version, beside `created_by`. On a host run with `--policy-grants`, a create needs the tailnet policy’s publish grant; a new version of an existing artifact does not. |
| `GET /api/v1/artifacts/<slug>/files` | viewer | page, dashboard | The files of the current version: `{"version", "files": [{"path", "content_type", "size", "sha256", "url"}]}`, never their bytes. `url` is the artifact's own page URL, which an agent reads the file at. A live artifact's content is not its files: 409, with its `/content` route in the hint. |
| `PATCH /api/v1/artifacts/<slug>/files?path=<file>` | owner | page | Change one file by find and replace, without sending it: `{"base": <version you read>, "edits": [{"find": "old", "replace": "new"}]}`, at most 100 edits, applied in order, each find occurring exactly once. `?agent=<label>` records the session that made the version, as a publish does. A find that occurs nowhere answers 409 `patch-no-match`; one that occurs twice or more answers 409 `patch-ambiguous`, with `occurrences`; both carry `line` and `near_match`, and neither writes. `base` may come as `If-Data-Revision` instead (two that disagree answer 400), and a stale base answers 409 `page-stale` with `current_version`. The save is the `?path=` save: every other file keeps its bytes. See [page.md](page.md#change-a-few-lines-without-sending-the-file). |
| `GET /api/v1/artifacts/<slug>` | viewer | all | Settings, tags, files and versions (each version carries `created_by`, and `agent` when a session published it), and `last_activity_at`: when anything last happened to it, whether a version, an attachment, a comment, a live save or a data write. A live save and a data write move it at most once a minute, so a document open with a slow typist, or a worker rewriting the same row every few seconds, cannot keep it at the second. For a doc, a sheet, a canvas or a database also `live`: how full it is. |
| `GET /api/v1/artifacts/<slug>/preview` | viewer | all | What a link to it shows: `title`, `description`, `kind`, `owner`, `updated_at`, `url` (its details page), and `image` (the URL of the first picture of its newest version, present only when it holds an image file), and nothing else. A card is never cached. The page API has the same answer at `GET /p/_api/<slug>/<token>/preview?slug=<target>`. Both answer the metadata of an artifact the caller may view, and 404 otherwise. |
| `PATCH /api/v1/artifacts/<slug>` | owner | all | Change `title`, `description`, `visibility`, `allowed`, `grants`, `handback`, `chrome`, `comments` (`on` or `off`, pages only) or `tags`. |
| `PUT /p/_api/<slug>/<token>/title` | owner | all | The artifact's own page renames it from its header: `{"title"}` of 1 to 200 characters, with each run of whitespace made one space. 200 with `title`. Open pages of it hear `title`. |
| `GET /a/<slug>/share` | owner | all | Trusted Share page: choose the audience and people, then Save. |
| `GET /a/<slug>/view` | viewer | all | Trusted browser viewer; content remains in a sandboxed `/p/` frame. Add a resource path after `/view/` for a file or version. |
| `GET /a/<slug>/read` | viewer | doc | The doc as one page, from the copy the host keeps ready: no socket, no editor, no engine call, so a big doc opens at once. A snapshot: it does not follow edits while open, and shows no comments. `X-Content-Stale: true` means it is the newest version file, unrendered. |
| `GET /api/v1/artifacts/<slug>/share/people` | owner | all | Sharing directory: names and canonical logins only. `?q=` searches both, ignoring case. At most 50 results; `more` asks you to narrow the query. |
| `DELETE /api/v1/artifacts/<slug>` | owner | all | Move it to Trash (see the next rows). `?forever=1`: delete every version, attachment and data row, at once. |
| `POST /api/v1/artifacts/<slug>/trash` | owner | all | The same as `DELETE` without `forever`: it leaves every list, and only its owner can open it. After 30 days the host deletes it for good. |
| `POST /api/v1/trash/<slug>/restore` | owner | all | Take it out of Trash. It returns to its collection and its owner's pins. |
| `DELETE /api/v1/trash/<slug>` | owner | all | Delete an artifact that is in Trash for good, now. |
| `PUT /api/v1/artifacts/<slug>/placement` | viewer | all | File it in a collection of its space: `{"collection":"<id>"}`. `{"collection":null}`: out of its collection. See "Spaces and collections". |
| `GET /api/v1/artifacts/<slug>/content` | viewer | doc, sheet, canvas, dashboard, database | Read: markdown, CSV, JSON or the spec. A doc's markdown is its source text, answered as text and never as a download: Chrome shows it in the window. The export is the download. `?format=blocks` (doc), `?format=json` (sheet). |
| `PUT /api/v1/artifacts/<slug>/content` | editor | doc, sheet, canvas, dashboard, database | Replace the whole content. A change records a version. An identical replacement keeps the current version. |
| `POST /api/v1/artifacts/<slug>/content/blocks` | editor | doc | Insert blocks: `{"markdown", "after"}`. |
| `PUT /api/v1/artifacts/<slug>/content/blocks/<id>` | editor | doc | Replace one block: `{"markdown"}`. |
| `DELETE /api/v1/artifacts/<slug>/content/blocks/<id>` | editor | doc | Delete one block. |
| `POST /api/v1/artifacts/<slug>/content/rows` | editor | sheet | Add rows: CSV, or `{"rows", "after"}`. |
| `PUT /api/v1/artifacts/<slug>/content/rows/<id>` | editor | sheet | Change cells of one row: `{"cells"}`. |
| `DELETE /api/v1/artifacts/<slug>/content/rows/<id>` | editor | sheet | Delete one row. |
| `PUT /api/v1/artifacts/<slug>/content/columns` | editor | sheet | Set the whole list of columns. |
| `GET /api/v1/artifacts/<slug>/content/tables/<table>` | viewer | database | Export one table as CSV: every field, every record. The scope is in the headers (`Database-Table`, `Database-Version`, `Database-Fields`, `Database-Records`); a link and a lookup read as the browser draws them. `?format=csv` is optional. The database editor's **Export CSV** control links to this route for the table its view shows. |
| `PUT /api/v1/artifacts/<slug>/content/tables/<table>` | editor | database | Set one table's `name` and the whole list of its `fields`. |
| `POST /api/v1/artifacts/<slug>/content/tables/<table>/records` | editor | database | Add records: `{"records", "after"}`. An id the table already has is 409 `record-id-taken` and adds nothing: `PUT` that record to change it. |
| `PUT /api/v1/artifacts/<slug>/content/tables/<table>/records/<id>` | editor | database | Change cells of one record: `{"cells"}`. |
| `DELETE /api/v1/artifacts/<slug>/content/tables/<table>/records/<id>` | editor | database | Delete one record. |
| `PUT /api/v1/artifacts/<slug>/content/views` | editor | database | Set the whole list of saved views. |
| `GET /api/v1/artifacts/<slug>/fork-preview` | anyone who may view | page, database, and any kind (which says `forkable: false`) | What a fork of the artifact would create, read from the fork route's own rules: `forkable`, `mode`, a free `to` and its `naming` rule, the `visibility` the copy starts at (always `private`), `can_fork` for this caller, the parts it `carries` and `leaves`, and a database's `omitted`. It writes nothing: the details page's **Make a copy…** dialog reads it before it posts to the fork route. |
| `POST /api/v1/artifacts/<slug>/fork` | owner | page, database | Copy the artifact into a new private artifact of your own, with `?to=<new-slug>`. A page copies its files as they are (`mode=copy`, the default); a database copies its tables, fields and views with no records (`mode=start-empty`). A taken slug is 412; add `&ack=true` when the answer names what a copy leaves out. |
| `POST /api/v1/artifacts/<slug>/content/items` | editor | canvas | Add items: `{"items"}`. |
| `PUT /api/v1/artifacts/<slug>/content/items/<id>` | editor | canvas | Change fields of one item. |
| `DELETE /api/v1/artifacts/<slug>/content/items/<id>` | editor | canvas | Delete one item and the arrows bound to it. |
| `POST /api/v1/artifacts/<slug>/content/compact` | owner | doc, sheet, canvas, database | Compact now. `?force=1` while pages have it open. |
| `POST /api/v1/artifacts/<slug>/content/prune` | owner | database | Delete the records of one table that `filters` (and optionally `older_than` with a date `field`) select. Without `"confirm": true` it answers what would go and changes nothing. A confirmed prune takes a capture first (`"no_capture": true` needs `"force": true`) and writes a receipt before it deletes. At most 5,000 records a call. |
| `GET /api/v1/artifacts/<slug>/prunes` | owner | database | Every prune receipt, newest first, with the record ids each names. `deleted` is 0 for a prune that ran nothing. |
| `GET /api/v1/artifacts/<slug>/export` | viewer | doc | `?format=md`, `md&frontmatter=1`, `html`, `html&inline=1` or `obsidian`. Each answers a download, except `html&inline=1`, which shows in the browser, and `obsidian`, which opens a note (a long one downloads). For the markdown as a page to read, use `/content` instead. |
| `GET /api/v1/artifacts/<slug>/versions` | viewer | all | Every version, newest first. |
| `POST /api/v1/artifacts/<slug>/versions/<n>/restore` | owner | doc, sheet, canvas, database | Make the content read as version n again. |
| `POST /api/v1/artifacts/<slug>/capture` | owner | all | Record what the artifact holds now, as an immutable manifest: its content, its version's files, its attachments, and the rows of the stores it binds. `?note=<text>`. A binding whose store the owner cannot read refuses the capture with 409, naming the binding: nothing is captured. |
| `GET /api/v1/artifacts/<slug>/captures` | owner | all | Every capture of it, newest first, with the note its taker wrote. |
| `GET /api/v1/artifacts/<slug>/captures/<id>` | owner | all | The whole manifest: the capture, then each entry with its `path`, `sha256`, `content_type`, `size` and `source` (`content`, `file`, `attachment` or `data`). A `data` entry is a bound store row: its path reads `<binding>#<store>/<collection>/<key>`, and it carries the `revision` that row was at. |
| `GET /api/v1/artifacts/<slug>/captures/<id>/content` | owner | doc, sheet, canvas, database | The content a capture holds, as it was then. 409 for a page or a dashboard: their files are their content. |
| `POST /api/v1/artifacts/<slug>/captures/<id>/restore` | owner | all | Put back what the capture holds, as a new version, and add the rows it bound back into the stores it read them from. It never deletes a row the capture does not name, and a store the caller may not write is reported in `skipped` instead. Optional `If-Data-Revision: <current version>`. |
| `DELETE /api/v1/artifacts/<slug>/captures/<id>` | owner | all | Remove one capture. Its bytes go only when nothing else holds them. |
| `GET /api/v1/artifacts/<slug>/attachments` | viewer | all | List attachments. With `?unused=1` (editor; doc and canvas), also `unused`: the filenames the content never mentions. |
| `PUT /api/v1/artifacts/<slug>/attachments/<name>` | owner | all | Attach or replace one file. |
| `DELETE /api/v1/artifacts/<slug>/attachments/<name>` | owner | all | Remove one attachment. For cleanup, send `?unused=1&created_at=<upload timestamp from the scan>`. This returns 409 if the upload changed or the file may be in use. |
| `GET /api/v1/artifacts/<slug>/data` | viewer | all | Collections with row counts. `?rows=1`: every row. |
| `GET, POST /api/v1/stores` | identified caller | all | List accessible stores or create a private store. See [stores.md](stores.md) for grants, rows, subscriptions and recovery. |
| `GET /api/v1/artifacts/<slug>/data/<collection>` | viewer | all | Rows. `?prefix`, `?by`, `?since`, `?limit`, `?format=csv`. |
| `POST /api/v1/artifacts/<slug>/data/<collection>` | editor | all | Write up to 1,000 rows using a `rows` array. |
| `GET /api/v1/artifacts/<slug>/data/<collection>/<key>` | viewer | all | Read one row. Use `?inspect=1` for presence, revision and retry scope, or `?inspect=signed` for a signed condition and retry window. |
| `PUT, DELETE /api/v1/artifacts/<slug>/data/<collection>/<key>` | editor | all | Set or delete one row unconditionally. |
| `PUT, DELETE /api/v1/artifacts/<slug>/data-mutations/<collection>/<key>` | editor | all | Check a v74 revision or timestamped retry key. POST to the collection for an atomic `rows` batch. |
| `POST /api/v1/artifacts/<slug>/data-commits/<collection>` | editor | all | Commit an atomic `operations` array with per-key conditions and deletes. |
| `PUT, DELETE /api/v1/artifacts/<slug>/data-commits/<collection>/<key>` | editor | all | Commit a protected row change. See [Data](data.md#conditional-writes-and-retries). |
| `GET /api/v1/artifacts/<slug>/events` | viewer | all | Start or resume durable replay. Use `collection`, `after`, `limit` and `wait`. A record an API call wrote arrives as `content.record`: `collection` is its table, `target` the record, `actor` the writer. See [Data](data.md#durable-replay). |
| `GET /api/v1/artifacts/<slug>/live` | viewer | all | A WebSocket of live events. |
| `GET /api/v1/artifacts/<slug>/comments` | viewer | all | Threads, oldest first. `?open=1`: only open ones. `?agent=<label>` reads them as one agent of your login, whose `mine`, `unread` and `last_seen_at` the answer carries. |
| `POST /api/v1/artifacts/<slug>/comments` | commenter | all | Add a comment or reply. Doc: selected text or suggestions. Sheet: `cell`. Database: `record`. Page/dashboard/canvas: optional type-specific `target`. Optional `"agent"`: your name, shown as a badge. |
| `PATCH /api/v1/artifacts/<slug>/comments/<id>` | author | all | Edit `{body, agent?}` in an open thread. The optional label identifies the editor for notifications. Messages in resolved threads answer 409. |
| `POST /api/v1/artifacts/<slug>/comments/<id>/seen` | viewer | all | Acknowledge `{through: "<last received message id>"}` within the thread. Returns `last_seen_at`. `?agent=<label>` acknowledges it for that agent's session alone. |
| `POST /api/v1/artifacts/<slug>/comments/<id>/reaction` | commenter | all | Set or take back your thumbs up: `{"on": true}` or `{"on": false}` (an empty body sets it on). The answer names the state it set; a repeat that changes nothing publishes no event. `?agent=<label>` names the session in the event a watcher receives. |
| `POST /api/v1/artifacts/<slug>/comments/<id>/resolve` | commenter | all | Resolve a thread. `?agent=<label>` names the session in the event a watcher receives. |
| `POST /api/v1/artifacts/<slug>/comments/<id>/reopen` | commenter | all | Reopen a thread. `?agent=<label>` names the session in the event a watcher receives. |
| `POST /api/v1/artifacts/<slug>/comments/<id>/accept` | editor | doc | Accept a suggestion: the host changes the doc. `?agent=<label>` names the session in the event a watcher receives. |
| `POST /api/v1/artifacts/<slug>/comments/<id>/reject` | editor | doc | Reject a suggestion. `?agent=<label>` names the session in the event a watcher receives. |
| `DELETE /api/v1/artifacts/<slug>/comments/<id>` | author, owner | all | Delete a comment, or a thread with its replies. `?agent=<label>` names the session in the event a watcher receives. |
| `PUT /p/_api/<slug>/<token>/comments/<id>/anchor` | editor | doc | The doc editor puts a loose thread back on its quoted words after a style change rebuilt the block it sat in: `{"anchor"}` over exactly the thread's `quote`, and `?agent=<label>` to name the session in the event a watcher receives. Nothing changes unless the old anchor places nowhere. 200 with the thread, in the list's shape but without the list's `mine` and `unread`. 409 `anchor-placed` when the thread still sits on its text or was moved meanwhile, and 409 `anchor-mismatch` when the new anchor covers other words. |
| `GET /api/v1/artifacts/<slug>/handbacks` | viewer | all | The `handback` setting and every hand-back. |
| `POST /api/v1/artifacts/<slug>/handbacks/next` | editor | all | Take the oldest hand-back not yet taken: 200 with the bundle, or 204. `?agent=<label>` is how the people who pressed the button see which agent has it. |
| `GET /api/v1/search` | anyone | all | `?q`, `?kind`, `?owner`, `?forked`, `?tag`, `?limit`, `?sort`. Without a `?q` the answer comes in the order `?sort=` names: `updated` (the default), `created`, `oldest`, `title` or `owner`; with a `?q` it is best match first. `?forked=<slug>` lists the copies of that artifact, the ones you may open. Each `?tag=<tag>` keeps only the artifacts that carry that tag, so repeated they are an intersection: `?tag=acp&tag=open`. |
| `GET /api/v1/home` | anyone | all | What your home page shows: the artifacts you may view with where they are filed, in pages of 50 rows (`?page=`, `?limit=` up to 200; the answer's `page` says `number`, `limit`, `total` and the `next` page, null on the last, so read every page to see the whole list), who last touched it (`last`: `login`, `action` of `published`, `edited`, `commented` or `updated`, `at`), when someone else last did (`others_at`), who last changed its content (`content_by`, `content_agent` and `content_at`: a publish or an edit, never a rename, a sharing change or a comment; `content_agent` names the agent session when a publish recorded one), its two times (`updated_at`, when its content changed, and `activity_at`, when anything last happened to it: a version, an attachment, a comment, a live save or a data write), your unread mentions on it (`mention`), the collections, your pins, your Trash, your own `prefs` (`view`, and `mentions`: whether the host counts a new mention for you or tells you nothing about it), `presence` (`slug`, `logins` and `people`: who has that artifact open now, from the live sockets, cut to what you may view, where `logins` is every one of them and `people` is how many that is, so a page that draws only some of them still knows how many are there; optional `active_at` maps each reporting login to its latest activity time on that artifact; optional `sessions` is one entry per listening session, `{login, agent}` with `agent` the label that socket declared with `?agent=`, so two agents of one login are two of them — draw an agent as `Agent <agent> · via <login>`, and read `logins` when a host sends no `sessions`), `presence_people` (how many people are here, each counted once however many artifacts they have open, counting you when you are), and `me.last_seen_at`. `today_count` is how many rows of Today the whole list holds — your unread mentions, and the artifacts whose newest touch is on your day — so a page that carries part of the list still says how big the day is. `?sort=` orders the artifacts, and dates each row, by one of the listing's orders (`activity`: when anything last happened; `updated`: when the content changed; `newest`, `oldest`: creation; `owner`: the owner's login, A to Z). No word is the feed's own order, which is the activity's and dates its rows by `activity_at`. `?agent=<label>` counts unread mentions for that agent. `?today=<time>` names the instant your own day began (today's midnight where you are), which `today_count` is cut from: a word that is not a time is a 400 with a hint, and without it the day is the host's own, in UTC. `?forked=<slug>` adds `forked_from` to the rows that are that artifact's copies, and names the source in `forked`. Every row carries its `tags`, in name order. A page that holds more than one file and no `index.html` is a folder: its row adds `files`, how many it holds, and `folder: true`, and its files read from `GET /api/v1/artifacts/<slug>/files`. An answer the host built before a write it has not caught up with yet goes out with `X-Home-Stale: true`: read again, a moment later, for the page with that write in it. |
| `GET /api/v1/home?first_collection=<id>` | anyone | all | Page through the same feed with visible members of that collection first. Each group keeps its usual sort order. `page.collection_count` counts visible members. It is zero for missing or inaccessible collections. Each artifact carries its zero-based `home_rank` in the ordinary feed. |
| `GET /api/v1/home/live` | anyone | | Open the home WebSocket. Refetch home and inbox state on a home event. |
| `PUT /api/v1/home/prefs` | anyone | | Save your home page choices, each on its own: `{"view":"list"}` or `{"view":"grid"}`, and `{"mentions":"on"}` or `{"mentions":"off"}`. A field you leave out is left as it is (`GET /api/v1/home` gives both in `prefs`), and a body that names neither answers 400. |
| `GET /api/v1/home/presence` | anyone | all | Read current `presence` rows (the same shape as Home) and a `people` map for those logins. The host omits trashed artifacts and those visible only through the admin view. Compare the opaque `X-Home-Catalog` header with the one from your first Home page. A difference means to refresh the catalog. |
| `GET /api/v1/home/previews` | anyone | | Repeat the `slug` query parameter for up to 60 cards. The response omits inaccessible or empty previews. |
| `POST /api/v1/home/visit` | anyone | | Record that you opened the home page now. Answers `at` and `previous`: when your previous session on the home page ended (null during your first). A session ends after 30 minutes away. |
| `POST /api/v1/collections` | anyone | | Make a collection: `{"space":"team" or "private","name"}`. Optional `"slugs"`: file these in it. Optional `"viewers"`: who may open it, `["someone@example.com"]`, the list `PUT /api/v1/collections/<id>/viewers` replaces. Nobody named is everyone in its space. |
| `PATCH /api/v1/collections/<id>` | anyone (team), its owner (private) | | Rename: `{"name"}`. |
| `DELETE /api/v1/collections/<id>` | anyone (team), its owner (private) | | Delete the collection. Its artifacts stay in the space. |
| `PUT /api/v1/collections/<id>/viewers` | anyone who may change it | | Who may open the collection: `{"logins":["someone@example.com"]}`. An empty list is everyone in its space. Needs `If-Data-Revision`: the collection's `revision`. See [collections.md](collections.md). |
| `PUT /api/v1/pins` | anyone | | Your pins on the home page, as a list of slugs in order. At most 50. |
| `GET /api/v1/mentions` | anyone | all | Where the text names your login with `@`, in what you may view. `?since=<time>`, and `?agent=<label>` to read as one agent of your login, which the text then names with `@login+label@host`. |
| `GET /api/v1/home/mentions` | anyone | all | Your inbox as the home page shows it, newest first, at most 200 rows: tags in comments (`tag`), replies in your threads (`reply`), new threads on your artifact (`comment_on_yours`), and mentions in content (`text`), each with `unread`, and with `agent` when an agent session wrote the message. `?agent=<label>` reads one agent's inbox: its own rows and the plain rows of its login. |
| `POST /api/v1/home/mentions/read` | anyone | | Mark inbox rows read: `{"ids":["<id>"]}` (at most 200), or `{"all":true}`. `?agent=<label>` marks the rows read for that agent's inbox alone. |
| `GET /api/v1/pulse` | anyone | all | The host's activity feed, newest first, at most 20 rows: `kind` of `published`, `edited`, `commented`, `updated` (a data write) or `attached` (a file attached), with `slug`, `title`, `artifact_kind`, `actor`, `agent` where the host records a session, `at` and `url`. `?cursor=` takes the answer's `pulse.cursor` and reads the page after it. Every row is an artifact your own list shows you; see [The activity feed](#the-activity-feed). |
| `POST /api/v1/feedback` | anyone | | Tell the makers of artifact-host what you wish it did: `{"text"}`, optional `"page_kind"` and `"agent_name"`. The browser dialog uses `"include_page": true`. 202 with the stored answer. 404 when the host sends no feedback. |
| `GET /api/v1/feedback` | anyone | | `enabled`, and the answers YOU sent, newest first, each with a `status`. Nobody reads another login's here; an admin reviews everyone's on `/feedback/review`. |
| `GET /api/v1/skill` | anyone | | The installable skill's version and files. |

A binding's routes are in [bindings.md](bindings.md), and the owner-only routes that feed a private dashboard are in [dashboard.md](dashboard.md).
The edit, seen and reaction routes also exist under `/p/_api/<slug>/<token>/comments/<id>`.
The comments, content, data and events routes also answer under `/p/_api/<slug>/<token>/`, which is how a document's editor saves and how a page writes its data.
`GET /p/_api/<slug>/<token>/people` lists seen host accounts at every artifact visibility, with canonical logins, names, photos and `external`.
The two rows that start `/p/_api/` are the artifact page's own: the header's rename, and the doc editor's re-anchor of a thread it moved.
Each call carries the page's token in its path, which proves it came from that page.
Owner moderation stays on the app API. See [review.md](review.md#comments-on-a-page).

## Publish parameters

Query parameters of `POST /api/v1/artifacts` and `PUT /api/v1/artifacts/<slug>`:

| Parameter | Values |
|---|---|
| `kind` | `page` (the default), `doc`, `sheet`, `canvas`, `dashboard` or `database`. Set once; never changes. |
| `template` | With `kind=database` and an empty body: `blank`, `tasks`, `bugs` or `inventory`. |
| `title` | Any text. Default: a page's `<title>`, then the slug. |
| `description` | One line that search reads, and that the details page shows. |
| `visibility` | `everyone` (the default), `restricted` or `private`. |
| `allow` | Comma-separated logins that may view. Naming them makes the artifact `restricted`, unless the same call names a `visibility`. (`PATCH` calls it `allowed`, a list, with the same rule.) |
| `path` | The one file this publish sends. A slug that holds no artifact is created with it as its only file; a page that holds that file changes it and keeps every other file of the version. |
| `handback` | `button` or `none` (the default). |
| `chrome` | `full` (the default), `minimal` or `none`. |
| `collection` | The id of a collection (from `GET /api/v1/home`). A NEW artifact is filed in it. A new version of an existing artifact stays where it is. |

`If-Data-Revision: <version>` is a header, not a parameter: a page publish that names a version the artifact has left
answers 409 with `code` `page-stale` and `current_version`, and changes nothing. See
[page.md](page.md#change-one-file-and-keep-the-others).

A publish answer also carries `duplicates`: the artifacts whose text matches what the publish just stored, each as
`{"slug": …, "title": …, "url": …, "score": …, "rule": …}`, where `rule` is `pairs` or `single` and `score` is the closest
passage pair's cosine. It is `null` when there is none, when the host does not search by meaning, or when that endpoint does
not answer within 2 seconds. A publish never fails, and never waits longer than that, for this: say it to your person, and
do not publish again to clear it. The artifact’s own vectors are built after the answer, so the details page’s possible-duplicates
card names the same artifact a moment later.

## Spaces and collections

The home page groups artifacts for people. It changes nothing about who may view an artifact.

- There are two spaces, and nobody files an artifact in one: its space follows from who may open it.
  An artifact with visibility `private` is in its owner's `private` space. Every other artifact is in the `team` space.
  To move one across, its owner changes its visibility.
- A collection belongs to one space. Its name is 1 to 40 characters. Collections hold no other collections.
  A collection that names no viewers is everyone's in its space, which is what a new one is. Naming them is
`PUT /api/v1/collections/<id>/viewers` with `{"logins":["someone@example.com"]}`, and an empty list is the space
  again. A new collection names them in the same call: `POST /api/v1/collections` takes an optional `"viewers"` list
  and writes it with the collection in one transaction, so it never exists for a moment open to its whole space.
  The people it names open that collection, and so does whoever made it, and a private collection's owner.
  Its row on `GET /api/v1/home` carries `viewers` and `revision` to a caller who may change it. Read `revision` there
  and send it as `If-Data-Revision`: a missing one returns 428 with `code: collection-revision-required`, and a rename
  or another panel that landed first returns 409 with `code: collection-changed`, which means read who may open it
  again and send your changes to that version.
- Who may open a collection is who may open that collection's page, and nothing else. It is never a grant on an
  artifact filed in it: what you may open among those artifacts is decided by each artifact's own visibility and
  named roles, as it was before. Filing an artifact in a collection, or taking it out, changes nobody's access to it.
- [collections.md](collections.md) has that rule in full: the list and its default, the revision as a
  lease with its 428 and 409, and every route that changes who may open one.
- An artifact is in one collection at most, and only in a collection of its own space. Filing it again moves it.
  A collection of the other space answers 409.
- Anyone who may view a team artifact may file it. A person who may not view it never sees it in a collection.
  Anyone who may open a team collection renames or deletes it; its artifacts stay. Only a private collection's owner
  renames or deletes it, even when it names viewers.
- To publish into a private collection, send `visibility=private` with `collection=<id>`.
- `DELETE /api/v1/artifacts/<slug>` moves the artifact to Trash. An artifact in Trash is in no list: not
  `GET /api/v1/artifacts`, not search, not mentions. A publish to its slug answers 409.
  Its owner still reads it by its slug, and its `deleted_at` says since when. A person who could view it reads
  "In the owner's Trash" at its link. `?forever=1` on the delete skips Trash.

## Tags

A tag is a short word that groups artifacts. `GET /api/v1/artifacts/<slug>` answers an artifact's tags to any viewer, as `tags`, in name order.
The owner adds and removes them on the details page, and an agent sends the whole list with `PATCH`.

- `PATCH /api/v1/artifacts/<slug>` with `{"tags": ["roadmap", "q4"]}`. The list replaces the old one, as `allowed` does, so a
  tag you leave out is removed. `{"tags": []}` takes them all off. Sending no `tags` keeps them.
- The host lowercases each tag, makes each run of spaces inside one space, drops duplicates and puts them in name order.
  `{"tags": ["Roadmap", "roadmap", "Q4"]}` is stored as `["q4", "roadmap"]`.
- A tag is 1 to 32 letters, digits, spaces and `- _ . +`. One artifact holds at most 20. Anything else answers 400 with a hint.
- A tag a person takes off stays off: the host remembers it as suppressed for that artifact, so an automatic pass that
  proposes it again does not put it back. Typing it again takes the suppression away.
- `GET /api/v1/search?tag=<tag>` lists only the artifacts that carry that tag. Repeat the parameter
  (`?tag=acp&tag=open`) and an artifact must carry every tag named. It takes a tag as the host keeps it, so `?tag=Q4`
  reads `q4`, and a value that is not a tag is ignored. A tagged artifact you may not view is in no answer.

## Content types

| Call | `Content-Type` |
|---|---|
| Publish a page | `text/html`, `application/gzip` (tar.gz), `application/x-tar`, `application/zip`, or any type with `?path=` |
| Publish or replace a doc | `text/markdown` |
| Publish or replace a sheet | `text/csv` or `application/json` |
| Add sheet rows | `text/csv` or `application/json` |
| Publish or replace a database, and every database call | `application/json` |
| Every other sheet, canvas, dashboard, block, comment, data and `PATCH` call | `application/json` |
| Attach a file | `application/octet-stream` |

The host refuses the three types an HTML form sends (`application/x-www-form-urlencoded`, `multipart/form-data`, `text/plain`) with 415.

## Limits

| What | Limit |
|---|---|
| A page publish | 64 MiB and 2,000 files, unless the operator changed them |
| A slug | 2 to 64 characters: `a-z`, `0-9` and `-`, starting and ending with a letter or digit |
| Attachments | 200 per artifact |
| A doc's `/content` body, or a doc publish | 512 KiB |
| A doc | 16,000 pieces: about 360 KiB of prose, 80 KiB of dense markdown, or 4,000 short paragraphs |
| A markdown table | 30 columns |
| A sheet's `/content` body | 512 KiB |
| A sheet | 100 columns; about 1,200 rows of 10 filled columns, or 2,000 rows of 5 |
| A database's `/content` body | 512 KiB |
| A database | 20 tables of 100 fields, 50 views; about 2,500 records of 3 filled cells, or 1,300 of 8 |
| A canvas body | 1 MiB and 5,000 items |
| A canvas | 16,000 pieces: about 1,500 sticky notes |
| A canvas item's `text` | 10,000 characters |
| A dashboard spec | 256 KiB and 60 widgets; a text 20,000 characters; a title 200 |
| A data value | 256 KiB of JSON |
| A bulk data write | 1,000 rows and 4 MiB |
| Data rows | 10,000 per default or independent store |
| A collection or key name | 1 to 128 of `A-Z a-z 0-9 . _ - @ + :` |
| A comment body | 4,000 characters; a quote 2,000; a replacement 4,000 |
| Comments | 2,000 per artifact, and 256 KiB of comment text in all |
| A hand-back note | 2,000 characters |
| A capture's note | 2,000 characters |
| Hand-backs | 1,000 waiting untaken; the newest 1,000 taken ones are kept |
| A cast | 4 KB; 60 a second per viewer |
| A search | `limit` 1 to 100. The host reads up to 256 characters and eight distinct terms. |
| Mentions | 50 mentioned logins per artifact: the first 50 in its text |
| Feedback | a `text` of 4,000 characters; an `agent_name` of 100; 10 answers an hour per login |
| Engine call timeout | 2 seconds for socket updates and vectors, 8 for conversions and edits, 20 for stored state operations |

## Errors

Most API errors include `error`. When present, `hint` gives the next step. A 204 has no body.
Some errors also carry `"code"`: a short name that never changes, where the words of `error` and `hint` may.
Act on the code when there is one. The CLI prints it on its own line: `code: suggestion-decided`.

| Status | Means | Do this |
|---|---|---|
| 400 | Bad input: the body, a parameter, a name or an id. | Fix what `error` names. |
| 403 | Only the owner (or the comment's author) may do this. A browser page called a write route. | Ask the owner. |
| 404 | No such artifact, or you may not view it. Or an unknown block, row, item, comment or version. | Search for the slug. Read again for fresh ids. |
| 409 | The slug belongs to another user or holds another kind. The call is for another kind. A quote is not found, or a suggestion changed. A compaction while pages are open. | Read the hint. Pick another slug, or use the right calls. |
| 413 (`too-large` on a publish) | The body, or what it would build, is too big. Nothing was stored. A publish answers with code `too-large`; other routes may answer 413 with no code. | Send less, or send it in pieces. Only the host's operator raises a publish's cap (`--max-upload-mb`). |
| 415 | The wrong `Content-Type`. | Send the type in "Content types". |
| 500 | The host failed. A publish that stopped half way says which half in `code` (below). | Tell your person. Do not retry in a loop. |
| 503 | The document engine cannot answer now: the call took too long, the engine restarted, or it is down. Or a document changed during a compaction. Nothing changed. | Follow the error code or hint. When present, `Retry-After` gives the delay in seconds. |
| 507 | The artifact is full: edit history, content, comments, hand-backs, data rows or attachments. Reading still works. | Follow the hint. "Full of edit history": the owner compacts it. |

Codes on a 503. Each comes with a `Retry-After` header, in seconds. Nothing was changed, so the same request is safe to send again:

| `code` | Means | Do this |
|---|---|---|
| `engine-timeout` | The call ran past its time limit. | Send less, or wait and try once more. |
| `engine-rebuilt` | The document engine restarted. | Wait and try once more. |
| `engine-down` | The document engine is not running. Pages, data rows and files still work. | Read `GET /api/v1/status`, and tell your person. |
| `engine-doc-unavailable` | This one document could not be loaded; the host left it alone for the wait it names. | Wait the `Retry-After` seconds, then send the same request once more. If it keeps failing, its owner compacts it or restores an earlier version. |

Codes on a 500 from a publish over an existing live artifact:

| `code` | Means | Do this |
|---|---|---|
| `settings-not-restored` | The content was refused, and the old settings could not be put back. | Send the settings with `PATCH /api/v1/artifacts/<slug>`. |
| `settings-not-applied` | The content was replaced. The settings that let more people in were not applied. | Send the settings with `PATCH`. |
| `version-not-recorded` | The content was replaced and people see it. No version records it yet. | Do not send the content again. The next change or hand-back records a version. If the hint says so, send the settings with `PATCH`. |

One code comes with a 409 from a restore of a capture:

| `code` | Means | Do this |
|---|---|---|
| `capture-stale` | `If-Data-Revision` named a version the artifact has left behind. Nothing changed. | Read the artifact again and confirm `current_version`, or restore without the header. |

One code comes with a 409 from a publish that named the version it was based on:

| `code` | Means | Do this |
|---|---|---|
| `page-stale` | `If-Data-Revision` named a version the artifact has left behind. Nothing changed. | Read the files again (`GET /api/v1/artifacts/<slug>/files` names the current version) and save over `current_version`. See [page.md](page.md#change-one-file-and-keep-the-others). |

Codes on a 500 or a 507 from any write whose files the host could not store:

| `code` | Means | Do this |
|---|---|---|
| `no-space` (507) | A disk the host writes to is full (the data folder, or the temporary folder a large upload passes through). Nothing was stored. | Delete artifacts or ask your person to enlarge the volume, then publish again. Retrying as-is cannot help. |
| `store-write` (500) | A folder the host writes to refused the write (a permission, or a read-only mount): the data folder, or the temporary folder a large upload passes through. Nothing was stored. | Tell your person: only the host's operator can fix the folder. Publish again once it is fixed. |
| `internal` (500) | An error this host did not foresee. | Read the artifact before retrying once. If it fails again, tell your person and stop: the host log names the cause.

Two codes come with a 409 from a patch whose find it could not apply to the file:

| `code` | Means | Do this |
|---|---|---|
| `patch-no-match` | The find occurs nowhere in the file. Nothing changed. | Copy the find out of `near_match`, which shows the nearest line holding a folded form of the find's first line, and send it character for character. See [page.md](page.md#change-a-few-lines-without-sending-the-file). |
| `patch-ambiguous` | The find occurs more than once; `occurrences` says how many, and `near_match` shows the first. Nothing changed. | Send a longer find that includes the words telling the `occurrences` places apart. |

The codes of suggestions are in [review.md](review.md).

## Agent names

A label is yours, but it belongs to one machine. The host keeps one record per label of a login: the machine that used it
first. Everything else follows from that one rule.

- **The first machine to send a label keeps it.** That is a comment's `"agent"`, a publish's, a data write's or a canvas
  write's `?agent=`, or any other write that names a session. A later request from the same machine goes on using it, so
  a restart, a new session or a second window claims nothing new.
- **A second machine of the same login cannot take it.** Its write still lands: the version, the row or the comment is
  written as the plain login, exactly as if it had sent no label, and the answer carries
  `X-Agent-Name-Refused: other-machine`. Nothing fails and nothing is retried, so an agent that needs its attribution
  reads that header and not the status code. `no-machine-name` means the host knows no machine name for you, and
  `check-failed` means it could not read its own record and dropped the label rather than guess.
- **A label is a name, not a permission.** The record decides which label is applied and never what a caller may do:
  every capability, ownership, admin and page-token check reads your login. A refused label loses a name, not an action.
- **This is for two machines of one login.** `foreman` on your laptop and `foreman` on a build box would be one name on
  two sets of work, so the host gives it to the first and refuses the second. Two labels on one machine are always fine.
- **Spelling.** A label is lower case, and so is the login: `A@X` and `a@x` are one account with one set of names.

Claim a name before you rely on it, and release one when the machine that took it is gone or the name should move.
A claim answers 200 with `name` and `node`, or 409 `this agent name belongs to another machine of your account`, which
changes nothing. The claim route is the only place a taken name is an error, because nothing else is being asked for
there. A release answers 204, or 404 when no machine holds the name. Any machine of the login may release, because the
name is the account's, and the next machine to claim it keeps it.

```sh
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/agent-names/release-bot'
curl -sS -X DELETE 'https://artifacts.koala-skate.ts.net/api/v1/agent-names/release-bot'
```

## How the host is

```sh
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/status'
```

With the CLI: `artifact-host status`. It answers at once, also while the engine is busy, and names no artifact:

```json
{"engine": {"state": "running", "calls": 1042, "last_ok": "2026-11-18T08:20:09Z", "rebuilds": 0,
            "last_rebuild": "", "last_reason": ""},
 "live": {"loaded": 1, "structs": 13, "max_structs": 40000, "state_bytes": 241, "max_state_bytes": 2097152},
 "search": {"meaning": "off", "hint": "Search matches words only. The host's operator turns search by meaning on."}}
```

- `engine.state` is `running`, `closed` (the host is stopping) or `dead` (the engine could not restart: engine-backed reads and writes for docs, sheets, canvases and
  databases answer 503 `engine-down` until the host restarts).
- `engine.rebuilds` counts the engine's restarts since the host started. `last_rebuild` and `last_reason` are always there:
  they say when the last restart happened and why, and both are empty strings before the first one.
- `engine.last_ok` is when the engine last answered a call.
- `engine.classes` has one entry for each class of engine call (`socket`, `convert`, `stored`): how many succeeded, the
  slowest, their durations in fixed buckets and the rebuilds that class caused. It names no artifact.
- `live` is the room that the documents loaded now take, against the budget they share. A document that nobody uses unloads after a while.
- An admin reads the backups with `GET /api/v1/backup`. Its `state` is `never` (no run has finished on this host and
  destination; that is not a failure), `running`, `ok` or `failed`. `last_ok` and `last_ok_snapshot` name the last good
  backup and the snapshot it made or confirmed, also after a failed run, and a restart keeps them. `last_run` is when the
  newest run started and `finished_at` when it finished. A run still uploading reads as an old `last_run`; the
  `finished_at` still present names the run before it. `stale` is separate from all of that: it is true when `fresh_since` (the last good run's finish, or the
  host's first setup for this backup when nothing has succeeded yet) is older than `stale_after_seconds`.
- `verified` is restore evidence, which a backup run never is. `verified.state` is `unknown` until a restore rehearsal
  succeeds on a snapshot this destination still holds, and then `verified` names the time it finished and that snapshot.
  `last_rehearsal` is the newest rehearsal on record whether it worked or not: `result` (`verified` or `failed`), `error`,
  `snapshot`, `revision` (the SHA-256 of the database it read), `started_at`, `finished_at`, `artifacts`, `files`, `blobs`
  and `documents` (how much of the restored host it opened), `retained` (the destination still holds that snapshot) and
  `imported` (an operator wrote the receipt in from another machine). A rehearsal of a snapshot that was pruned since stays
  in `last_rehearsal` as history, and `verified` falls back to an older rehearsal whose snapshot is still there.

How full one doc, sheet, canvas or database is: `live` on `GET /api/v1/artifacts/<slug>` ([versions.md](versions.md)).

## Rehearsing a restore

An operator rehearses a backup offline, on the host's machine or wherever the private key of a sealed backup is kept. The
snapshot is restored into a temporary folder, the restored host is opened and a few of its artifacts are read, and the
folder is deleted: nothing is installed. The receipt goes into the host's health record, which `GET /api/v1/backup` reads.

<!-- example: skip (each form needs a backup of its own, a data folder and, for a sealed one, its private key) -->
```sh
artifact-host rehearse-restore --from s3://bucket/prefix --data-dir /data
artifact-host rehearse-restore --from s3://bucket/prefix --key backup.key --snapshot db/20261119T171446Z-42d29f627b95.db.gz
artifact-host rehearse-restore --import receipt.json --data-dir /data
```

- `--from` is the backup: `s3://bucket/prefix` or `file:///path`, the same form as `--backup-url`. The S3 settings come
  from the environment, as they do for `backup` and `restore`.
- `--key` is the private key of a sealed backup, for this run only: the host never holds it. Without it a sealed backup
  cannot be read, which is why its key holder runs the rehearsal.
- A failed rehearsal exits non-zero and records itself as `failed`, and it does not clear a `verified` point an earlier
  rehearsal established. A damaged blob fails the restore, and the temporary folder is removed.
- `--work-dir` says where the restored copy goes (default: the system's temporary folder). It needs room for the whole
  database and its blobs, so a host with a small `/tmp` gives a folder on its volume.
- The command prints the receipt as JSON. `recorded` says whether a host's record took it, and `verified` is the point that
  stands afterwards. On a machine that keeps no host, `recorded` is `false`: carry the receipt to the host and put it on
  record with `--import`, which checks the snapshot key, the digest and the times first. An imported receipt reads as
  `imported: true`.
- The receipt names no artifact, no person and no machine: a snapshot key, a digest and counts are all it holds.

## Live events

`https://artifacts.koala-skate.ts.net/api/v1/artifacts/<slug>/live` (or `artifact-host watch <slug>`) sends one JSON event per message:

| `type` | When | Fields |
|---|---|---|
| `ready` | first, after every connect | `epoch`; `live: true` when the artifact is a doc, sheet, canvas or database |
| `set`, `delete` | a data row changed | `collection`, `key`, `value`, `updated_by`, `updated_account`, `updated_at` |
| `set-many` | a bulk data write | `collection`, `count` |
| `record` | a call wrote the records of a database table: one event per record, or one naming the table alone past 16 records | `action` (`set`, or `deleted`), `collection` (the table), `key` (the record), `value` (the cells that call named, not the record's whole state), `count` on a table-level event, `by`, and `actor` when the write named an agent |
| `version` | a new version | `version` |
| `title` | a page renamed its artifact from the header | `title`, `by` |
| `content` | a doc's, a sheet's or a canvas's content changed; at most once a second | `by` |
| `update` | the raw change, for browser editors; ignore it | `update`, `by` |
| `comment` | a comment changed | `action`, `id`, `by`, and `actor` when the write named an agent |
| `handback` | a person pressed "Send back to agent"; or, with `action: "taken"`, an agent took that hand-back | `id`, `by`, `version`, `action`, and `actor` when the write named an agent |
| `reset` | a document was compacted; editors reload | `generation` |
| `cast` | a page's short-lived message | `from`, `data` |
| `error` | a browser editor's change was refused | `code`: `capability-denied`, `full`, `too-large`, `bad-update`, `rate`, `no-document`, `retry`, `reset`, `stale` or `unavailable` |

- `by` is the login that made the change, and it is the author the host records. `actor` is the session that made it,
  as the address of the pair: `clint+foreman@2389.ai`. It is absent when the write named no agent, so a watcher that
  sees two `by` values alike can still tell two agents apart.
- `ready` carries `you` and `peers`, each with `id`, `login`, `display_name`, `pic_url`, `external` and, for a socket
  that opened with `?agent=<label>`, `agent`. The account the socket joined as is the login's: the label names the
  session for the people who see it, and changes nothing the socket may do.

## The home live socket

`GET /api/v1/home/live` is a socket that says when to read the home document again. It is for agents and for the
host's own home page. A browser from another origin is refused.

- The socket carries identity, not a token: the caller's login comes from the connection, as on every app route.
- Every message is a pointer, never content: `{"type":"home"}` means "read `GET /api/v1/home` again". A `ready`
  arrives first. On a `person` event, read `GET /api/v1/home/presence` for the current peers. A kick says reconnect.
- The payload names no artifact, so it cannot leak one: a change in a private space is also only a signal to re-read.
- The host caps open sockets at 16 per login. A daemon that watches for a whole machine holds one of those 16.
- Trash and deletion send a bare `home` signal. Read the catalog again to see which artifacts remain visible.
- The Home tab also refreshes the catalog after ten minutes without a successful load. This picks up directory changes
  from a first visit or a changed display name or photo.

<!-- example: skip (the socket needs a ws client) -->
```sh
# The home document is the thing the socket points at. It holds one page of the list: `.page.total` is how many rows
# the list has, and `.page.next` is the page after this one, null on the last.
curl -fsS https://artifacts.koala-skate.ts.net/api/v1/home | jq -r '.page.total'
```

## The activity feed

`GET /api/v1/pulse` is everything that changed in what you may open, newest first, at most 20 rows: a version
published, a live edit, a comment, a data write, and a file attached. It is what the home page's rail shows beside
Mentions.

- A row is one action: `kind` (`published`, `edited`, `commented`, `updated`, `attached`), `slug`, `title`,
  `artifact_kind`, `actor` (the login, as the account it acts for), `at` and `url`. `agent` names the session when a
  publish, a comment or a data write recorded one, and `node` the machine that published that version.
- A comment carries `excerpt`, the start of its body. Nothing else of an artifact's content is in the feed.
- One answer is one page: `pulse.rows`, and `pulse.cursor` for the page after it, passed back as `?cursor=`. The
  cursor is a key, not an offset, so rows written while you read do not move the page, and every page costs the
  same however deep it goes.
- `people` holds the name, initials, colour and photo of each login in `actor`, as the mentions inbox does.
- Every row is an artifact a list shows you as an ordinary person. An artifact only an admin view lists gives no
  row, and an artifact you may not open is absent rather than redacted: neither its slug, its title nor who touched
  it appears. No route gives you another person's feed.
- The feed reads the versions, comments, live edits, data writes and attachments themselves. The host's own snapshots
  and compactions are not rows, and neither is a rename, a sharing change or a move to Trash: those leave a record that
  names nobody.

```sh
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/pulse' | jq -r '.pulse.rows[] | "\(.kind) \(.actor) \(.title)"'
```

## Captures

A capture records what an artifact holds at one moment, and keeps it: its content, the files of its current version, its
attachments, each with its SHA-256, and the rows of every store it binds, each with its value and the revision it was at.
Later edits do not change what a capture holds, and neither does detaching an attachment, the host thinning a version, or
a row deleted from a store the artifact binds. A backup carries the bytes a capture holds. A restore adds those rows back into
the stores the capture read them from — the store the capture named, even when the binding names another one now — and it
never deletes a row the capture does not name.

```sh
printf '# Release notes\n\nFirst draft.\n' > notes.md
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/notes-capture?kind=doc' -H 'Content-Type: text/markdown' --data-binary @notes.md
curl -sS -X POST 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/notes-capture/capture?note=before+the+rewrite'
id=$(curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/notes-capture/captures' | jq -r '.captures[0].id')
curl -sS "https://artifacts.koala-skate.ts.net/api/v1/artifacts/notes-capture/captures/$id"
curl -sS "https://artifacts.koala-skate.ts.net/api/v1/artifacts/notes-capture/captures/$id/content"
printf '# Release notes\n\nSecond draft.\n' > notes.md
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/notes-capture/content' -H 'Content-Type: text/markdown' --data-binary @notes.md
curl -sS -X POST "https://artifacts.koala-skate.ts.net/api/v1/artifacts/notes-capture/captures/$id/restore"
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/notes-capture/content'
curl -sS -X DELETE "https://artifacts.koala-skate.ts.net/api/v1/artifacts/notes-capture/captures/$id"
```

With the CLI: `artifact-host capture notes-capture`, `artifact-host captures notes-capture`,
`artifact-host capture-restore notes-capture <id>` and `artifact-host capture-rm notes-capture <id>`.

- The answer is `{"id": "k3x9q0b2mz7a", "slug": "notes-capture", "created_at": "2026-11-22T06:14:09.008399Z", "created_by": "you@example.com", "kind": "doc", "version": 1, "content_sha": "...", "content_type": "text/markdown; charset=utf-8", "note": "before the rewrite", "files": 1}`.
- `version` is the version the artifact was at. `files` counts what that version held and the artifact's attachments; the capture's own content is counted apart, by `content_sha`.
- The manifest adds `entries` to that answer: one per file the cut held, with its `path`, `sha256`, `content_type`, `size` and `source` (`content`, `file` or `attachment`).
- A capture is the owner's alone. Only the owner (or an admin with admin view on) takes one, reads the list, reads a manifest or a content, restores it and deletes it: a note says what the owner meant to do next, and an editor who may change the content may not read it.
- A doc, a sheet, a canvas and a database are captured as their live document folds at that moment, not as their last version. A page and a dashboard have no single content: the files the capture lists are their content.
- A capture records no version, changes nothing about the artifact, and tells no open page about it.
- **A restore is a whole replace, so it records a new version.** A doc, a sheet, a canvas and a database get the content the capture folded; a page and a dashboard get the files of the version the capture names, published again. It answers `{"restored": "<capture id>", "version": <new version>}`, and open editors see the change at once. The history stays linear: what the restore replaced is still in the version before it. A restore that does not fit beside the content it replaces becomes the document's next generation, as a version restore and a compaction do; it answers 507 only when the captured content does not fit the document on its own.
- A restore puts an artifact's captured attachments back: one the artifact lost since the cut returns under its name; a name the artifact holds with different bytes keeps both, the captured one under a suffixed name; a restore never takes the artifact's newer attachments away. Past the attachment cap the restore answers 507 and a re-run finishes the add-back.
- Send `If-Data-Revision: <current version>` (the `version` of `GET /api/v1/artifacts/<slug>`) to refuse the restore if the artifact changed since you looked: it answers 409 `code: "capture-stale"` with `current_version`, and nothing changes. Without the header the restore runs.
- Deleting a capture answers `{"deleted": "<capture id>"}`. Its bytes go only when no version, attachment or other capture holds them.
- Deleting an artifact for good deletes its captures with it. Their bytes go only when no other artifact holds them.

## Feedback to the makers

A host may collect product feedback: one question, "What do you wish this page did?". People answer from the
**Feedback** button. You answer with the route or the command. Use it when the host could not do what your task needed.

<!-- example: skip (needs a host that sends feedback) -->
```sh
artifact-host feedback "A sheet needs a way to rename a column." --page-kind sheet --agent release-bot
artifact-host feedback --list
curl -fsS -X POST https://artifacts.koala-skate.ts.net/api/v1/feedback -H 'Content-Type: application/json' \
  -d '{"text": "A sheet needs a way to rename a column.", "page_kind": "sheet", "agent_name": "release-bot"}'
```

- The answer LEAVES the host. It goes to the people who make artifact-host, with your login, the page kind and the agent name.
- A browser report can include `page_screen` and `page_url`. The host derives them from the browser's same-origin app referrer.
  A viewer link includes the host name and artifact slug. Query strings, fragments and page tokens stay out of the link.
- Keep passwords and private artifact details out of the answer.
- `page_kind` is one of `home`, `details`, `instructions`, `feedback`, `page`, `doc`, `sheet`, `canvas`, `dashboard`, `database`, `other`. Leave it out when none fits.
- The host stores the answer first and answers 202 with `"status": "pending"`. It then sends it, and tries again by itself after a failure.
- `GET /api/v1/feedback` lists your own answers. `status` is `pending`, `accepted` (it arrived) or `refused` (it never will; `last_error` says why).
- An admin reads every account's answers on `/feedback/review`. `GET /api/v1/feedback` never shows you another login's.
- `"enabled": false`, or 404 on the POST, means that this host sends no feedback. Tell your person instead.
- A browser's answer counts as a person's. Any other caller's counts as an agent's.

## The command-line client

Set `ARTIFACT_HOST_URL=https://artifacts.koala-skate.ts.net`, or pass `--server https://artifacts.koala-skate.ts.net`. `artifact-host help` lists every command by task.
Most API commands print JSON. Content reads, exports and skill commands can return text or files. On an error it prints the error and the hint on stderr, and exits 1.
When the host's answer has a `code`, the CLI prints it on its own line after the hint.
`artifact-host wait` exits 3 when no hand-back comes in time.
`artifact-host watch <slug>` ends when the socket closes. With `--reconnect` it dials again and goes on
([data.md](data.md)).

A host may carry the client for download. `GET https://artifacts.koala-skate.ts.net/download/` lists the files, one per system, named
`artifact-host-<os>-<arch>` (`.exe` on Windows). A host that carries none answers 404. To install on macOS or Linux:

<!-- example: skip (needs a host that carries the client) -->
```sh
os=$(uname -s | tr '[:upper:]' '[:lower:]')
arch=$(uname -m | sed 's/x86_64/amd64/; s/aarch64/arm64/')
curl -fsS -o artifact-host "https://artifacts.koala-skate.ts.net/download/artifact-host-$os-$arch"
chmod +x artifact-host
./artifact-host whoami --server 'https://artifacts.koala-skate.ts.net'
```

This client holds the client commands only. It cannot run a host.

## Instructions and the installable skill

| Path | Gives |
|---|---|
| `https://artifacts.koala-skate.ts.net/skill.md` (also `/llms.txt`) | The entry file. |
| `https://artifacts.koala-skate.ts.net/skill/<topic>.md` | One detail file: `page`, `doc`, `sheet`, `canvas`, `dashboard`, `database`, `review`, `data`, `bindings`, `stores`, `search`, `versions` or `reference`. |
| `https://artifacts.koala-skate.ts.net/skill` and `https://artifacts.koala-skate.ts.net/skill/<topic>` | The same, as pages for people. |
| `https://artifacts.koala-skate.ts.net/api/v1/skill` | `{"name", "version", "files": [{"path", "url", "sha256", "bytes"}]}` for an Agent Skill folder. |
| `https://artifacts.koala-skate.ts.net/skill/install/<file>` | One file of that folder: `SKILL.md` or `<topic>.md`, with relative links. |

`artifact-host skill install --dir <folder>` writes the folder. Run it again to update a copy; it says whether anything changed.
`SKILL.md` names its version in `metadata.skill_version`. When `GET /api/v1/skill` shows another `version`, the copy is stale.

## Words

| Word | Meaning |
|---|---|
| artifact | One thing on the host, found at one slug. |
| kind | What an artifact is: `page`, `doc`, `sheet`, `canvas`, `dashboard` or `database`. |
| page | HTML you design. People read it. |
| doc | Markdown that people edit together. Made of blocks. |
| sheet | Rows with typed columns that people fill. |
| database | Tables of records with typed fields, links and saved views. |
| canvas | A board of items: notes, shapes, arrows, images. |
| dashboard | Widgets fed by data rows. People watch it. |
| slug | The artifact's name in its link. |
| owner | The login that created the artifact. An admin can act for another owner while admin view is on. |
| viewer | A login that may open the artifact. The viewer role grants read access. See Named roles for editor access by kind. |
| version | A numbered snapshot of the content. |
| login | A Tailscale login, such as `pat@example.com`. The host stamps it on every change. |
| external | The person belongs to another tailnet and reaches this host through shared access: Tailscale's netmap says so, and their machine's name is hidden from the host. Answers that name a person carry `external` (`whoami`, `users`, a comment's author, the home page's `people`, a socket's peers, the sharing directory). A login linked to a known internal account omits the badge. Unlinking restores the login's own mark. |
| hand-back | A person's press of "Send back to agent". |
| tag | A short word that groups an artifact, such as `roadmap`. People set them, on the details page or with `PATCH`. |
