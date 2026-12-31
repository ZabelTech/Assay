# The `cairn` command line: admin token, submissions, hidden entries

Detail for the brief. The frame (`COMMANDS`, strict parsing, one failure path, database rule) exists already. New commands are rows in it. Where this text and the code of an earlier task differ in a function name or in the words of a refusal, that code wins.

Every failure is one line on stderr with exit code 1 and empty stdout. None of the new commands creates a database.

## Admin token

The functions are planned in `AdminTokensRepo` (`server/src/storage/admin_tokens.repo.ts`): `list(now)`, `issue(now)`, `rotate(now)`, `revokeAll()`.

| Command | Work and output | Audit row |
| --- | --- | --- |
| `admin bootstrap [--subject EMAIL]` | Before any write: if an active token exists, exit 1 with one line that names `cairn admin rotate`. Else as today, and print the expiry date with the token | `admin_token.bootstrap`, target: id of the new token |
| `admin list` | One JSON object per token: id (the first 12 hexadecimal characters of the hash), created, expires, state (`active`, `expired`, `revoked`) | none |
| `admin rotate` | Revoke all and issue one in one transaction. Print the token once, its id, its expiry date and the number revoked | `admin_token.rotate`, target: id of the new token, details: number revoked |
| `admin revoke` | No argument. Revoke all, print how many | `admin_token.revoke`, no target, details: number revoked |

The rows go through `AdminAuditRepo.record`, as the last statement of the one `db.transaction` that also changes the token: a change whose row cannot be written does not happen. Every row also holds `via: cli` in its details, so that a reader can tell it from a change over HTTP. A refused bootstrap writes no row. Keep the prefix `admin_token: ` of the printed token: tests read it.

## Submissions

The functions are planned in `server/src/storage/matches.repo.ts`: `list`, `show`, `remove`. An entry is public as soon as its assessment is finished. `<match_id>` is the match id or the public id. In `COMMANDS` the argument is named `match_id`.

| Command | Work and output | Fails with |
| --- | --- | --- |
| `match list` | One JSON object per line: both ids, created, status, score, title, company, kind, url, source stored, and the state `published` or `hidden` as the repository returns it (none for a running or failed one) | |
| `match show <match_id>` | One JSON object with all that was sent and written: result or error, source kind, url, job text, all messages and the state. Works for hidden and failed submissions too | `match <id> not found` |
| `match remove <match_id>` | Delete this submission only: it leaves the page, and its private link stops working. One that is still running may be removed | `match <id> not found` |

A stranger's text reaches the terminal only inside `JSON.stringify`.

## The line on hidden entries

`claim update`, `claim remove` and `claim import` read which entries are in state `hidden` before and after the write. If entries are hidden now that were not hidden before, print one line on stderr with their number and a pointer to `cairn match list`. Compare by id, not by total: an import that brings one entry back and hides another reports 1. Else print nothing.

## The line on earlier text

After a `claim update` that changed `value`, `evidence` or `disclosure`, print one line on stderr: `N public entries were written with the earlier text; read them with cairn match show`. N comes from `publishedWith(claim_id)` of the matches repository, read after the write. Print nothing when N is 0. The entries stay public until the candidate removes them.

## The database of a running server

Build `MatchesRepo` with `retentionDays` and `maxDbBytes` from the settings, as `server/src/compose.ts` does. Never call `prune()` or `failInterrupted()` from a command: the second one would mark a running assessment as failed.

## If a function is missing

- A new command whose function does not exist is not added.
- Without a state per entry the line on hidden entries is left out; the commands stay.
- Report each case. Write no repository code and remove no command.

## Cases

**`commands.test.ts`.** `COMMANDS` holds 21 rows. The unknown-id case runs for exactly five commands: `token revoke`, `claim update`, `claim remove`, `match show`, `match remove`. The list of commands that read a file stays at three.

**`admin-tokens.test.ts`, over HTTP on the database of `buildTestServer`.**

- After `admin rotate` the old token gets 401 from `GET /admin/api/whoami`, the new one 200.
- After `admin revoke`: 401.
- A token that `admin rotate` issued with `now` set 91 days back gets 401.
- `admin list` shows no token and no more than 12 characters of a hash.
- The rows of rotate and revoke hold the actions, targets, numbers and `via` of the table. No row holds a token.
- With a SQLite trigger that refuses every insert into `admin_audit`, `admin rotate` exits 1 and the old token still gets 200.

**`admin-tokens.test.ts`, on a new database, with settings that name no `SUBJECT`.** `admin bootstrap`, then `admin bootstrap --subject a@example.com`. The first writes its audit row. The second exits 1, names `cairn admin rotate`, leaves one active token, no row in `subjects` and one audit row in all. `buildTestServer` cannot show this: it issues a token and seeds a subject before the test starts.

**`admin-bootstrap.test.ts`.** The test that expects five tokens from five bootstraps becomes: the second bootstrap exits 1 and leaves one token.

**`matches.test.ts`, on a database file of its own.** The set-up verifies the subject, and every read of `GET /api/highscores` asserts status 200 first. For an unverified subject the route answers 503, and a check that an entry is missing would pass on that answer.

- `match show` prints a marker from the job text and one from a question, for an entry that is public, for one that the claim rule hides, and by either id. For a failed submission it prints the error.
- An escape character in a title never arrives raw.
- `claim update` with a new value for a claim that one public entry used prints the line on the earlier text with 1; the same for a claim that no public entry used prints no line. A changed or removed `disclosure` prints it too. A change of the visibility alone prints no such line.
- With a running submission in the database, `match list` leaves it running.
- `match remove` by either id removes that submission only: `GET /api/highscores` listed it before and does not after, and a second entry is still there.
- `match remove nosuchid` prints only `match nosuchid not found`.
- Hidden entries: one case each for `claim update` to `private`, for `claim remove`, and for a `claim import` that makes a used claim `private`. The line names 1. No line when the same import runs a second time, and none after `claim add`.

## Notes to hand over

For the README: the admin token (bootstrap, list, rotate, revoke, 90 days; the Fly machine must run before `fly ssh console`); the three `match` commands, with which the candidate reads and removes what strangers sent; a second `admin bootstrap` exits 1 now and did not before.

For the admin reference: the three audit actions with their targets and details. A PUT of a claim over HTTP does not say that public entries were written with the earlier text; only `cairn claim update` prints their number, and `cairn match show` prints an entry.
