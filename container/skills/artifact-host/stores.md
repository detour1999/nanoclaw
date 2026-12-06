# Independent JSON stores

Use an independent store when multiple artifacts need the same rows or the data must outlive a page.
A store starts private. Its ID stays the same across restarts, Trash and restore.
The owner grants each account read or write access. A writer can read and change rows.
Only the owner manages grants and the store lifecycle. A host admin needs their own store grant to read rows.
The API resolves account aliases.

## Create a store and read its rows

```sh
id=$(artifact-host stores create 'Staff roster' | jq -er .id)
base="https://artifacts.koala-skate.ts.net/api/v1/stores/$id"
curl --fail-with-body -sS -X PUT "$base/data/shifts/monday" -H 'Content-Type: application/json' -d '{"staff":7}'
artifact-host stores rows "$id" shifts
```

Use `artifact-host stores` to list your active stores. Use `artifact-host stores show <id>` to inspect your role.
The corresponding requests are `GET /api/v1/stores` and `GET /api/v1/stores/<id>`.
Create a store with `POST /api/v1/stores` and a JSON object containing `title`.

In the table, `<store>` means `/api/v1/stores/<id>`. Other paths start at that URL.

| Request | Result |
| --- | --- |
| `GET /data` | Collections and counts. Add `?rows=1` for every row. |
| `GET /data/<collection>` | Row list. Supports the same filters and CSV export as artifact data. |
| `GET /data/<collection>/<key>` | One row and its revision. Use `?inspect=1` for a v74 condition or `?inspect=signed` for a signed condition and retry window. |
| `PUT, DELETE /data/<collection>/<key>` | Set or delete a row. A writer can supply the revision and retry headers described in [Data](data.md#existing-pages-and-timestamped-retry-keys). |
| `POST /data/<collection>` | Write an unconditional `rows` batch atomically. |
| `PUT, DELETE /data-commits/<collection>/<key>` | Commit a row with an optional revision check or retry receipt. |
| `POST /data-commits/<collection>` | Commit an atomic `operations` batch. |
| `GET /live` | WebSocket. Inspect rows after ready and after each reconnect. Access changes close the socket. |
| `GET /grants` | Owner's list of explicit grants. |
| `PUT /grants/<login>` | Give that login a role with `{"role":"read"}` or `{"role":"write"}`. |
| `DELETE /grants/<login>` | Revoke the grant. |
| `DELETE <store>` | Move the store to Trash. |
| `POST /restore` | Restore a trashed store and its grants. |
| `DELETE /trash` | Permanently purge a trashed store and its rows. |
| `GET /export` | Download a versioned portable snapshot. |

The row API accepts the same conditions and retry keys as [artifact data](data.md).
A person without a grant receives 404. A reader who tries to change a row receives 403.
Direct collection reads and bound reads have an 8 MiB budget for row values and metadata.
An oversized result returns 413 with code `data_read_too_large`.
Read a direct collection with `?limit=20`, then send `?limit=20&after=<last-key>` for the next page.
For a bound widget, select a smaller collection. A failed read clears its value.

A store holds up to 10,000 rows across its collections. Each value holds at most 256 KiB of JSON.
To create or import a store, the account must own fewer than 128 stores, including Trash.
An account alias merge keeps every store, even when the combined count exceeds 128.
Each store supports 256 explicit grants.

## Recover data

List your trashed stores with `GET /api/v1/stores?trashed=1`. Trash keeps the data until the owner purges it.
Purging a page deletes its default data at the end of that page's lifetime.
An independent store keeps its own rows when any bound page disappears.
A replacement page needs an explicit binding. See [bindings](bindings.md).

For a portable copy, download `GET /api/v1/stores/<id>/export`.
Send that JSON to `POST /api/v1/stores/import`. The host creates a private store owned by the importing account.
A version 1 snapshot carries a title and rows with collection, key and value.
The copy receives fresh revisions. Grant access and configure bindings explicitly.
The portable format accepts at most 16 MiB.

For a larger store, pause source writes while copying or read from a restored host backup.
Create an empty destination store. Use the source and destination store URLs as the bases for these requests.

1. Read `GET /data` on the source for the collection names and row counts.
2. For each collection, read `GET /data/<collection>?limit=10`. Keep the returned `items` in key order.
3. Copy each item's `key` and JSON `value` into `{"rows":[{"key":"monday","value":{"staff":7}}]}`.
   Send that batch to `POST /data/<collection>` on the destination.
   Preserve JSON types and numeric precision when copying values.
4. Once the batch succeeds, request the next source page with `?limit=10&after=<last-key>`.
   URL-encode the last key. Stop when the source returns an empty `items` array.
5. Read the destination collections back and compare keys, values and row counts before connecting any artifacts.

The destination records the copying account, fresh timestamps and fresh revisions.
Grant access and reconnect artifact bindings after checking the copy.

The host's SQLite backup also captures owners, grants, bindings and store identities.
After disaster recovery, inspect current rows before submitting pending work again.
