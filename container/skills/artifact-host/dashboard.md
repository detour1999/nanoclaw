# Dashboards: live numbers you keep fresh

A widget can read a shared store through `data.binding` and its exact `data.collection`. See [bindings.md](bindings.md).

Use a dashboard for numbers that change: a service's health, a job's progress, a weekly report.
It is a page of live widgets: numbers, line, area, bar and pie charts, tables, progress bars, status lists, text and images.
You write one JSON spec once. Then you only post data rows, and every open dashboard updates by itself.
People read its widgets and comment on them. They can reorder widgets in their own current view.
The entry file is [SKILL.md](SKILL.md).

## Contents

- The smallest example
- Feed it data
- Write to a private dashboard
- The spec
- Bind a widget to rows
- Comments on widgets
- Widget types
- Read and replace the spec
- Limits
- Errors and what to do

## The smallest example

Create a dashboard with a number, a line chart and a table. Post one value, then a time series in bulk.

```sh
cat > dash.json <<'JSON'
{"title": "Build health", "note": "Fed by the build agent.",
 "widgets": [
  {"id": "builds", "type": "number", "title": "Builds today", "width": 4,
   "data": {"collection": "metrics", "key": "builds"}},
  {"id": "duration", "type": "line", "title": "Build time", "width": 8, "unit": "s",
   "data": {"collection": "durations", "x": "key", "y": "seconds"}},
  {"id": "recent", "type": "table", "title": "Recent builds",
   "data": {"collection": "durations", "limit": 20}}]}
JSON
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/build-health?kind=dashboard' \
  -H 'Content-Type: application/json' --data-binary @dash.json
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/build-health/data/metrics/builds' \
  -H 'Content-Type: application/json' -d '{"value": 42, "previous": 38}'
cat > rows.json <<'JSON'
{"rows": [{"key": "2026-11-18T10:00:00Z", "value": {"seconds": 312}},
          {"key": "2026-11-18T11:00:00Z", "value": {"seconds": 287}}]}
JSON
curl -sS -X POST 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/build-health/data/durations' \
  -H 'Content-Type: application/json' --data-binary @rows.json
```

Give the person `url` from the first answer. It opens the dashboard, and data arrives live: the page needs no reload.

With the CLI:

```sh
artifact-host publish dash.json --kind dashboard --slug build-health
artifact-host put build-health metrics builds '{"value": 43, "previous": 42}'
artifact-host put build-health durations --rows rows.json
```

`artifact-host watch build-health` prints one line per change.

## Feed it data

A dashboard reads the artifact's data store: collections of keys, each key with a JSON value ([data.md](data.md)).

- `PUT .../data/<collection>/<key>` writes one row. The body is the JSON value.
- `POST .../data/<collection>` with `{"rows": [{"key": ..., "value": ...}]}` writes up to 1,000 rows in one request, all or none.
- `artifact-host put <slug> <collection> --rows <file|->` takes `{"rows": [...]}`, a list of `{"key", "value"}`,
  or an object of key to value. An empty batch (`{"rows":[]}`) writes zero rows.
  To set the key `rows` to an empty list, use `[{"key":"rows","value":[]}]`.
  The CLI sends up to 1,000 rows per request.
  If a later request fails, earlier requests stay committed. The error identifies the failed range of input rows.
- Data is shared by everyone who can view the dashboard. Never put a secret in it.
- Every open dashboard hears `{"type": "set-many", "collection", "count"}` after a bulk write, and `set` and `delete` for single rows.

## Write to a private dashboard

For a feed that must stay private while it runs, use the owner-only routes below.
The base path is `/api/v1/private-dashboards/<slug>`.

- To create, send the dashboard spec with `PUT` to the base path and include `If-None-Match: *`.
- For an existing dashboard, read its details at `GET /api/v1/artifacts/<slug>`.
- Verify the owner, the `dashboard` kind and `private` visibility in the create response or current details.
- Keep the returned `sharing_revision` for the whole run. Send it as `If-Sharing-Revision` on every subsequent write.
- Use `PUT .../content` for a spec, `PUT .../data/<collection>/<key>` for a row, or `POST .../data/<collection>` for a batch.

The host checks ownership, visibility and artifact identity for each write.
A missing condition returns 428. A mismatched destination returns 412, or 404 if hidden.
An access change during a write can return 503 with `access_changed`.
On refusal, stop the feed and inspect the destination before starting another run.
An older host rejects these routes.

## The spec

```json
{"title": "...", "note": "...", "widgets": [{"id": "...", "type": "...", "title": "...", "note": "...", "width": 4, "data": {...}, ...}]}
```

- `title` and `note` show above the widgets. The artifact's title stays in the top bar.
  A new dashboard published without a title takes the spec's `title`. Later, the two change apart.
- `widgets` is the ordered list. Give each widget a unique `id` of 1 to 64 lowercase letters, digits, `-` or `_`. Start with a letter or digit.
  Set its `type`. You can also give it a `title` and a `width` of 1 to 12 grid columns.
  Without a width, a number or progress takes 3; a status, pie or image 4; a chart or text 6; a table 12. Narrow screens stack the widgets.
- Fields the host does not know are kept in the spec and ignored.

## Bind a widget to rows

`data` binds a widget to rows:

