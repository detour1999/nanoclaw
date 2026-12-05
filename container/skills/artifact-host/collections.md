# Spaces and collections: who may open one

A collection groups artifacts that belong together. This file says who may open a collection, how that list
composes with each file's own audience, and the routes that change it.

## Spaces

Two spaces exist, and nobody files an artifact in one: its space follows from who may open it. An artifact with
visibility `private` is in its owner's private space; every other artifact is in the team space. To move one
across, its owner changes its visibility.

A collection belongs to one space and is flat: it holds artifacts, never another collection. Its name is 1 to 40
characters, and a space holds at most 200 of them. A collection never has a slug: its id is `c_` followed by 16 hex
digits, and no artifact route takes it.

## Who may open a collection

A collection has one optional list: the people who may open it. There is no visibility mode on a collection and no
role vocabulary, unlike an artifact.

- **No list is the default, and it means the space.** A collection that names nobody is open to everyone in its
  space. That is what a new collection is, so nothing changed for the collections that already existed when the
  list arrived, and nothing migrates. The host never writes a list of members: the default is the absence of rows.
- **A list replaces the space.** A collection that names people is theirs and its maker's. A private collection is
  its owner's too. Anyone else reads 404, the same answer a missing collection gives, so the collection's name and
  its existence stay hidden.
- **Its maker always opens it.** Its maker, and a private collection's owner, cannot appear on the list: naming
  one answers 400 with `error: invalid viewer`.
- **Only a reader who may change it sees the list.** `can_edit` on its home row says whether you may change it.
  On a team collection that is everyone who may open it; on a private collection it is its owner alone, even when
  it names people.

## The no-widening rule: a collection never grants a file

A collection's list governs that collection's page, and nothing else. It is never a grant on an artifact filed in
it.

- What you may open among a collection's files is decided by each artifact's own visibility and named roles,
  exactly as it was before the collection existed.
- Filing an artifact in a collection, or taking it out, changes nobody's access to it. It is a no-op for access.
- A file you may not open never shows on a collection's page to you, even when you may open the collection.

The two lists compose, and neither widens the other:

| The collection names | The file is | Who opens the collection page | Who opens the file |
|---|---|---|---|
| nobody | visible to `everyone` | everyone in the team | everyone |
| Pat | `restricted` to Dana | Pat and its maker; Dana reads 404 | Dana; Pat reads 404 unless the file names her |
| Pat | visible to `everyone` | Pat and its maker | everyone |

A publish that files an artifact (`collection=<id>`) or a move (`PUT /api/v1/artifacts/<slug>/placement`) is the
only link between them, and it carries no access.

## Read who may open a collection

`GET /api/v1/home` answers every collection you may open, as `collections`. Each row has `id`, `space`, `name`,
`created_by` and `can_edit`, and, only when you may change it, `viewers` (absent or empty: the space itself) and
`revision`. `GET /api/v1/home?first_collection=<id>` pages through that collection's visible files first, and
`page.collection_count` counts them.

For people, the collection's page is `GET /c/<id>`. Its head carries **Share** for whoever may change it, and the
dialog is headed "Who can open this collection": one checkbox a person, a line saying that everyone in its space
can open it while nobody is ticked, and a line saying its maker always can. Agents use the routes below; a
collection has no page API.

## Grant a viewer, then take one off

`PUT /api/v1/collections/<id>/viewers` replaces the whole list in one write, under the collection's revision as a
lease. This makes a collection and names one person:

```sh
curl -sS -X POST 'https://artifacts.koala-skate.ts.net/api/v1/collections' -H 'Content-Type: application/json' \
  -d '{"space":"team","name":"Trip planning"}' > collection.json
ID=$(jq -r .id collection.json) && REV=$(jq -r .revision collection.json)
printf 'id=%s revision=%s\n' "$ID" "$REV"
curl -sS -X PUT "https://artifacts.koala-skate.ts.net/api/v1/collections/$ID/viewers" -H 'Content-Type: application/json' \
  -H "If-Data-Revision: $REV" -d '{"logins":["pat@example.com"]}' | jq '{name, can_edit, viewers, revision}'
```

To take everyone off again, read the revision the collection is at and send an empty list. That is the space again,
and it is also the only way to revoke: there is no delete route for the list, so you send the list you want and a
login you leave out is removed.

```sh
ID=$(jq -r .id collection.json)
REV=$(curl -sS 'https://artifacts.koala-skate.ts.net/api/v1/home' | jq -r --arg id "$ID" '.collections[] | select(.id == $id) | .revision')
curl -sS -X PUT "https://artifacts.koala-skate.ts.net/api/v1/collections/$ID/viewers" -H 'Content-Type: application/json' \
  -H "If-Data-Revision: $REV" -d '{"logins":[]}' | jq '{name, viewers: (.viewers // []), revision}'
```

## The revision is the lease

Every rename and every viewer list moves the collection's `revision`, and a list that arrives at an older one is
refused. So a Share panel that read the list before a rename cannot clobber the rename, and two agents cannot both
write a list from what they read minutes ago.

This one is refused, because the collection has moved twice since revision 1:

<!-- example: fails -->
```sh
ID=$(jq -r .id collection.json)
curl -sS -X PUT "https://artifacts.koala-skate.ts.net/api/v1/collections/$ID/viewers" -H 'Content-Type: application/json' \
  -H 'If-Data-Revision: 1' -d '{"logins":["pat@example.com"]}'
```

Read `revision` again from `GET /api/v1/home` and send your list to that one. The host reads the lease before it
looks the collection up, so a call with no `If-Data-Revision` answers 428 even for a collection you cannot open.

| Status | The answer names | It means | Do this |
|---|---|---|---|
| 200 | | The write landed. | Read `viewers` and the new `revision` in the answer, and keep the `revision`. |
| 400 | `error: invalid login` | A login is not a login. | Send each person as `someone@example.com`. |
| 400 | `error: invalid viewer` | The list names the collection's maker or a private collection's owner, who always open it. | Take them off. |
| 403 | `error: only its owner can change this collection` | The collection is private and not yours. | Ask its owner. |
| 404 | `code: not-found` | No such collection, or one you may not open: the host answers both the same. | Read your collections from `GET /api/v1/home`. |
| 409 | `code: collection-changed` | A rename or another list landed first. | Read `revision` again, then send the list again. |
| 428 | `code: collection-revision-required` | `If-Data-Revision` is missing or not a number. | Send the `revision` you read on the collection's row. |

## Rename, delete and file

- `PATCH /api/v1/collections/<id>` renames it: `{"name"}`. The revision moves, so read it again before you change
  the list.
- `DELETE /api/v1/collections/<id>` deletes the collection and its viewer rows in one transaction, so no grant
  outlives it. Its artifacts stay in the space, in no collection, and the answer names the ones you may view so
  that its page can undo.
- `PUT /api/v1/artifacts/<slug>/placement` files an artifact in a collection of its own space
  (`{"collection":"<id>"}`), or takes it out (`{"collection":null}`). It changes nobody's access.
- `POST /api/v1/collections` makes one: `{"space":"team" or "private","name"}`, with an optional `"slugs"` list of
  files to put in it and an optional `"viewers"` list of the people who may open it (the same list the Share
  control manages; without it the collection starts as its space's).

## What a collection cannot do

- It cannot grant a file, and a file cannot widen a collection.
- It cannot be nested, shared publicly, or give a person a role.
- An admin's view counts for nothing here, because a collection is not an artifact: a team collection is changed
  by anyone who may open it, and a private one by its owner alone.
