# Cases for retention, the database ceiling and removal

Every case below belongs to the brief. Where the text and the code of an earlier task differ in a function name, that code wins; the behaviour stays.

## `retention.test.ts`

(1) a run that fails and a running match hit by `failInterrupted()` have no `match_sources` row and an empty `job_text`; the error stays.

(2) After a PDF submission the public entry shows the text, the PDF route answers 404 and `match_sources` has no column `pdf`.

(3) With an injected clock and 90 days: at 91 days the public id and the private id answer 404 and the list is empty before any prune, `prune()` leaves 0 rows of that match, a match of 89 days stays; 0 days throws.

(4) With `MATCH_MAX_DB_MB=1` submit job texts of 59,000 characters until one answers 503 (about 14); then `/api/highscores` answers 200 and the question route 503 with no prompt seen; after `remove()` of one match the next submission answers 202.

(5) With a slow stub model set `query_only = ON` on the database while it runs; `vi.waitFor` until `console.error` was called with 'match bookkeeping failed'; the row is still running.

(9) `composeApp` with a database file in a temporary folder, an injected clock, a collecting `log` and `dailyIntervalMs: 20`. A finished match of today is served. Move the clock 91 days and send nothing: `vi.waitFor` until both tables hold 0 rows of it. The same with `query_only = ON` on the database: the log gets 'daily job failed' and the process lives; after `query_only = OFF` the row goes. After `close()` wait 100 ms: no further line is logged. A job that still ran would find the database closed and log a failure.

## `matches_lifecycle.test.ts`

(6) two finished matches with sources and one without a source row; remove the first by match id and the one without source: both tables, the second untouched; one case by public id; an unknown id throws 'not found'.

(7) Remove a running match while the stub waits, then release the stub: no row of it exists, 'match bookkeeping failed' is not logged, the next submission is accepted.

(8) The two steps on a database with a finished match, a failed match with source and text, and a stored file: the failed one has no source row and no text, the finished one keeps both, the column `pdf` is gone.
