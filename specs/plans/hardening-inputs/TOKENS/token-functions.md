# Functions and cases for tokens

## `server/src/storage/admin_tokens.repo.ts`

`ADMIN_TOKEN_LIFETIME_MS` is 90 days. `token_id` is always what `adminTokenId` gives.

| Function | Behaviour |
| --- | --- |
| `issue(now = Date.now())` | stores `created_at` from `now`; returns `token`, `token_id`, `expires_at` |
| `check(token, now = Date.now())` | `expired` unless `created_at` plus the lifetime lies after `now`; an unreadable `created_at` is `expired`; `revoked` comes first |
| `list(now = Date.now())` | one entry per row: `token_id`, `created_at`, `expires_at`, `state` (`active`, `expired`, `revoked`). Never throws: a row whose `created_at` cannot be read has `expires_at: null` and the state `expired`, or `revoked` if it is revoked |
| `rotate(now = Date.now())` | `revokeAll` and `issue` in one transaction; returns what `issue` returns plus `revoked`, the number of tokens it revoked |
| `revokeAll()` | returns the number of tokens it revoked |

## `server/src/storage/tokens.repo.ts`

`MAX_TOKEN_LIFETIME_MS` is 365 days; the comment with its reason moves here from `server/src/admin/tokens.ts`.

| Function | Behaviour |
| --- | --- |
| `tokenExpiryError(expiresAtMs, nowMs)` | nothing, or one of the messages of today, word for word: `expires_at must be an ISO 8601 timestamp`, `expires_at must be in the future`, `expires_at must be within 365 days` |
| `issue(opts, now = Date.now())` | stores `created_at` from `now`; throws `CairnError` with `malformed_input` and the message above when the expiry cannot be read or lies more than 365 days after `now`; accepts a past expiry |
| `check(token)` | counts an expiry it cannot read as expired |
| `revoke(token_id)` | `true` when a row has this id, revoked or not (SQLite counts a matched row as changed), else `false` |

## Cases of `token-rules.test.ts` (22 in the prototype)

Admin token, over HTTP on `GET /admin/api/whoami`: made 90 days and 1 second ago, 401 with the expired message; made 90 days minus 1 minute ago, 200; after `rotate()` the old token 401 and the new one 200; after `revokeAll()` every token 401, and the count is 2, then 0; `list` shows 12-character ids (equal to `adminTokenId`), dates and state, and neither a token nor a whole hash; an unreadable `created_at` gives 401, and `list` answers; when the insert fails, `rotate()` leaves the old token valid.

Server clock, set with the `now` option of the test helper: 91 days ahead, the helper's token answers 401 with the expired message; 10 days ahead, `POST /admin/api/tokens` with `{}` answers 201, `expires_at` is the clock plus 90 days and the stored `created_at` is the clock.

Reader token: the rule function at its three edges; the repository refuses 365 days plus 1 millisecond and an unreadable time and stores exactly 365 days; a stored expiry that cannot be read counts as expired; POST refuses four bad expiries (more than 365 days, past, no date, a number) and stores no token and no `token.issue` row; POST refuses `audience_hint`, `purpose` and `expires_at` that are no string; 365 days minus 1 minute is accepted; DELETE of an unknown id answers 404 and leaves no `token.revoke` row (the fallback row with status 404 is there); DELETE of a known id answers 204 twice.

Two more, not in the prototype: with a trigger that refuses every insert into `admin_audit`, `POST /admin/api/tokens` answers 500 and stores no token, and `DELETE /admin/api/tokens/<known id>` answers 500 and the token still works. Without the trigger both succeed.

## Step test

Six rows: expiry in the year 2300, the same but revoked, inside the rule, exactly at 365 days, unreadable expiry, unreadable creation time. The first two end at `created_at` plus 365 days and keep their `revoked` value, the next two keep theirs, the last two get `1970-01-01T00:00:00.000Z`. A second run changes nothing.

## Notes for the documents, to repeat in the report

- README: the admin token is made once with `cairn admin bootstrap`, lives 90 days, and is listed, rotated and revoked through the CLI; the text of the 401; on Fly the command runs over `fly ssh console`, and the machine must be started first because it stops when idle; reader tokens live at most 365 days, in the API and in the CLI.
- Operations page, upgrade: an admin token older than 90 days answers 401 afterwards, run `cairn admin rotate`; the step `admin-reader-token-cap` shortens stored reader tokens to 365 days after their creation, and a token with an unreadable date is expired.
- Specification: this server issues reader tokens for at most 365 days.
- Admin reference: 404 with `claim_not_found` for an unknown token id, 400 for a field that is no string, the three expiry messages.
- Decision record: the expiry of the admin token derives from `created_at`, no stored column; the reader-token rule lives beside the repository.
