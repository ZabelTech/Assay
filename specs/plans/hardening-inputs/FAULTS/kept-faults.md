# Faults that must be on the kept list, and candidates for the rest

Made in planning on 2026-12-31. The first table is binding: 25 rules. The second fills the list up to 30.
Task ids are for you: they name the hand-over that holds the fault in its final form. No task id goes into the list, the runner or a commit message.
File and test are where the fault was planned. The tasks before you moved lines: find every search text again in your tree, and take the test file that fails there.

## Must be on the list

| Area | The rule that the fault breaks | Source file | Test file that must fail | Hand-over |
|---|---|---|---|---|
| access | a closed MCP server refuses a request without a token | `server/src/mcp/transport.ts` | `server/test/integration/mcp-private.test.ts` | none, see `mutants.list.mjs`, and EDGE1 |
| access | the admin gate stands in front of every admin route | `server/src/admin/routes.ts` | `server/test/integration/admin/gate.test.ts` | ADMIN |
| access | a revoked admin token is refused | `server/src/admin/auth.ts` | `server/test/integration/admin/gate.test.ts` | ADMIN |
| access | an admin token ends after 90 days | `server/src/storage/admin_tokens.repo.ts` | `server/test/integration/admin/token-rules.test.ts` | TOKENS |
| access | two different tokens in one request are refused | `server/src/mcp/auth.ts` | `server/test/unit/generated-inputs.test.ts` | TESTS |
| access | the link fetcher checks an address written as a number | `server/src/adapters/public_fetch.ts` | `server/test/integration/junk-walk.test.ts` | TESTS |
| access | the recruiter page is served with its content security policy | `server/src/match/routes.ts` | `server/test/integration/html-headers.test.ts` or `server/test/integration/default-headers.test.ts` | CUT, EDGE1; the fault removes `"content-security-policy": CSP,`, see `mutants.list.mjs` |
| visibility | a permissioned claim needs a token | `server/src/domain/visibility.ts` | `server/test/integration/tools/visibility_levels.test.ts` | DISC |
| visibility | a level the code does not know stays hidden | `server/src/domain/visibility.ts` or `server/src/tools/list_claims.ts` | `server/test/unit/visibility-filter.test.ts` or `server/test/integration/tools/visibility_levels.test.ts` | DISC |
| visibility | a caller without a token gets the public claims, not an empty list | `server/src/tools/list_claims.ts` | `server/test/integration/tools/list_claims.test.ts` | TESTS |
| visibility | the page after a cursor holds the remaining claims | `server/src/tools/list_claims.ts` | `server/test/integration/tools/list_claims.test.ts` | TESTS |
| visibility | `query_career` searches visible claims only | `server/src/tools/query_career.ts` | `server/test/integration/tools/query_career.test.ts` | QUERY |
| disclosure | an entry of the highscore disappears, and its public id stops to answer, while a claim it used is gone or less visible | `server/src/storage/matches.repo.ts` | `server/test/integration/match/publication.test.ts` | MATCHDATA |
| disclosure | a `confidential` or `permissioned` claim reaches the texts for recruiters only in its approved wording | `server/src/match/disclosure.ts` | `server/test/integration/match/disclosure_rules.test.ts` | DISC |
| disclosure | the public id is not the id that continues the conversation | `server/src/storage/matches.repo.ts` | `server/test/integration/match/match.test.ts` | STORE |
| limits | a conversation ends after 30 questions | `server/src/match/routes.ts` | `server/test/integration/match/limits.test.ts` | MATCHIN |
| limits | an upload of more than 5 MB is refused | `server/src/match/routes.ts` | `server/test/integration/match/limits.test.ts` | MATCHIN |
| limits | a job text of more than 60,000 characters is refused | `server/src/match/job_source.ts` | `server/test/integration/match/limits.test.ts` | MATCHIN |
| limits | a caller without a token is slowed down after the allowed number of MCP calls | `server/src/mcp/transport.ts` | `server/test/integration/rate-limit.test.ts` | none, see `mutants.list.mjs`, and EDGE2 |
| limits | a reader token lives at most 365 days | `server/src/storage/tokens.repo.ts` | `server/test/integration/admin/token-rules.test.ts` | TOKENS |
| stored data | a derived claim is never stored | `server/src/storage/claims.repo.ts` | `server/test/integration/claim-write-paths.test.ts` | CLAIMS, CLAIMDB |
| stored data | a reader token is stored as a hash | `server/src/storage/tokens.repo.ts` | `server/test/unit/storage/tokens-at-rest.test.ts` | STORE |
| stored data | a change of the subject address is one transaction | `server/src/verification/subject.ts` | `server/test/integration/admin/subject-cascade-rollback.test.ts` | STORE, SUBJECT |
| stored data | every admin change leaves an audit row | `server/src/admin/routes.ts` | `server/test/integration/admin/audit-writer.test.ts` | AUDIT |
| stored data | an assessment that a restart interrupted is marked failed | `server/src/storage/matches.repo.ts` | `server/test/unit/storage/matches.repo.test.ts` | STORE, MATCHKEEP |

## Candidates for the places that are left

| Area | The rule that the fault breaks | Hand-over |
|---|---|---|
| access | opening a mail link changes nothing, only the button does | SUBJECT, ENDORSE |
| access | a POST from another site is refused under `/api/` | EDGE1 |
| access | the mail adapter sends to one plain address only, never to a list | ADDRESS |
| access | a link whose name resolves to an inside address is refused, also when only one of several addresses is inside | MATCHIN (`server/test/unit/adapters/public_fetch_guard.test.ts`), TESTS |
| visibility | a hidden identity claim is not served without a token | IDENT |
| disclosure | an answer to a server fault carries no text of the error | MCP |
| disclosure | the local part of an endorser address is shown only on request | STORE |
| disclosure | a wording that repeats the hidden text of a `permissioned` claim is refused | DISC |
| disclosure | the model that answers `query_career` gets only claims this caller may see | ANSWER |
| disclosure | an answer that cites a claim outside that list is thrown away | ANSWER |
| disclosure | a question on an assessment that used a claim now withdrawn is refused | MATCHDATA |
| disclosure | the endorser is told that the endorsement can be shown publicly | ENDORSE |
| limits | the daily total across all visitors stops new assessments | MATCHRES |
| limits | the daily total of model answers stops the model, not the caller | ANSWER |
| access | a request to an old host name is forwarded to the operator's address only, never to a host the request names | FORWARD |
| access | a deployment takes the image by digest and waits for the approval | DEPLOY (`server/test/unit/deploy-workflow.test.ts`) |
| limits | a submission is gone after the retention period | MATCHKEEP |
| stored data | the text of a stored endorsement cannot be replaced by an import | CLAIMS |
| stored data | ended mail links are deleted daily, without a request | STATS |
| stored data | a table of a removed feature is not dropped by a migration | MIG |
| stored data | the claims table refuses a visibility the code does not know | CLAIMDB |
| stored data | the step on the claims table deletes no row that breaks a rule, it refuses the start | CLAIMDB |
