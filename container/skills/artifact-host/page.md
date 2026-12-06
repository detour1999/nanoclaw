# Pages: HTML you design yourself

Use a page when you choose the layout and people read or click it: a report, a chart, a small app, a poll.
If people should edit text together, use a doc instead ([doc.md](doc.md)).
The entry file is [SKILL.md](SKILL.md).

On a phone, open the page and use the browser’s **Add to Home Screen** action.
The host supplies the install manifest and icon. The shortcut opens the current version and checks access on each launch.

## Contents

- The smallest example
- Publish a folder
- Update
- Change one file and keep the others
- Change a few lines without sending the file
- Settings: title, visibility and more
- Make a copy
- Manage: list, show, change, delete
- Attach files
- The host's header
- Sound effects
- What a page can and cannot do
- Public release is the owner's own step
- Errors and limits

## The smallest example

Publish one HTML file, attach a file to it, update it, and make it private.

```sh
printf '<!doctype html><title>Trip report</title><h1>Trip report</h1><p><a href="@files/run.log">The log</a></p>\n' > index.html
printf 'all good\n' > run.log
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report' -H 'Content-Type: text/html' --data-binary @index.html
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report/attachments/run.log' \
  -H 'Content-Type: application/octet-stream' --data-binary @run.log
printf '<!doctype html><title>Trip report</title><h1>Trip report, day 2</h1><p><a href="@files/run.log">The log</a></p>\n' > index.html
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report' -H 'Content-Type: text/html' --data-binary @index.html
curl -sS -X PATCH 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report' -H 'Content-Type: application/json' -d '{"visibility": "private"}'
```

The answer to a publish is JSON. Give the person `url`. `page_url` is the details page.

```json
{"slug": "trip-report", "kind": "page", "version": 1, "created": true,
 "url": "https://artifacts.koala-skate.ts.net/p/trip-report/", "page_url": "https://artifacts.koala-skate.ts.net/a/trip-report",
 "duplicates": null, ...}
```

- Opening an HTML page in a browser takes you to `/a/<slug>/view`. Its sandboxed frame uses a token. Share the publish response’s `url`.
- To let the host pick the slug, `POST` to `https://artifacts.koala-skate.ts.net/api/v1/artifacts` instead of `PUT` to a slug. The answer names the slug.
- The answer also says whether the text you just published looks like a copy of something the host already holds, in
  `duplicates`: each one's `slug`, `title`, `url`, the closest passage pair's `score`, and the `rule` that matched
  (`pairs`, or `single` when either side is one passage). It is `null` when the host finds none, when the host has no
  search by meaning, or when that endpoint does not answer within 2 seconds: a publish never fails, and never waits
  longer, for this. It is a prompt, not a refusal. Tell your person, and do not publish again to make it go away.

With the CLI: `artifact-host publish index.html --slug trip-report`, then `artifact-host attach trip-report run.log`.

## Publish a folder

Send a folder as a tar.gz archive. `index.html` is the entry page.

```sh
mkdir -p site/img && printf '<!doctype html><title>Site</title><img src="img/dot.svg">\n' > site/index.html
printf '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="4"/></svg>\n' > site/img/dot.svg
tar -czf - -C ./site . | curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/my-site' \
  -H 'Content-Type: application/gzip' --data-binary @-
```

With the CLI: `artifact-host publish ./site --slug my-site`. The CLI leaves out dotfiles such as `.env` and `.git`.
The CLI also publishes any one file, such as `artifact-host publish run.log --slug run-log`.

- Always set `Content-Type`. curl's default form type is refused.
- Body types: `text/html` (becomes `index.html`), `application/gzip` (tar.gz), `application/x-tar`, `application/zip`,
  or any single file with `?path=name.ext`.
- Use relative links between files (`app.js`, `img/logo.png`). A link that starts with `/` does not reach the artifact's own files.
- If a folder has no `index.html`, its link shows a list of its files. If it holds one file, its link shows that file.
- A link to a file that the artifact does not hold shows a "Not found" page. The page names the file and links back to the artifact.
- Start every HTML file with `<!doctype html>` and give it a `<title>`. Without a `<title>`, the browser tab shows the artifact's title.
- Give `index.html` a `<meta name="description" content="…">`. A card on the home page shows it as the page's preview.
  Without one, the card shows the page's first paragraphs (`<p>`). It never shows loading text, a skip link, or text in an
  element that is `hidden`, `aria-hidden` or a status (`role="status"`, `aria-live`).