| Field | Meaning |
|---|---|
| `collection` | The collection to read. A number, a chart, a table, a progress and a status need it. |
| `key` | One row: a number, a progress or a text reads this row's value. |
| `field` | With `key` and an object value: the field to read. The default is `value`. |
| `x` | A series' x: a field of the value, or `key` (the default). |
| `y` | A field, or a list of up to 8 fields, for the y values. The default is the value itself. |
| `x_type` | `time`, `number` or `category`. By default, the type most x values have. Keys such as `2026-11-18T10:00:00Z` or `2026-11-18` are times. |
| `sort` | `x` or `-x`. |
| `limit` | Keep the newest n rows of a series. A table shows its n newest rows (at most 200). |
| `since` | Only times after this: a duration such as `30m`, `24h`, `7d` or `4w`, or a time. When every row is older, the widget says so and names the newest. |

## Widget types

| Type | Shows | Fields |
|---|---|---|
| `number` | one big value, with a change against the last one | `unit`, `prefix` (such as `$`), `down_is_good`. With `key`, the value is a number or `{"value", "previous"}`. With `y`, the last point of the series, a sparkline, and the change against the point before. |
| `line`, `area` | a series over x; several y fields are several lines | `unit` |
| `bar` | one bar per row (the newest that fit); several y fields side by side | `stack`: `true` stacks them |
| `pie` | the share of each row; `donut`: `true` makes a ring | one y field |
| `table` | the rows, with the key first, newest first (at most 200) | `columns`: the fields to show (default: the first 8 fields found) |
| `progress` | a value against a target; past the target the bar stays full and the number says how far, such as 250% | `data.key` (it needs one); `target`, or a `target` field in the value |
| `status` | each row's key with its state: `ok`, `warn` or `fail` (also up, down, degraded and similar) | The value is the state, or `{"status", "note"}`. |
| `text` | markdown (no raw HTML) | `text`, or `data.key` whose value is the text; `format`: `plain` |
| `image` | a picture | `src`: `@files/<name>` (an attachment) or an `http(s)` URL; `alt`. A URL image makes each viewer's browser fetch it. |

- `stack`, `donut` and `down_is_good` are `true` or `false`, never a string.
- Values that do not fit are shown, not hidden. A number that is text reads "The value is not a number".
  Rows with no usable x are counted in the widget's footer.
- A chart draws at most one point per pixel. A long series is thinned so that its peaks stay.

## Read and replace the spec

```sh
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/build-health/content' > dash.json
curl -sS -X PUT 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/build-health/content' \
  -H 'Content-Type: application/json' --data-binary @dash.json
```

With the CLI: `artifact-host content build-health > dash.json`, then `artifact-host content build-health --replace dash.json`.

- `GET .../content` returns the spec exactly as sent.
- `PUT .../content` with `Content-Type: application/json` replaces the spec and records a version. The same spec again changes nothing.
- Editors may replace the dashboard spec. An owner's publish with `?kind=dashboard` does the same, and also applies the settings.
- Open dashboards load the new spec at once.
- `https://artifacts.koala-skate.ts.net/p/<slug>/@<n>/` serves version n of the spec.
- A dashboard shows no "Send back to agent" button.

## Comments on widgets

Read the current spec for widget ids. Pin a thread to a widget, or omit `target` for the whole dashboard.

```sh
curl -sS -X POST 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/build-health/comments' \
  -H 'Content-Type: application/json' \
  -d '{"body":"Please check this metric","target":{"widget":"builds","x":0.5,"y":0.5}}'
curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/artifacts/build-health/comments?open=1'
```

- The host validates `target.widget` against the current spec. A missing widget answers 400.
- `target.x` and `target.y` are fractions from 0 to 1 inside the widget. Omitted coordinates default to 0.5.
- GET lists retain the widget target when the widget moves or disappears. A removed widget has no pin.
- Replies take only `body` and `parent`. Dashboard comments accept no doc blocks, canvas items or suggestions.
- A widget comment keeps `quote` as saved text about the widget, and takes no `occurrence` or `record`: an `occurrence`
  counts from the start of a doc's block, and a `record` names one row of a database, neither of which a dashboard has.
  A sent `occurrence`, of 0 too, or a sent `record`, answers 400 and nothing is stored.
- Editing, resolving, reopening, deleting, tags, seen state and Mentions use [review.md](review.md).
  The page API deletes only your own messages. Owners moderate through the app API.

## Limits

- A spec holds at most 256 KiB and 60 widgets. A text holds 20,000 characters; a title 200.
- One bulk write holds at most 1,000 rows and 4 MiB. One value holds at most 256 KiB.
- An artifact holds at most 10,000 data rows in all.
- A table defaults to 100 rows and accepts a limit up to 200. It shows the most recently updated first.
  Set `sort` to `x` or `-x` to show them by key instead. Set `columns` to name up to 20 fields.

## Errors and what to do

| Status | When | Do this |
|---|---|---|
| 400 | The spec does not fit. The error names the widget by its place in the list and the field, such as `widget 2: "width" must be a number, not a string`. Nothing changes. | Fix that widget. |
| 400 | A bulk write has no rows, a bad key, or a row without a value. The error names the row. | Fix that row. |
| 409 | The row, block and item content calls of other kinds, on a dashboard. | Use `/data` and `/content`. |
| 413 | The spec holds more than 256 KiB or 60 widgets, or a bulk write more than 1,000 rows or 4 MiB. | Keep data in `/data`, not in the spec. Send rows in requests of 1,000. |
| 415 | The spec was not sent as `application/json`. | Send that type. |
| 507 | New keys would exceed 10,000 rows across the artifact. | Update existing keys, or free space before adding keys ([data.md](data.md)). |
