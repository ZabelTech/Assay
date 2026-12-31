# Notes for the endorsement link

Detail that the brief leaves out. The brief wins where the two differ. Do not commit this file.

## Functions of `SubjectRepo` and `ClaimsRepo`

- `createEndorsementChallenge(opts, now = Date.now())`, `consumeEndorsementChallenge(challenge, now = Date.now())`.
- A read for the page with the same age rule as the consume.
- `replaceEndorsementChallenge(solicitation_id, now)`: new `challenge` and `created_at` in place, with
  `solicited_at = COALESCE(solicited_at, created_at)` in the same statement.
- A delete of one pending row, for a first mail that could not be sent.
- `link_expires_at` in the list: `created_at` plus exactly 30 days, for a pending request only.
- If `ClaimsRepo.insert` offers its checks only together with the write, move them into one method that
  `insert` calls.
- The start of the server already calls `deleteOldLinkRows`; extend the function, add no second call. STATS
  later calls it once a day.

## The mail and the pages

- First mail and reminder hold the same text: who asks, the mail domain that is published, one line
  `path: text` for every line of `endorsementLines(value)`, the sentence on who may read it, and the link
  `<operator URL>/verify/endorsement?challenge=<challenge>`. The reminder adds `(reminder)` to the subject line.
- The sentence on who may read it comes from `endorsementAudience(subject)` alone (DEC37): `<subject> may show
  this endorsement, with your name and mail domain, to people who hold an access token, or publicly to everyone. An AI service may read it to compare the
  profile with a job.`
  The candidate changes the visibility later without asking, so the endorser must read this before the button.
- Page of an open link: title `Endorsement for <subject>`, the sentence that nothing is recorded before the
  button is pressed, the mail domain, the sentence on who may read it, the same lines as label and text, one box `disclose_local` with value 1,
  not ticked, that says `Also show the part of my address in front of @<domain>`, and the button.
- Dead link (used, replaced, older than 30 days, unknown): 400, `This link no longer works`.
- Refused write: 400, `This endorsement could not be recorded`, `Nothing was recorded. Ask the sender for a
  new request.`

## Order of the checks

- Solicit: no mailer 503, subject not verified 412, then 400 for: an address that `parseEmail` refuses, a value
  that is no object, a `body.endorser_name` that differs from `value.endorser_name`, a claim that the dry run
  refuses.
- Re-solicit: no mailer 503, unknown id 404, completed 400, dry run on the stored address and value 400 with
  `this request can no longer be completed; solicit again`. Only then is the link replaced and the mail sent.

## Life of a request

| Event | Row |
| --- | --- |
| link opened and confirmed | `completed`; the row goes 30 days after `completed_at`, the claim stays |
| never confirmed | the link dies 30 days after `created_at`, the row goes 30 days later: 60 days after the last mail |
| re-solicit | same row, new challenge and new `created_at`, `solicited_at` keeps the first day |
| first mail fails | the row is removed at once |
| reminder fails | the row stays pending with the new link |
| completed before `completed_at` existed | the row goes 60 days after `created_at` |

A row whose day has come is deleted at the next start, solicit or re-solicit, and once STATS has added the daily
job, within a day.

## The claim

Visibility `permissioned`, `verifier_is_subject_host` true, method `click_through_link`, the domain after the
single `@` of the parsed address, the local part only when the box was ticked. The column `endorser_name` no
longer feeds it. The life of a request departs from issue 7, which says that endorsements do not time out: a request ends with
its link after 30 days. Say so in the decision note.

## Hash

RFC 8785 text: no whitespace, keys sorted by UTF-16 code unit, numbers and strings as `JSON.stringify` writes
them. `{"10":"x","2":"y","a":1}` gives `4b1b2aac51495e9eb42398c562832cc2986df6153b670094abfa6b4cb9cfe9fc`; the
function of the tree of 2026-12-30 gives a hash that starts with `24ab86d3`, because it sorts the keys into a
new object and JavaScript lists keys that look like integers first.

## Porting existing tests

Search `endorsement/complete` in `server/test`. Completions go through the mailed link and the form. A solicit
that a test expects to succeed sends a value with `endorser_name` and `summary`.

| File under server/test | What changes |
| --- | --- |
| `integration/admin/endorsement.test.ts` | 5 cases failed with the prototype on the tree of 2026-12-30 |
| `integration/verification/endorser-verification.test.ts` | 5 cases |
| `integration/admin/end-to-end.test.ts` | the endorsement step |
| `integration/admin/audit-writer.test.ts` | completions go through the page; every case keeps its assertions |
| `integration/admin/gate.test.ts` | the last reason and the HEAD case go, the lowest route count drops by 1; the case that probes a longer path and another case of an open route goes too, because no route is open any more |
| `integration/claim-write-paths.test.ts` | rows for a value that does not fit seed the request through the repository and expect it to stay pending; where a body names an endorser, the name equals `value.endorser_name` |

`subject-challenge-atomic.test.ts` and `subject-cascade-rollback.test.ts` call the repository without a time and
pass unchanged, because the time parameter has a default.

## Notes to hand over

For the specification:

- `payload_hash` is `sha256:` plus the lower-case hex SHA-256 over the UTF-8 bytes of the RFC 8785 text of `value`.
- `attestation.endorser_name` equals `value.endorser_name`; the local part is published only when the endorser ticks
  the box; there is no edit step.
- This server does not check a stored hash again when a claim is written or imported.

For the README:

- The endorser confirms on a page. The mail and the page say that the candidate may show the endorsement, with name
  and mail domain, to token holders or publicly, and that an AI service may read it.
- Ask an endorser who confirmed before this version, and so never read that sentence, before you make the
  endorsement public.
- A link lives 30 days and a re-solicit replaces it. An unanswered request is deleted 60 days after its last mail, a
  completed one 30 days after completion, both within a day; the claim stays.
- Links mailed before the upgrade are dead: re-solicit, or solicit anew where that answers 400.
- The value of an endorsement the server holds cannot be replaced, not even by `cairn claim import`. The hash itself
  is not checked again: an import into a database that does not hold the endorsement takes value and hash as the file
  gives them.

For the admin reference: the 400, 412 and 503 answers, `link_expires_at`, `GET` and `POST /verify/endorsement`, no
open route under `/admin/api/`, the row `endorsement.solicit` without details.

Decision notes: a request now ends after 30 days; no withdraw route; what an endorser is told (DEC37).
