# New cases for the bounds on what a stranger can do

These cases come on top of the 11 ported tests and `client-ip.test.ts`. Each says which fault it must catch: every one of them left the 11 ported tests green. The cases marked "run" passed on the prototype and failed with the fault; the others were not run.

## tool-limits.test.ts

1. Two addresses and two tokens each have their own budget. Server with `CLIENT_IP_HEADER=fly-client-ip` and a maximum of 1. Without a token the second `list_claims` call from 198.51.100.7 is `rate_limited` and the first from 198.51.100.8 is served. With token A, sent from 198.51.100.7, the first call is served and the second is limited. The first call with token B is served. Fault: all callers without a token share one key. Run.
2. No tool writes a row without a token, and each writes one with it. Walk over `tools/list` with valid arguments for every tool from a table in the test; a tool without an entry in the table fails the case. Each call is answered without an error. The row count of `audit_log` grows by 0 without a token and by exactly 1 with one. Fault: only `get_claim` stops writing rows without a token. Run.
3. The composed server keeps the newest 100,000 rows. Fill `audit_log` of the test server with 100,000 rows by one recursive SQL insert (about 0.4 seconds), then make two calls with a token. The table holds exactly 100,000 rows, the two oldest are gone, and exactly one log line says that rows were removed. Faults: the default bound is gone (count part run); no log line (not run).

## audit-repo.test.ts

6. A row keeps the first 50 ids of each of its two lists. `record` with 50 returned and 500 consulted ids: `list` gives the 50 returned ids unchanged, and for the consulted ones the first 50 in their order and then one entry `+450 more`. With 51 ids the last entry is `+1 more`. Fault: the cut is gone. Not run.

## bans.test.ts

4. The walk calls every route of `server.app.routes` once from a free address and once from the banned one. Outside POST under `/api/` and `/mcp` the two statuses are equal on every route. This replaces the search for the word "blocked", which a ban with another sentence passes. Fault: a ban refuses the admin API with another sentence. Run.
5. A POST route outside `/api/`, `/mcp` and `/admin/api/` that is not in the named list with its reason fails the walk. Show it with a probe route `POST /zzz`, added to `server.app` before the first request. The named list starts with `POST /verify/subject` and `POST /verify/endorsement`; an entry whose route does not exist yet is no failure. Fault: the named list is not checked.
