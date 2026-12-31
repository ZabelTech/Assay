# The cases of `stats.test.ts` and `daily-cleanup.test.ts`

Part of the brief of STATS. Task ids are for you: none goes into a test or a commit message.

`stats.test.ts` builds with `composeApp`, a database file in a temporary folder, a fixed clock and a collecting `log`.

1. **Requests.** One page, one unknown path, one `/healthz`, then the route: requests are 1 for `2xx`, 1 for `4xx`, 0 else; 90.5 seconds after the start `uptime_seconds` is 90. `count` with a line of status 500 gives 1 for `5xx`. With `PRAGMA query_only = ON` one `list_claims` with a token gives `faults` 1 while `5xx` stays 0; do not assert the symbol of the answer, which MCP settles. `count` with each of the two MATCHKEEP lines adds 1.
2. **Model.** With a verified subject (else the page answers 503): a local stand-in for the model service, set through `ANTHROPIC_BASE_URL` as `server/test/unit/adapters/llm.test.ts` does and restored afterwards: one question on a finished match, answered with four different token counts, then one that the stand-in refuses with 400. `calls` equals the requests the stand-in saw, `failed` is 1, the four sums are exact.
3. **Last 24 hours.** Two assessments counted now from two addresses and one 25 hours ago: `used` is 2, `limit` the setting. Record the old one last or insert it with SQL: each recorded event deletes those older than 24 hours. After a second `composeApp` on the same file `used` is still 2 and `since_start` is all 0.
4. **Submissions.** One submission in each of the four states, `hidden` by a claim made `private` after the assessment had used it: each count is 1. An assessment is given nearly every claim, so the order matters: finish the published one first, then add one more claim, finish the one to hide, and make that claim `private`. After the removal of the published one, which is large, `published` is 0, `used_bytes` is lower, `file_bytes` is not.
5. **The walk.** The exact list of field paths; every value but `version` is a whole number; with a banned address, a claim and a job text in the database the answer holds none of them.

`daily-cleanup.test.ts`: `composeApp` with a movable clock and a short interval. Create an endorsement request on day 0, a subject link on day 25 and a second request on day 50, then move the clock to day 61. The subject link is not due on day 50, when the new request itself cleans up, and is due on day 61, so only the daily job can remove it. With no request, new link or restart the first two rows go and the second request stays. Wait for the rows, not for a time.
