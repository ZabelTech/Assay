# Rows of `admin_audit`

Every row of a request that carried the admin token also holds `token_id` (first 12 hex characters of the token's SHA-256 hash) and `ip` in its details. A row of a request without the token holds neither.

| Action | Written by | Target | Details |
| --- | --- | --- | --- |
| `claim.create` | `POST /admin/api/claims` (as today) | claim id | `type`, `visibility` |
| `claim.update` | `PUT /admin/api/claims/:claim_id` (as today) | claim id | `type`, `visibility`, `value_changed` |
| `claim.delete` | `DELETE /admin/api/claims/:claim_id` (as today) | claim id | none |
| `token.issue` | `POST /admin/api/tokens` (as today) | token id | `expires_at`, `audience_hint`, `purpose` |
| `token.revoke` | `DELETE /admin/api/tokens/:token_id` (as today) | token id | none |
| `subject.verify_requested` | `subject/verify/start`, `subject/verify/resend`, `subject/change-email`, after the mail was sent | address the link is mailed to | none |
| `subject.verify` | `completeAndMaybeCascade` when the address stays | the address | none |
| `subject.change` | `completeAndMaybeCascade`, last statement of the cascade transaction | new address | `old`, `claims_rewritten`, `claims_deleted`, `solicitations_deleted` |
| `endorsement.solicit` | `endorsement/solicit` | solicitation id | none: rows are never deleted, so the address of an endorser would outlive the request |
| `endorsement.resolicit` | `endorsement/:solicitation_id/resolicit` | solicitation id | none |
| `endorsement.complete` | `endorsement/complete` | claim id | none |
| `METHOD route-pattern` | the writer, after `next()`, for a request with the token that is neither GET nor HEAD, is not `POST /admin/api/cv/compose` and named nothing | `c.req.path` | `status` |

One POST leaves no row: `POST /admin/api/cv/compose` writes a CV text from the claims and stores nothing. It stands in the set `READ_ONLY_POSTS` in `server/src/admin/routes.ts` and, with the reason, in the control. A second entry needs both places.

What the handlers need for this:

- `rewriteSelfAttestedSubject` and `deleteByAttestationLevel` return their counts already.
- `deleteAllPendingEndorsementChallenges()` in `server/src/storage/subject.repo.ts` returns the number of rows it deleted (`.run().changes`). `countPendingEndorsementChallenges` is not needed; do not bring it back.
- `handleEndorsementComplete` in `server/src/verification/endorser.ts` returns the claim id, or `undefined` where it returned `false`. The answers `{ ok }` with 200 or 400 stay.

Cases of the control (`audit-writer.test.prototype.ts`):

1. Walk over `app.routes`: each closed route whose method is not GET, except the one above, adds exactly one row with `token_id` and `ip`; at least 10 routes.
2. A named row holds the details of the handler plus `token_id` and `ip`.
3. Ten named changes give exactly ten rows in order, which catches a double row.
4. DELETE of an unknown claim (404) leaves the fallback row with its status, without the query or the body.
5. No row holds the admin token or a challenge.
6. GET, HEAD, a composed CV, a request without the token and a body of 200 KiB leave no row.
7. Two probe routes without audit code, one of which throws, leave rows with status 200 and 500.
8. A completion by link leaves `subject.verify` without address, a wrong challenge leaves nothing.
9. Three POSTs to `/admin/api/subject/verify/complete` with a wrong code and no token answer 400 and leave no row.
10. A change of address leaves `subject.change` with its four details.
11. When the insert into `admin_audit` fails, the address does not change.

Notes for the documents, to repeat in the report:

- Admin reference: the table above, the fallback row, what a row never holds (request body, query string, admin token, challenge, code), and the one gap: a request whose transaction fails after it named its row leaves no row.
- Admin reference and README: an IPv6 address is recorded as its /64 network, because `clientIp` returns the key of the rate limiter. Behind a proxy the address is right only when `CLIENT_IP_HEADER` is set.
- Decision record: the client address is kept for requests with the admin token only; `admin_audit` has no bound on size or age.
