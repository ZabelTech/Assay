# Notes for the subject link

Detail that the brief leaves out. The brief wins where the two differ. Do not commit this file.

## Functions of `SubjectRepo` and why they stand where they do

- Reads to add: the address behind an open link for the page (same age rule as the consume), the address of
  the newest open row whatever its age (for `verify/resend`), `verified_at` and `challenge_method` of an
  address, and `countPendingEndorsementChallenges()`, which an earlier task deleted as unused.
- `createChallenge(email, now = Date.now())`, `consumeChallenge(challenge, now = Date.now())`. The age rule is
  `AND created_at > ?` inside the one `UPDATE ... RETURNING`.
- `deleteAllPendingEndorsementChallenges()` already returns the number of rows; the audit row takes it.
- The deletion at the start of the server is called where the subject routes are mounted, because the file
  that composes the server is changed by other tasks at the same time.
- `peekChallengeEmail` and `completeAndMaybeCascade` go with the old routes.

## The mail and the pages

- Mail: subject line `Verify your Cairn endpoint`, body `Confirm control of <address>:` and the link
  `<operator URL>/verify/subject?challenge=<challenge>`.
- Open link, same address: title `Confirm your address`, one sentence that names the address, the button.
- Open link, other address: title `Confirm the change of address`, the old and the new address, and
  `This removes N endorsements and M pending endorsement requests.`
- Dead link (used, replaced, older than 24 hours, unknown): 400, title `This link no longer works`, how to
  get a new one. The three reasons are not told apart.
- Refused stored claim: 400, title `The address could not be changed`, the sentence `Nothing was changed,
  because a stored claim must be repaired first. This link still works after that.`
- Policy: `default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`, with
  `x-content-type-options: nosniff`, `referrer-policy: no-referrer`, `cache-control: no-store`.

## Audit rows

`subject.verify`: target the address, no details. `subject.change`: target the new address, details `old`,
`claims_rewritten`, `claims_deleted`, `solicitations_deleted`. Never the challenge, never the network address
of the reader. Written through `AdminAuditRepo.record` as the last statement of the transaction, because
`/verify/*` lies outside the writer that covers `/admin/api/*`.

## Rows of links

A row holds an address, which can belong to somebody else. `deleteOldLinkRows(now)` removes every row whose
`created_at` is 24 hours plus 30 days old or older, whether used, replaced or never opened. It runs inside
`createChallenge` and once at the start of the server; STATS later adds a call once a day. A row younger than that
stays.

## Porting existing tests

Search `subject/verify/complete` and `verify/start` in `server/test`. A ported test takes the link from the
mail, opens it, reads the form and submits it, through `server/test/helpers/confirm.ts`.

| File under server/test | What changes |
| --- | --- |
| `integration/admin/subject.test.ts` | 5 cases failed with the prototype on the tree of 2026-12-30; the case that sends bodies which are no JSON object to `POST subject/verify/complete` goes with the route |
| `integration/admin/end-to-end.test.ts` | the subject step |
| `integration/verification/subject-verification.test.ts` | 3 cases; the 2 on the typed code go, with the comment that servers must support both methods |
| `unit/storage/subject-challenge-atomic.test.ts` | 2 cases; the one on the typed code goes; the case on endorsement links passes unchanged |
| `integration/subject-source.test.ts` | only the helper `changeAddress` |
| `integration/admin/subject-cascade-rollback.test.ts` | only `changeAddress`; both cases keep their assertions; if the last write of the new transaction is no longer `setCurrentSubject`, the spy moves to the write that is last |
| `integration/admin/audit-writer.test.ts` | cases that complete by link keep their assertions; `records nothing when a stranger posts a wrong code` posts to `/verify/subject` and must still find no row |
| `integration/admin/gate.test.ts` | the 2 reasons go, the lowest route count drops by 2, the HEAD case points at `/admin/api/endorsement/complete`, the body-limit case of the old POST goes |
| `integration/claim-write-paths.test.ts` | the rows for a change of address keep their assertions; the row for a new address that is no address makes its link in the repository when you find it: post the address to `change-email` instead, which answers 400 now |

## What the clock does to tests

Times come from `deps.now`. A test that moves the clock more than 90 days issues its own admin token,
because the helper's token has ended by then.
