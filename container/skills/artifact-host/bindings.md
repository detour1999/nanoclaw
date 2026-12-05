# Read through a binding

A binding lets one artifact read one named collection from an independent store.
The caller needs access to the artifact and an explicit read or write grant on the store, or store ownership.
An artifact can have up to 64 bindings. Each name starts with a lowercase letter or digit.
Use up to 64 lowercase letters, digits, hyphens or underscores.

## Configure a binding

Open **Read-only bindings** on the artifact's details page. Choose a name, collection and store. Save the binding. Choose **Leave unbound** to clear a target explicitly.
The artifact owner can also manage bindings through the trusted API. An active admin view permits artifact management.
Each person still needs their own store grant to select or read a store.

| Request | Result |
| --- | --- |
| GET /api/v1/artifacts/{slug}/bindings | Lists the names, exact collections and binding revisions. Store IDs appear for targets the caller can read. |
| PUT /api/v1/artifacts/{slug}/bindings/{name} | Sets or retargets one binding. Send a JSON object with `collection` and optional `store_id`. Returns the saved binding. |
| DELETE /api/v1/artifacts/{slug}/bindings/{name} | Removes the binding and invalidates active watches. |
| GET /api/v1/artifacts/{slug}/bindings/{name}/{collection} | Returns `items` and an opaque `binding_revision` after checking the current viewer and store. |

Each successful PUT issues a new binding revision. A missing or inaccessible target returns 404 to readers.
A bound collection read has an 8 MiB response budget. An oversized collection returns 413; split the collection before retrying.
An empty or omitted store ID declares an unresolved requirement. Templates can declare names and collections this way.
A new artifact starts with no binding targets. Publishing a copy of a dashboard spec copies only its selectors.
Permanently deleting an artifact removes its bindings. The independent store survives.

## Read from a page or dashboard

Call `await artifactHost.bindings.list("roster", "shifts")` to read the rows from the selected store.
Call `artifactHost.bindings.watch("roster", "shifts", render)` to keep the view current. Call its returned function to unsubscribe.
The callback receives full rows after each successful read. It receives `null` when access needs checking, the connection closes or the target is unavailable.
Clear old values on `null`. An empty array means the authorized read returned no rows.
The sandbox API supports GET at `/p/_api/{slug}/{token}/bindings/{name}/{collection}`. All binding management uses the trusted API.

A dashboard widget names its binding and collection in the data selector:

```json
{"id":"headcount","title":"On shift","type":"number","data":{"binding":"roster","collection":"shifts","key":"monday","field":"staff"}}
```

A missing grant, target or binding displays “Data unavailable”. Data from a local collection with the same name stays separate.
The host signs page tokens for one artifact lifetime. After upgrading from a host with slug-only tokens, reload an open page to get its new token.
An open document replaced at the same slug can receive one socket message identifying the new epoch. Its old token cannot read rows or continue syncing.
Row updates send authorized readers a `bindings` event with the affected `binding_revision`.
A grant, target or lifecycle change sends a `bindings` event without that field. Clear cached rows and check access again. Store values, grants and target IDs stay out of that event.
