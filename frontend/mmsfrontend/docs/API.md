# The MMS API

Other church apps (Gather and others) can read and add people through the API.

1. In MMS, go to **Settings → API keys → New key**. Tick only what the app needs. Copy the key: it's shown once.
2. Put the key in the other app's server settings (never in a web page or a public repository).
3. Send it with every request: `Authorization: Bearer mms_live_…`

The base address is `https://<your MMS address>/api/v1`. The full machine-readable reference is at `/api/v1/openapi.json` (OpenAPI 3.0); open it in Postman, Insomnia or the Swagger Editor.

## Permissions (scopes)

| Scope | Allows |
|---|---|
| `people:read` | Names, status, labels, departments and cell |
| `people:contact` | Also phone numbers, email, address, digital address, birthday |
| `people:write` | Add contacts and visitors; update contact details |
| `interactions:write` | Add notes, visit reports and follow-ups |
| `groups:read` | Departments and cells with their members |
| `events:read` | Services and events with headcounts |

## Endpoints

| | |
|---|---|
| `GET /me` | The key's name and scopes |
| `GET /people` | List people. Query: `status` (comma-separated), `q`, `department`, `label`, `updated_since` (ISO time), `external_source` + `external_id`, `limit` (max 500), `cursor` |
| `GET /people/{id}` | One person |
| `POST /people` | Add a contact or visitor. If the phone number or your `external_id` is already known, you get the existing person back with `"created": false` |
| `PATCH /people/{id}` | For contacts and visitors: update details or move status forward (contact → visitor → potential). For members: only fills empty contact fields. `add_labels` adds labels |
| `POST /people/{id}/interactions` | Add a `note`, `visit`, `call`, `follow_up`, `prayer` or `message`. `due_on` makes it a follow-up. Send `external_id` so a retry doesn't duplicate it |
| `GET /departments` | Departments, members and roles |
| `GET /cells` | Cells and members |
| `GET /events` | Services and events between `from` and `to` |

## Syncing

To keep another app's copy up to date, remember the time of your last sync and ask only for what changed:

```
GET /api/v1/people?updated_since=2026-12-01T00:00:00Z
```

Follow `next_cursor` until it's `null`. Archived people are included (with `"archived": true`) so you can remove them.

## Example: Gather

- When a family is met on a house visit: `POST /people` with `status: "contact"`, `external_source: "gather"`, `external_id: "<house>/<family>"`.
- After each visit: `POST /people/{id}/interactions` with `kind: "visit"` and the feedback as `summary`.
- To show who in an area are members: `GET /people?status=member,new` with `people:contact` if addresses are needed.

## Limits and errors

Each key has a per-minute limit (120 by default). Past it you get HTTP 429 with a `Retry-After` header. Errors are JSON: `{ "error": "What went wrong" }`. Every change made with a key is in the activity log under the key's name.