- A file path may not start with `@` or `~`.

## Update

`PUT` to the same slug again. The link stays the same, and the version number goes up.

- Old versions stay at `https://artifacts.koala-skate.ts.net/p/<slug>/@<version>/`.
- Only the owner (or an admin with admin view on) can update. A slug that belongs to another user answers 409.
- A page stays a page: publishing with another `kind` onto a page's slug answers 409.
- To create only, send `If-None-Match: *`. A slug that already holds an artifact then answers 412, and nothing changes.
- Name yourself with `?agent=<label>`, so that the version records the session that published it:

  ```sh
  curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report?agent=release-bot' -H 'Content-Type: text/html' --data-binary @index.html
  ```

  The version then carries `agent: "release-bot"` beside `created_by`, which stays your login, and the page's header
  reads **Agent** release-bot · via your login. The label is checked as a comment's is (see
  [review.md](review.md#name-yourself)), and it changes nothing you may do.

### Change one file and keep the others

A publish without `?path=` **replaces the whole file set**: publishing `index.html` alone deletes every other file.
To fix one line, read the file, send it back with `?path=`, and name the version you read:

```sh
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report/files'
curl -sS 'https://artifacts.koala-skate.ts.net/p/trip-report/index.html'
printf '<!doctype html><title>Trip report</title><h1>Trip report, day 3</h1>\n' > index.html
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report?path=index.html' \
  -H 'Content-Type: text/html' \
  -H "If-Data-Revision: $(curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report' | jq -r .version)" \
  --data-binary @index.html
```

- `GET /api/v1/artifacts/<slug>/files` names the files of the current version and where each one reads:
  `{"version": 2, "files": [{"path": "index.html", "content_type": "text/html; charset=utf-8", "size": 74, "sha256": "…", "url": "https://artifacts.koala-skate.ts.net/p/trip-report/index.html"}]}`.
  It never carries the bytes: `url` is the artifact's own page URL, which a caller reads at the clean path, with no token.
- `?path=<file>` changes that one file and keeps every other file of the version you named. The file must be there
  already: to add or remove one, publish the folder again.
- `If-Data-Revision: <version>` refuses a publish based on a version the artifact has left: 409, `code` `page-stale`,
  `current_version`, and nothing changed. Send it whenever two of you may be changing the page; without it the publish
  lands on the current version. On a slug that holds no artifact the header answers 412: a version of nothing is no base.
- A `?path=` publish sends one file, never an archive. A save changes a page the caller owns: an editor may read a page's
  files but not change them, and the admin view adds nothing here.
- The host has no editor for a page's source in the browser yet. Read the files as above, and send the one you changed
  back with `?path=`.

### Change a few lines without sending the file

`PATCH` the file's own route and send the lines you change, not the file. Read the version first, so the patch is based
on the file you saw:

```sh
base=$(curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report' | jq -r .version)
jq -n --argjson base "$base" '{base: $base, edits: [{find: "<h1>Trip report, day 3</h1>", replace: "<h1>Trip report, day 4</h1>"}]}' \
  | curl -sS -X PATCH 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report/files?path=index.html' \
      -H 'Content-Type: application/json' --data-binary @-
```

The body is `{"base": <version>, "edits": [{"find": "old text", "replace": "new text"}]}`. The answer is a
publish's answer: the new `version`, and the files the page now holds.

- `base` is the version whose file you read. Send it as `If-Data-Revision: <version>` instead if you prefer, as a
  `?path=` publish does; two that disagree answer 400, and nothing is written. A base the artifact has left answers 409
  `page-stale` with `current_version`. A patch that names no base is based on the version the artifact is at, and is
  refused if it moves before the write: a patch never lands on text it did not read.
- `edits` is an ordered list of at most 100 pairs. Each `find` must occur **exactly once** in the text the pairs before
  it left. A find it cannot apply is refused before anything is written, and the version does not move:
  - zero occurrences answers 409 `patch-no-match`;
  - two or more answers 409 `patch-ambiguous`, with `occurrences` saying how many.
- Both answers carry `line` and `near_match`: the few lines to look at, at most a few hundred bytes. For
  `patch-no-match` that is the nearest line holding a folded form of your find's first line; for `patch-ambiguous`,
  the first place it occurs. Text copied out of a rendered page misses on indentation and on curly quotes, and `near_match` shows
  the file's own characters, so your next call lands.
- Every other file of the base stays exactly as it was: the patch is the `?path=` save, and the other files keep their
  rows and their bytes.
- A patch changes a page's file. A doc, a sheet, a canvas, a dashboard and a database change through
  `/api/v1/artifacts/<slug>/content`. It takes the same authority as the `?path=` save: the owner, or an admin with the
  admin view on.

## Settings: title, visibility and more

Add these as query parameters to a `POST` or `PUT`:

| Parameter | Meaning |
|---|---|
| `title` | The title on the home page. Default: the page's `<title>`, then the slug. |
| `description` | One line that search reads, and that the details page shows. |
| `visibility` | `everyone` (the default), `restricted` or `private`. |
| `allow` | Comma-separated logins that may view. Naming them makes the artifact `restricted`, unless the same call names a `visibility`. |
| `path` | The single file this publish sends. A slug that holds no artifact is created with it as its only file; a page that holds that file changes it and keeps the others. |
| `kind` | `page` (the default), `doc`, `sheet`, `canvas`, `dashboard` or `database`. |
| `collection` | The id of a home page collection (`--collection` with the CLI). A new artifact is filed in it. See [reference.md](reference.md), "Spaces and collections". |
| `handback` | `button` lets a page submit a hand-back through its own controls. The default is `none`. See [review.md](review.md). |
| `chrome` | The host's header on a page: `full` (the default), `minimal` or `none`. See below. |

```sh
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report?title=Trip%20report&visibility=restricted&allow=pat@example.com' \
  -H 'Content-Type: text/html' --data-binary @index.html
```

## Make a copy

A copy is a new page of your own, private, holding this page's files as they are. Use it when a page is nearly what you
need: you change your copy and theirs stays as it is.

```sh
curl -sS -X POST 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report/fork?to=trip-report-copy'
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report-copy'
```

- `to` names the new page. It must be free: a slug that already holds an artifact answers 412, and that artifact keeps
  its version and its content. A copy never adds a version to an existing artifact.
- `mode` defaults to `copy`, which is a page's only copy mode. `mode=start-empty` answers 400: a page is its files, so a
  copy of one starts with them. A database copies its schema with no records instead ([database.md](database.md)).
- The copy keeps the title, the `chrome` setting and every file, path, type and size, and it is private to you. No
  attachment, comment, tag or data row is copied: each is its own object, with its own access rules.
- Only the owner of the page may copy it (or an admin with the admin view on). The details page offers the same copy as
  **Make a copy…**, with a free name already in the field.
- The answer is the new page, with `mode` and `forked_from` (the source's slug, title, kind and version). The copy's
  details page says where it came from, to a reader who may open the source.
- A copy shares its files with the source until one of them changes: editing the copy writes its own files, and a file
  both pages still name stays on the host.
- `GET 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report/fork-preview'` says what a fork of the page would create before you
  make one: `forkable`, `mode`, a free `to`, the `visibility` it starts at, `can_fork`, and the parts it `carries` and
  `leaves`. The details page's **Make a copy…** dialog shows the same answer.
- The source's details page counts its copies, and the number opens the gallery filtered to them:
  `GET https://artifacts.koala-skate.ts.net/api/v1/search?forked=<slug>` lists them, and `GET /api/v1/home?forked=<slug>` marks those rows with
  `forked_from` and names the source in `forked`. The count and both lists hold only the copies you may open: a copy you
  may not open is in neither, so no answer tells you it exists.

## Manage: list, show, change, delete
People manage access at `https://artifacts.koala-skate.ts.net/a/<slug>/share`.
Share links open an in-page modal and keep the artifact loaded underneath.
The form shows people controls for Selected people, applies changes on Save, and closes through Close.
Browsers read artifact HTML through a trusted viewer with sandboxed `/p/` content.
Raw agent reads, file links, downloads, and page tokens retain their existing contracts.
`GET /a/<slug>/share?fragment=1` returns the same authorized form markup for that modal.
Only the owner or an admin with the admin view on can open it.
The sharing directory is `GET /api/v1/artifacts/<slug>/share/people?q=<text>` on the app origin.
It returns `{"people": [{"login": "pat@example.com", "name": "Pat"}], "more": false}`.
It offers known people across the host, including to external owners.
Each response contains at most 50 people. Narrow `q` when `more` is true.
You can still share with a full login absent from the directory.
Saving sends the existing PATCH with `visibility` and `allowed` together.
The directory and sharing writes are unavailable through the sandboxed page API.

```sh
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts?mine=1'       # your artifacts
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report'  # settings, files and versions
curl -sS -X PATCH 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report' \
  -H 'Content-Type: application/json' \
  -d '{"title": "Trip report", "visibility": "restricted", "allowed": ["pat@example.com"]}'
curl -sS -X PATCH 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report' \
  -H 'Content-Type: application/json' -d '{"tags": ["travel", "Q4"]}'
```

- `PATCH` takes any of `title`, `description`, `visibility`, `allowed` (a list), `handback`, `chrome`, `comments` (`on` or `off`, pages only) and `tags` (a list). Only the owner (or an admin with admin view on) can send it.
- Note the names: the publish parameter is `allow`, and the `PATCH` field is `allowed`.
- Tags are short words that group artifacts. The list replaces the old one, so a tag you leave out is removed and stays off;
  `{"tags": []}` takes them all off. The host lowercases each one, so `Q4` is stored as `q4`. Every viewer reads them as `tags`.
  See [reference.md](reference.md), "Tags".
- To share with a few people, name them: `allow=pat@example.com`, or `{"allowed": ["pat@example.com"]}`. The artifact becomes `restricted`.
  A list sent together with `visibility` `everyone` or `private` is stored and has no effect. Read `visibility` in the answer to be sure.

A plain `DELETE` moves the artifact to Trash. The owner can restore it for 30 days.
`?forever=1` deletes it for good, at once. `forever=0` or `false` moves it to Trash too, and any other value is refused with 400.
```sh
curl -sS -X DELETE 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report'
curl -sS -X POST 'https://artifacts.koala-skate.ts.net/api/v1/trash/trip-report/restore'
```

## Attach files

Attach evidence to an artifact of any kind: logs, screenshots, test output, source data.

```sh
printf 'step 1 ok\n' > run.log
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report/attachments/run.log' \
  -H 'Content-Type: application/octet-stream' --data-binary @run.log
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report/attachments'            # list
curl -sS -X DELETE 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/trip-report/attachments/run.log'
```

With the CLI: `artifact-host attach <slug> <file>...` and `artifact-host detach <slug> <name>`.

- An attachment belongs to the artifact, not to one version. It survives every update.
- Only the owner (or an admin with admin view on) can attach and remove files. Everyone who can view the artifact can download them.
- Send `Content-Type: application/octet-stream`. The host then takes the type from the file name.
  `text/plain` is refused, like every type an HTML form can send.
- A name is one file name: letters, digits, `.`, `-` and `_`, starting with a letter or digit.
- A `PUT` to the same name replaces the file. An artifact holds at most 200 attachments.
- The answer has the file's `url`: `https://artifacts.koala-skate.ts.net/p/trip-report/@files/run.log`.
- Link to an attachment from the page with a relative URL: `<a href="@files/run.log">` or `<img src="@files/shot.png">`.
- The host's header shows the number of attachments. The details page lists them.

## The host's header

The host adds a slim header (about 40 px) above every HTML page. It shows the title, the kind, the owner,
the dates created and updated, photos of the other people who have the page open now, a Share button and a link to the details page.
Docs, sheets, canvases and dashboards show the same header above their tools.

- The header pushes the page down. It does not cover it.
- If the page locks its own scrolling, has its own bar fixed to the top, or has no `<!doctype html>`, the host shows a small chip in the top right corner instead.
- Choose with `chrome` when you publish (`?chrome=minimal`, or `--chrome minimal` with the CLI), or later with `PATCH` and `{"chrome": "none"}`.
  The owner can also change it on the details page.
  - `full` (the default): the header.
  - `minimal`: the chip in the corner. A click opens the same facts and the Share panel.
  - `none`: no header, for a page that needs the whole window.
- With `minimal` or `none`, a footer line at the end of the page names the owner and the dates.
- The header, the footer line and the people photos hide in the details page's preview. The header hides when the page is printed.
- To stop the people photos, add `<meta name="artifact-host-people" content="off">`.
- With the header or the chip comes a floating **Comment ▾** menu. Choose a spot or the whole page.
  The composer floats beside the click. Posting and Cancel keep spot mode active; Esc ends it.
  Pins show author initials. The **Comments** panel shows open and resolved conversations.
  People edit their own messages while the thread is open. Tags, replies and new threads notify eligible recipients in Mentions.
  Give the parts people will comment on an `id`, and keep the ids when you republish: a pin follows its `id`.
  Read and answer the comments as [review.md](review.md#comments-on-a-page) says.
  To turn the comments off, add `<meta name="artifact-host-comments" content="off">`.
  The owner can also turn them off on the details page, or with `PATCH` and `{"comments": "off"}`. Then `POST .../comments` answers 409.
- The comments share the page too, so the page's script can read them and can write one in its viewer's name.
- The page can restyle or remove the header, because the header shares the page. Never put anything there that viewers must trust.

To make a page look like the host's own, link the host's design tokens. It is optional.

```html
<link rel="stylesheet" href="/p/_lib/tokens.css">
<style>body { background: var(--paper); color: var(--ink); font: 16px/1.55 var(--sans); }</style>
```

The file defines colours for light and dark (`--paper`, `--card`, `--ink`, `--muted`, `--line`, `--accent`, `--warn`),
type sizes (`--text-xs` to `--text-xl`), spacing (`--space-1` to `--space-7`) and radii (`--radius-sm`, `--radius`, `--radius-lg`).

A card holds its title: an `<h2>` inside the card, never a `<legend>` on a bordered `<fieldset>`.
A legend sits on the fieldset's own border line in every browser, so the title looks stuck on the border.

## Sound effects

Pages can play six short CC0 clips from [Kenney](https://kenney.nl/assets/interface-sounds) and [Aeva](https://opengameart.org/content/boing).
Use `/p/_sounds/<name>.ogg` on the host. Pick `boing` for a cartoon spring, `bong` for attention, `confirm` for completion,
`glass` for a light tap, `glitch` for a snag, or `question` when you need an answer.

For a preview, use a native audio control.

```html
<audio controls preload="none" src="/p/_sounds/question.ogg"></audio>
```

For a live alert, let the viewer enable sound with a click. Play the clip during that click.
Reuse the same audio element for later updates and let the viewer mute it.
Keep the status visible in text if playback is blocked or muted.

An agent can trigger the alert by writing a data row while the page is open.
This page plays a sound for a write to `status/board`. Opening or reconnecting stays quiet.

```html
<label><input id="alerts" type="checkbox"> Sound on updates</label>
<p id="notice" role="status"></p>
<script src="/p/_host.js"></script>
<script>
  const alerts = document.querySelector("#alerts");
  const notice = document.querySelector("#notice");
  const clip = new Audio("/p/_sounds/boing.ogg");
  clip.volume = 0.4;
  function playAlert() {
    if (alerts.checked && clip.paused) clip.play().catch(error => {
      if (error.name === "AbortError") return;
      alerts.checked = false;
      notice.textContent = "The browser could not play the alert.";
    });
  }
  alerts.onchange = () => {
    if (alerts.checked) playAlert();
    else { clip.pause(); clip.currentTime = 0; }
  };
  artifactHost.subscribe(event => {
    if (event.type === "set" && event.collection === "status" && event.key === "board") {
      notice.textContent = event.value?.message || "The board has an update.";
      playAlert();
    }
  });
</script>
```

To trigger it, run `artifact-host put <slug> status board '{"message":"Ready for review"}'` with the example page’s slug.

## What a page can and cannot do

Every page runs in a browser sandbox.

- Scripts, styles, images, fonts, modules and `fetch()` of the artifact's own files all work.
- `localStorage`, `sessionStorage`, `IndexedDB` and cookies do not work. Keep state in the artifact's data store ([data.md](data.md)).
- `artifactHost.live()` rejects on a page: a page has no live document. `artifactHost.data` with `artifactHost.subscribe` is the live path, and `artifactHost.cast` carries a short-lived message between viewers. `live()` exists for doc, sheet, canvas and database pages.
- The host loads `/p/_host.js` on every page for its header, so `artifactHost` is there once the page has loaded.
- A page cannot read another artifact's files or data, and it cannot call the API at `https://artifacts.koala-skate.ts.net/api`.
- Another website cannot load an artifact's files into its own pages.
- Page tokens last 24 hours. The page helper reloads the current path, query and fragment to renew an expired token.
  A `/p/_api/` request whose token is expired, or is not this artifact's, answers 403 with
  `code: invalid-page-token`, and the page helper reloads to get a new one.
  If your page holds an unsent draft, register `artifactHost.beforeReload(reason => …)`.
  When `reason === "token-renewal"`, return `"unsaved"` to keep the tab open so the author can copy the draft.
  An ordinary `artifactHost.flush()` calls the same callback without a reason.

## Public release is the owner's own step

On a host that is enrolled with an Artifact Gateway, the owner of a page can release its `index.html` to the public internet
(`/api/v1/artifacts/<slug>/gateway-release`). That decision belongs to a person. An agent session gets 403 on those routes.
If someone asks you to make a page public, tell them the owner must review and approve it themselves.

A `GET` answers the newest release. When the public reads an older one, its `live` field names that release.
The owner withdraws by `live.id`.

An approval answers 200 when the release went through, or ended. It answers 202 when the approval is stored but not yet
sent through. A 202 is not a failure: the host keeps sending it until `pending.until`, so the file can still go public
with no further step. `pending.code` says why it waits: `lookup-disconnected` (the host's connection to the gateway is
down) or `gateway-unreachable`. Read the release to see where it stands, and withdraw it if it goes live and should not.

The owner's calls answer these codes. Each leaves nothing new released.

- `release-in-flight` (409): an earlier release of the page has not settled, or a withdrawal waits for a later release to settle. Wait, then try again.
- `release-state` (409): the release is not in the state the step needs, or the digest sent is not the capture's. Read the release again.
- `approval-expired` (409): the approval ran out after 15 minutes. Capture and approve again.
- `release-withdrawn` (409): the page's publication was withdrawn. Releasing it again is not built.
- `gateway-refused` (502): the gateway refused; `gateway_code` holds its code. `upload_refused` there means the upload target refused the file.
- `gateway-unreachable` (502): the gateway did not answer. Try again.

## Errors and limits

- A publish holds at most 64 MiB and 2,000 files, unless the operator changed the limits. More answers 413 with code
  `too-large`, and nothing is stored. Only the host's operator raises the cap.
- A slug has 2 to 64 characters: lowercase letters, digits and hyphens, starting and ending with a letter or digit. Another slug answers 400.
- A slug that belongs to another user answers 409. Pick another slug, or `POST` without one.
- A slug that holds another kind answers 409. Publish under another slug.
- A publish with `If-Data-Revision` that names a version the artifact has left answers 409 with `code` `page-stale` and
  `current_version`, and changes nothing. A publish without the header lands on the current version. On a slug that
  holds no artifact the header answers 412, and nothing is created.
- `?path=<file>` on a page that does not hold that file answers 404. Add a file, or remove one, with a folder publish.
- An artifact you may not view answers 404. So does a slug that does not exist.
- A form type, which curl sends for `-d` unless you set `Content-Type`, answers 415. A body of no known type answers 400.
- `text/plain` is a form type. Send a text file with `Content-Type: application/octet-stream` and `?path=name.txt`. The CLI does this for you.
- An upload that holds no files answers 400. The CLI refuses a folder that holds only dotfiles before it sends anything.
