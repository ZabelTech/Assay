# New cases for the chain at the door

These cases come on top of the 14 ported tests and the 3 tests of `edge1-before-limit.test.ts`. Each says which fault it must catch. The cases marked "run" passed on the prototype and failed with the fault; the others were not run.

## edge-chain.test.ts

1. On a closed server (`MCP_PUBLIC=false`) POST and GET on `/mcp` without a token answer 401 with the header `WWW-Authenticate: Bearer`. A body on the POST is not read (0 bytes). Faults: the credential step runs for POST only; the header is missing.

## request-log.test.ts

2. A fault on an admin route (spy on a repository method) and a fault in the token lookup on `/mcp` (spy on `server.tokens.check`) answer 500. `error.data.request_id` of the answer equals the `request_id` of the one fault line. On `/mcp` the answer is a JSON-RPC envelope with id null. Fault: the answer has no id.
3. On a closed server a call without a token (401) and a call with two different tokens in two forms (400) leave two request lines with these statuses and no fault line. Fault: a refusal is written as a fault, with a stack for every stranger.
4. The ported fault case asserts that nothing at all was printed to the console while the faults happened: collect the calls of `log`, `info`, `warn` and `error` before the spies are restored and expect four empty lists. "Holds no token" is too weak: a second line on the console passes it. Run.

## default-headers.test.ts

5. A probe route `GET /zzz`, added to `server.app` before the first request, sets `referrer-policy: same-origin`. The answer keeps that value and still carries `x-content-type-options: nosniff`. Fault: `overwrite: false` removed. Run.
6. In the header walk an answer that is neither HTML nor one of the four page files (`/`, `/app.js`, `/style.css`, `/og.png`) has no content security policy. An HTML answer may carry its own. The page `/` keeps `script-src 'self'`. Fault: the policy header of `/` removed in `server/src/match/routes.ts`.
