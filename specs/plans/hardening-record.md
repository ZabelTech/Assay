# Record of the hardening run

What later sessions compare: hashes of the plan files, frozen commits, measured numbers, CI runs. This file is public.

## BASE: the baseline

Measured on 31 December 2026.

### Tag

| What | Value |
| --- | --- |
| Tag | `full-scope-2026-12`, annotated |
| Commit | `b68ef20490e951804724bdff8b6fca61b83386b2` |
| Tag object | `0bbb008991b2512932b75ba332e83ead41eeb6d0` |
| On GitHub | pushed on 31 December 2026, read back with `git ls-remote --tags`: same tag object, same commit |

Before this task the repository had no tags, neither locally nor on GitHub.

### Plan files

SHA-256 at commit `7a4fd89a00419889ae4b4accec72fae87a621fdd`.

| File | SHA-256 |
| --- | --- |
| Plan, `hardening.plan.md` | `f51dd814f0aac8a34070f418ea8eb74c6c1def2184babd365ddef78cb945d14d` |
| Briefs, `hardening-briefs.md` | `dfd3e303f74c06f8175539955347fe556dcb654bca6ffcf0406d3cef0d03e77c` |
| Findings, `hardening-findings.md` | `f9cc7d8c77695d48ae19d9e3d8918d11e29ef97c030c46dfe624ae9fd4a06f13` |
| Scorecard, `hardening-scorecard.md` | `6ea8f57d172ac4d6a8b4a6e458209f31c06535b9add0c99bd16b94ba9743adc1` |
| Manifest, `hardening-tasks.json` | `cace0c4d04fbd55f8f3709944d557022fb66dac038c3bcda9db31ea1ecb15733` |

### Numbers

From a fresh clone of the tag after `npm ci`, on Node 22.21.1 with npm 10.9.4.

| What | Measured | Expected |
| --- | --- | --- |
| `npm test` | 71 test files, 513 tests, all pass, 4.5 seconds | 71 files, 513 tests |
| `npm run build` | passes | passes |
| `npm run check:skips` | passes, no skipped tests | passes |
| `npm run lint` without `specs/` | 452 errors, 6 warnings, 158 files (455 errors in the JSON report) | 452 errors, 6 warnings (455 in the JSON report) |
| `npm run lint` as the tag has it, with `specs/` | 693 errors, 125 warnings, 294 files | not stated |
| Lines in `server/src` | 10,166 | 10,166 |
| `npm audit` | 9 advisories: 3 critical, 2 high, 4 moderate | 9 |
| of these in runtime dependencies | 3: zod (high), nodemailer (high), @hono/node-server (moderate) | 3, the same packages |

No number differs from the facts of the plan. For the row without `specs/` the Biome setting of this task was applied to the clone and taken back afterwards.

### State before the first change

- The work branch stood at `7a4fd89a00419889ae4b4accec72fae87a621fdd`. The 4 commits after the tagged commit change files under `specs/plans/` only.
- Docker client and server 29.10.0. The pull of `node:22-bookworm-slim` worked, digest `sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e`.
- More than 5 GB were free where Docker keeps its images and where `/tmp` lies.
- Set in the shell, of `ANTHROPIC_API_KEY`, `LLM_MODEL`, `MAILER` and `SMTP_*`: none.
- Heads on GitHub. The branch under `task/` belongs to this task and is written by the board while it runs:

| Branch | Commit |
| --- | --- |
| `claude/cairn-spec-v0` | `120913cc9f7e0045bebd73ca8d3ed6494b8776bc` |
| `claude/check-lol-structurer-OaDaa` | `7fe28800ec0b4cd49b8c4e7eabfe593ed018bac7` |
| `claude/implement-features-15-16-17-ZxOrw` | `a654e6923c9d5578ee5e9fcfafc58cdb3a01f7e1` |
| `claude/issue-15-llm-structurer` | `7fe28800ec0b4cd49b8c4e7eabfe593ed018bac7` |
| `claude/issue-18-codex-cli-structurer` | `6b373c36a23c8bf36d788a01d91d3fc448cedca1` |
| `claude/linkedin-data-export-research-aOwXJ` | `5faff385dab2a4d3a363f4e57cc41abdfa67342d` |
| `claude/manifesto-composable-beats` | `842757029cf10aaf954ba39c4871330d7e06eeb0` |
| `claude/manifesto-update-beat` | `3ded89dc6336b43269ab83071b719397fb30f4f0` |
| `claude/nifty-einstein-dsbag1` | `7a4fd89a00419889ae4b4accec72fae87a621fdd` |
| `claude/review-main-code-5ljyt` | `babfdba5c17f4d4294f18a3f8e1a840c634aaf8c` |
| `claude/review-onboarding-issue-DkCJn` | `6b373c36a23c8bf36d788a01d91d3fc448cedca1` |
| `main` | `e6852c01745c4c89a0db86f33a365ce6c7246013` |
| `task/task-board/assay/A-1` | moves |

### Private files

A copy exists outside every repository. Each file was compared with its original and matches. The owner keeps the list of hashes; it is not public.

### Output of `npm audit`

```text
# npm audit report

@hono/node-server  1.19.10 - 2.1.2
Severity: moderate
@hono/node-server: `serveStatic` decodes the request path a second time, leading to bypass of middleware on static paths - https://github.com/advisories/GHSA-rmxm-3fg6-px4f
fix available via `npm audit fix`
node_modules/@hono/node-server

@vitest/mocker  <=4.1.11
Severity: moderate
Vitest: Path Traversal / Arbitrary File Read via @vitest/mocker Redirect Mock - https://github.com/advisories/GHSA-82fw-gwwq-j7x9
Vitest: Code injection via unauthenticated manual mock registration - https://github.com/advisories/GHSA-qxg6-89mg-rqv8
Depends on vulnerable versions of vite
fix available via `npm audit fix --force`
Will install vitest@5.1.2, which is a breaking change
node_modules/@vitest/mocker
  vitest  <=4.1.10
  Depends on vulnerable versions of @vitest/mocker
  Depends on vulnerable versions of tinypool
  Depends on vulnerable versions of vite
  Depends on vulnerable versions of vite-node
  node_modules/vitest

esbuild  <=0.24.2 || 0.27.3 - 0.28.0
Severity: moderate
esbuild enables any website to send any requests to the development server and read the response - https://github.com/advisories/GHSA-67mh-4wv8-2f99
esbuild allows arbitrary file read when running the development server on Windows - https://github.com/advisories/GHSA-g7r4-m6w7-qqqr
fix available via `npm audit fix --force`
Will install vitest@5.1.2, which is a breaking change
node_modules/esbuild
node_modules/vite/node_modules/esbuild
  vite  <=6.4.5
  Depends on vulnerable versions of esbuild
  node_modules/vite
    vite-node  <=2.2.0-beta.2
    Depends on vulnerable versions of vite
    node_modules/vite-node

nodemailer  <=10.1.3
Severity: high
Nodemailer: Email to an unintended domain can occur due to Interpretation Conflict - https://github.com/advisories/GHSA-mm7p-fcc7-pg87
Nodemailer has SMTP command injection due to unsanitized `envelope.size` parameter - https://github.com/advisories/GHSA-c7w3-x93f-qmm8
Nodemailer Vulnerable to SMTP Command Injection via CRLF in Transport name Option (EHLO/HELO)  - https://github.com/advisories/GHSA-vvjj-xcjg-gr5g
Nodemailer: CRLF injection in Nodemailer List-* header comments allows arbitrary message header injection - https://github.com/advisories/GHSA-268h-hp4c-crq3
Nodemailer jsonTransport bypasses disableFileAccess and disableUrlAccess during message normalization - https://github.com/advisories/GHSA-wqvq-jvpq-h66f
Nodemailer’s addressparser is vulnerable to DoS caused by recursive calls - https://github.com/advisories/GHSA-rcmh-qjqh-p98v
Nodemailer: Message-level raw option bypasses disableFileAccess/disableUrlAccess, enabling arbitrary file read and full-response SSRF in the delivered message - https://github.com/advisories/GHSA-p6gq-j5cr-w38f
Nodemailer: resolveContent() on a MailMessage bypasses disableFileAccess/disableUrlAccess when called with the legacy signature - https://github.com/advisories/GHSA-8m3c-c648-2xjj
Nodemailer: IDN/Punycode domain allow-list bypass leads to email delivery to an attacker-controlled domain - https://github.com/advisories/GHSA-wmmp-3585-3rmp
Nodemailer: Quadratic (O(n²)) time complexity in addressparser allows remote denial of service via a crafted address list - https://github.com/advisories/GHSA-2x7j-588g-ccc2
Nodemailer: Recipient-domain validation bypass via RFC 5322 comment mis-parsing leads to email delivery to an attacker-controlled domain - https://github.com/advisories/GHSA-cc9r-2j5m-2m83
Nodemailer: Process-global DNS cache reuses TLS `servername` across transports, enabling cross-tenant SMTP credential disclosure - https://github.com/advisories/GHSA-6vj9-mwq6-2f5v
Nodemailer: Nested structured recipient arrays bypass the parser depth limit and cause stack exhaustion DoS - https://github.com/advisories/GHSA-8vvx-rff5-p5rq
Nodemailer: Quadratic backtracking in the addressparser free-text fallback allows remote denial of service - https://github.com/advisories/GHSA-v53p-9fqp-m79j
Nodemailer: Improper TLS Certificate Validation in OAuth2 Token Fetch Enables Credential Interception - https://github.com/advisories/GHSA-r7g4-qg5f-qqm2
Nodemailer: Quadratic (O(n^2)) DKIM header unfolding lets a large folded header cause remote denial of service during signing - https://github.com/advisories/GHSA-39m8-27wv-hr27
Nodemailer: A nested comment ends early in addressparser, releasing the rest of the comment as a recipient - https://github.com/advisories/GHSA-8c8m-p3m8-cjg8
Nodemailer: A ";" inside a quoted string or comment ends an address group early in addressparser, turning display text into a recipient - https://github.com/advisories/GHSA-m943-m63m-w62w
Nodemailer: A ">" inside a quoted local part ends an angle-addr early in addressparser, delivering to a domain the header does not name - https://github.com/advisories/GHSA-85x2-q946-cp5h
Nodemailer: Quadratic backtracking in SMTP AUTH mechanism detection regexes allows pre-auth remote denial of service - https://github.com/advisories/GHSA-4ffr-jq9g-5ffx
Nodemailer: RFC 5322 comment inside an angle-bracket address is never stripped - https://github.com/advisories/GHSA-g73g-hqqh-jr95
Nodemailer: Quadratic (O(n^2)) SMTP client reply parsing lets a malicious server or MITM cause a pre-auth remote denial of service - https://github.com/advisories/GHSA-4g23-2xm8-66gc
fix available via `npm audit fix --force`
Will install nodemailer@11.4.1, which is a breaking change
node_modules/nodemailer

tinypool  <=2.1.1
Severity: critical
Tinypool: Prototype Pollution gadget in worker options leads to Remote Code Execution - https://github.com/advisories/GHSA-5gmw-xhrv-c9v3
Tinypool: Prototype Pollution Gadget to RCE in run() options - https://github.com/advisories/GHSA-85c8-ppgw-ccpr
fix available via `npm audit fix --force`
Will install vitest@5.1.2, which is a breaking change
node_modules/tinypool



zod  <4.6.6
Severity: high
Zod can exhaust memory while validating oversized constrained collections - https://github.com/advisories/GHSA-mrhx-c7xc-m3w5
fix available via `npm audit fix --force`
Will install zod@4.6.7, which is a breaking change
node_modules/zod

9 vulnerabilities (4 moderate, 2 high, 3 critical)

To address issues that do not require attention, run:
  npm audit fix

To address all issues (including breaking changes), run:
  npm audit fix --force
```

## X0: the ground, frozen

Measured on 31 December 2026.

### Candidate

| What | Value |
| --- | --- |
| Candidate | `e99fd8e2673d639e2e2cf296a8a710c1cb90d57d` |
| What it is | The board's merge of CONFIG (`d224a2b28539d49e07ae235e314c2b06677d1ec7`) and MIG (`2dc07118f2f414ff745deadc1c2f9d0a74da522b`), with all work of M0 before them |
| Frozen commit | The commit that adds this section. It differs from the candidate in this file only |

The five plan files have the hashes that BASE recorded.

### Fresh clone

A new clone of the candidate on Node 22.21.1 with npm 10.9.4.

| What | BASE | After CUT, from its summary | Candidate |
| --- | --- | --- | --- |
| `npm ci` | passes | passes | exit 0 |
| `npm run verify` | did not exist | did not exist | exit 0 |
| Lint | 452 errors, 6 warnings | 237 errors, 2 warnings | 0 errors, 0 warnings, 144 files |
| Type errors, tests included | not measured | 0 | 0 |
| Tests | 513 in 71 files | 350 in 50 files | 640 in 68 files, all pass |
| Skipped tests | 0 | 0 | 0 |
| Files and lines in `server/src` | 76 and 10,166 | 47 and 4,793 | 57 and 5,395 |
| Runtime dependencies | 9 | 8 | 7 |
| Advisories in runtime dependencies | 3 | not measured | 0 |
| Advisories in all dependencies | 9 | not measured | 1, low: esbuild, a development dependency (GHSA-g7r4-m6w7-qqqr) |

### Coverage

Every floor in `server/vitest.config.ts` holds. The whole tree has 94.94% statements, 89.38% branches, 96.22% functions and 96.2% lines.

The floors in force are not the ones that GATES set. DEPS measured them again in `4dec495`, because the new test runner counts differently, which rule 14 of the plan allows. Nobody changed them after that. Against the numbers of GATES, which come from the old counter and do not compare directly, five values would be too low:

| Where | Candidate | Floor of GATES | Floor in force |
| --- | --- | --- | --- |
| `src/adapters`, branches | 82.47 | 85 | 80 |
| `src/match`, branches | 88.75 | 89 | 87 |
| `src/match`, functions | 92.4 | 95 | 91 |
| `src/mcp`, lines | 94.57 | 95 | 93 |
| `src/tools`, branches | 80.76 | 81 | 79 |

### What CUT removed

Counted again, and equal to its summary:

- 62 tracked files: 31 under `server/src`, 26 under `server/test`, 5 under `wiki`. None of them is back in the candidate.
- 39 routes at run time, 22 of them under `/admin/api/`, as after CUT. CUT counted 61 and 43 before; those two numbers were not measured again.
- No test file was deleted after CUT.
- A new database has 14 tables: the 13 of CUT and `schema_migrations`.

### Container

| What | Result |
| --- | --- |
| `docker build` | passes, image `sha256:be29b5084eeabfcadd3ff872204cb8e7fb7ca83243eeff2e665787cc156332a7` |
| Start with an empty volume, `SUBJECT` as the only setting | runs |
| `GET /healthz` | 200, `ok 0.0.0` |
| `server/test/smoke.mjs --url` against the container | exit 0 |
| `docker stop` | the server does not react to the stop signal and is killed after 10 seconds, exit code 137. Not part of this check; a clean stop is the work of SHUTDOWN |

A first build failed before it began, because Docker on this machine cannot read below `/tmp`. The same commit was built from a clone in another folder.

### CI

| What | Value |
| --- | --- |
| Run | <https://github.com/ZabelTech/Assay/actions/runs/53037833449> |
| Commit | `4eeff656868371c5567983c42ed81ae5ca167963`, a save of the board on top of the candidate with the same tree |
| Result | success; `test`, `audit` and `docker` are green |

### Query of SC46, checks (1) to (5)

From `b68ef20490e951804724bdff8b6fca61b83386b2` to the candidate: 101 commits without merges. 21 are saves of the board and 5 change only `specs/plans/`. The other 75 were checked.

**To correct in the final history:**

| Commit | Fault | Correction |
| --- | --- | --- |
| `2b46431` | Its body says that only the import lines change, but it holds only the rename and does not compile alone. ERRORS reported it; no check of the query finds it | Put `f1cefbc` into it and keep the subject and body of `2b46431` |

**Results by check:**

- (1) No hit. Every subject has an allowed type and every commit has a body. Four commits have more than 400 changed lines and say why: `eca48dd`, `7b217ec`, `e504873`, `b6e3a0c`.
- (2) Four commits change a guard file and have none of the four words in the subject. I read the changes and found no changed guard, so I count none as a fault:
  - `7b217ec` is the formatting commit.
  - `f1cefbc` changes one import line in each of two guard files.
  - `9136d4c` changes which mailer is wired, in `routes.ts`, `app.ts` and `compose.ts`.
  - `ce17fa4` adds the start report and the message for a database that cannot be opened, in `compose.ts` and `config.ts`.
- (3) No hit. Seven commits remove or rename tests and change a guard file: `eca48dd`, `51f0e8a`, `88dbb8c`, `0860ce4`, `af32a47`, `b499824`, `b6e3a0c`. Their bodies name the tests or their files and the reason. `b6e3a0c` also renames one case in `llm.test.ts` without naming it; the case is still there.
- (4) No hit. `b499824` removes `DEV_BYPASS_ADMIN_AUTH` and does nothing else.
- (5) No hit in messages or tracked files. `CV`, `MCP`, `CLI`, `SUBJECT`, `README` and `QUERY` are also task ids, but stand there as ordinary words, setting names or SQL. The tag name `full-scope-2026-12` looks like the id of a finding and is none. Nothing under `specs/reviews/` is tracked.

**Control:** the query flags `ca57840` for check (2). In a throw-away clone it flags a change to the admin gate under `chore: tidy`, a body that names a finding, and a subject without a type.

**For PIN, not a hit:** the fixture `server/test/fixtures/schemas/517a0fd.sql` is named after a save of the board. That commit will not be in the final history.

## X0R: the ground, frozen again after the fixes

Measured on 1 January 2027. This section takes the place of X0 for the second run of the checks.

### Candidate

| What | Value |
| --- | --- |
| Candidate | `859ae0deb38cfb30449828ff63a7d9ce6c6d143e` |
| What it is | The result of GATESFIX, with STOREFIX, the first freeze and all other work of M0 before it |
| Frozen commit | The commit that adds this section. It differs from the candidate in this file only |

Against the candidate of X0, the differences outside `specs/plans/` are 9 files: 6 storage test files, `server/test/check-skips.mjs`, `server/test/unit/gates.test.ts` and `server/vitest.config.ts`. Nothing under `server/src`, `web`, `docs`, `schemas` or `.github` changed, and neither did the packages or the `Dockerfile`.

### Plan files

Three files changed in `497b79e`, which added the two fixes, this freeze and the repeated checks. SHA-256 on the candidate:

| File | SHA-256 | Against BASE |
| --- | --- | --- |
| Plan, `hardening.plan.md` | `102998a19efc1fa705578c76810613534b8c9d7f131fd858e8257fad6b2dbf6d` | changed |
| Briefs, `hardening-briefs.md` | `7e0ff11e0b27639a2468089c00d6e95d424a8d113145889d6dac7a968e864ead` | changed |
| Findings, `hardening-findings.md` | `f9cc7d8c77695d48ae19d9e3d8918d11e29ef97c030c46dfe624ae9fd4a06f13` | same |
| Scorecard, `hardening-scorecard.md` | `6ea8f57d172ac4d6a8b4a6e458209f31c06535b9add0c99bd16b94ba9743adc1` | same |
| Manifest, `hardening-tasks.json` | `3afb197fe924cffa807ab4c9119eed8981291003fcf1e23057c8c3f373f397b4` | changed |

### Fresh clone

A new clone of the candidate on Node 22.21.1 with npm 10.9.4.

| What | BASE | X0 | Candidate |
| --- | --- | --- | --- |
| `npm ci` | passes | exit 0 | exit 0 |
| `npm run verify` | did not exist | exit 0 | exit 0 |
| Lint | 452 errors, 6 warnings | 0 and 0, 144 files | 0 and 0, 146 files |
| Type errors, tests included | not measured | 0 | 0 |
| Tests | 513 in 71 files | 640 in 68 files | 677 in 70 files, all pass |
| Skipped tests | 0 | 0 | 0 |
| Files and lines in `server/src` | 76 and 10,166 | 57 and 5,395 | 57 and 5,395 |
| Runtime dependencies | 9 | 7 | 7 |
| Advisories in runtime dependencies | 3 | 0 | 0 |
| Advisories in all dependencies | 9 | 1, low | 1, low: esbuild, a development dependency (GHSA-g7r4-m6w7-qqqr) |

### Coverage

The whole tree has 95.3% statements, 89.85% branches, 96.22% functions and 96.61% lines. Every floor in `server/vitest.config.ts` holds. GATESFIX raised the floors; compared line by line with those of X0, none is lower.

The first floors of GATES come from the counter of the old test runner and do not compare directly, see X0. Against them the same five values as in X0 would be too low:

| Where | Candidate | First floor of GATES | Floor in force |
| --- | --- | --- | --- |
| `src/adapters`, branches | 82.47 | 85 | 81 |
| `src/match`, branches | 88.75 | 89 | 87 |
| `src/match`, functions | 92.4 | 95 | 91 |
| `src/mcp`, lines | 94.57 | 95 | 93 |
| `src/tools`, branches | 80.76 | 81 | 79 |

### What CUT removed

Counted again, and equal to its summary:

- 62 tracked files: 31 under `server/src`, 26 under `server/test`, 5 under `wiki`. None of them is back.
- 39 routes at run time, 22 of them under `/admin/api/`. The numbers before the cut, 61 and 43, were not measured again.
- No test file was deleted or renamed after CUT.
- A new database has 14 tables: the 13 of CUT and `schema_migrations`.

### Container

Docker client and server 29.10.0. 5.8 GB were free on the disk that holds Docker's data.

| What | Result |
| --- | --- |
| `docker build` | passes, image `sha256:c109d8a22f5efafc0c37d60e4ccb8adc14362c7ecfcc206fa5e34ee6a203fea0`. Docker could use layers from its cache |
| Start with an empty volume, `SUBJECT` as the only setting | runs |
| `GET /healthz` | 200, `ok 0.0.0` |
| `server/test/smoke.mjs --url` against the container | exit 0 |
| `ban add` and `ban list` in the container, as in the workflow | exit 0, the address is listed |
| `docker stop` | killed after 10 seconds, exit code 137, as in X0. A clean stop is the work of SHUTDOWN |

### CI

| What | Value |
| --- | --- |
| Run | <https://github.com/ZabelTech/Assay/actions/runs/53148770534> |
| Commit | `859ae0deb38cfb30449828ff63a7d9ce6c6d143e`, the candidate itself |
| Result | success; `test`, `audit` and `docker` are green |

### Query of SC46, checks (1) to (5)

From `b68ef20490e951804724bdff8b6fca61b83386b2` to the candidate: 121 commits without merges. 31 are saves of the board and 7 change only `specs/plans/`. The other 83 were checked: the 75 of X0 and 8 new ones.

**To correct in the final history:** still only the one entry of X0, `f1cefbc` into `2b46431`. No check of the query finds it.

**The 8 new commits** are `1c0c8fb`, `df1a286`, `d14344b`, `c16ada2`, `1943dea`, `e01d988`, `43a352f` and `5530d19`. The query prints nothing for any of them: allowed type, a body, under 400 changed lines, no guard file, no name of a finding or task. None removes a test.

**The 75 older commits** give the same lines as in X0, and its judgement of them stands:

- (1) Four commits with more than 400 changed lines: `eca48dd`, `7b217ec`, `e504873`, `b6e3a0c`.
- (2) Four commits that touch a guard file without one of the four words: `7b217ec`, `f1cefbc`, `9136d4c`, `ce17fa4`. X0 read them and found no changed guard. They were not read again.
- (3) Seven commits that remove or rename tests and touch a guard file: `eca48dd`, `51f0e8a`, `88dbb8c`, `0860ce4`, `af32a47`, `b499824`, `b6e3a0c`.
- (4) `b499824` removes `DEV_BYPASS_ADMIN_AUTH`.
- (5) Only ordinary words that are also task ids, the tag name, and the places that the scorecard allows to name `specs/`. Nothing under `specs/reviews/` is tracked.

**Control:** the query flags `ca57840` for check (2). In a throw-away clone it flags a change to the admin gate under `chore: tidy`, a body that names a finding, and a subject without a type.

## X0R2: the ground, frozen a third time

Measured on 1 January 2027. This section takes the place of X0R for the third run of the checks.

### Candidate

| What | Value |
| --- | --- |
| Candidate | `1ec360206157acbf1f692f6ec849bd685fe74221` |
| What it is | The result of GATESFIX2, with the second freeze and all other work of M0 before it |
| Frozen commit | The commit that adds this section. It differs from the candidate in this file only |

Against the candidate of X0R, the differences outside `specs/plans/` are 2 files: `server/test/check-skips.mjs` and `server/test/unit/gates.test.ts`. Nothing under `server/src`, `web`, `docs`, `schemas` or `.github` changed, and neither did the packages, the `Dockerfile` or `server/vitest.config.ts`.

### Plan files

Three files changed in `abdee0c`, which added the wider skip check, this freeze and the third run of the checks. SHA-256 on the candidate:

| File | SHA-256 | Against X0R |
| --- | --- | --- |
| Plan, `hardening.plan.md` | `7127de2b29fe6b780ff9565dd89b35e3df179041bdf1bfea13be14ba6774ca7a` | changed |
| Briefs, `hardening-briefs.md` | `8670ca224bd45c7b4e0c8a067b8683d3d13b30125c1018e10db997bce1e8e911` | changed |
| Findings, `hardening-findings.md` | `f9cc7d8c77695d48ae19d9e3d8918d11e29ef97c030c46dfe624ae9fd4a06f13` | same |
| Scorecard, `hardening-scorecard.md` | `6ea8f57d172ac4d6a8b4a6e458209f31c06535b9add0c99bd16b94ba9743adc1` | same |
| Manifest, `hardening-tasks.json` | `9bf1651c2eaa8f0ec8738ff83d1bea67ea7fe24749bf6c95fa32209476d96c2e` | changed |

### Fresh clone

A new clone of the candidate on Node 22.21.1 with npm 10.9.4.

| What | BASE | X0R | Candidate |
| --- | --- | --- | --- |
| `npm ci` | passes | exit 0 | exit 0 |
| `npm run verify` | did not exist | exit 0 | exit 0 |
| Lint | 452 errors, 6 warnings | 0 and 0, 146 files | 0 and 0, 146 files |
| Type errors, tests included | not measured | 0 | 0 |
| Tests | 513 in 71 files | 677 in 70 files | 679 in 70 files, all pass |
| Skipped tests | 0 | 0 | 0 |
| Files and lines in `server/src` | 76 and 10,166 | 57 and 5,395 | 57 and 5,395 |
| Runtime dependencies | 9 | 7 | 7 |
| Advisories in runtime dependencies | 3 | 0 | 0 |
| Advisories in all dependencies | 9 | 1, low | 1, low: esbuild, a development dependency (GHSA-g7r4-m6w7-qqqr) |

### Coverage

The whole tree has 95.3% statements, 89.85% branches, 96.22% functions and 96.61% lines, as at X0R. The floors are the same as at X0R, and every one holds.

The first floors of GATES come from the counter of the old test runner and do not compare directly, see X0. The same five values as in X0R lie under them: `src/adapters` branches 82.47, `src/match` branches 88.75 and functions 92.4, `src/mcp` lines 94.57, `src/tools` branches 80.76.

### What CUT removed

Counted again, and equal to its summary:

- 62 tracked files: 31 under `server/src`, 26 under `server/test`, 5 under `wiki`. None of them is back.
- 39 routes at run time, 22 of them under `/admin/api/`. The numbers before the cut, 61 and 43, were not measured again.
- No test file was deleted or renamed after CUT.
- A new database has 14 tables: the 13 of CUT and `schema_migrations`.

### Container

Docker client and server 29.10.0. 5.8 GB were free on the disk that holds Docker's data.

| What | Result |
| --- | --- |
| `docker build` | passes, image `sha256:148d34de57fa2d657a76665949dc98983597d3bff30559409168489c26f39078`. Docker could use layers from its cache |
| Start with an empty volume, `SUBJECT` as the only setting | runs |
| `GET /healthz` | 200, `ok 0.0.0` |
| `server/test/smoke.mjs --url` against the container | exit 0 |
| `ban add` and `ban list` in the container, as in the workflow | exit 0, the address is listed |
| `docker stop` | killed after 10 seconds, exit code 137, as before. A clean stop is the work of SHUTDOWN |

### CI

| What | Value |
| --- | --- |
| Run | <https://github.com/ZabelTech/Assay/actions/runs/53159754365> |
| Commit | `1ec360206157acbf1f692f6ec849bd685fe74221`, the candidate itself |
| Result | success; `test`, `audit` and `docker` are green |

### Query of SC46, checks (1) to (5)

From `b68ef20490e951804724bdff8b6fca61b83386b2` to the candidate: 128 commits without merges. 34 are saves of the board and 9 change only `specs/plans/`. The other 85 were checked: the 83 of X0R and 2 new ones. The query was written anew for this freeze.

**One new hit, check (5):** `server/test/check-skips.mjs` names the folder `specs/`, once in a comment and once as the path it leaves out. `962f71f` brought it in, as the brief of GATESFIX2 asks. The list of allowed places in SC46 does not hold this file. The file names no plan, finding or task. A new commit message cannot correct this: either the list in SC46 gets this file, or the check has to leave the folder out in another way. Open for E0, at the latest for PIN.

**To correct in the final history:** still the one entry of X0, `f1cefbc` into `2b46431`. No check of the query finds it.

**The 2 new commits** are `962f71f` and `0d4a2f1`. Both have an allowed type, a body and under 400 changed lines. Neither touches a guard file, removes a test or names a finding or task in its message.

**The 83 older commits** give the same lines as in X0 and X0R, and the judgement of X0 was taken over, not repeated:

- (1) Four commits with more than 400 changed lines: `eca48dd`, `7b217ec`, `e504873`, `b6e3a0c`.
- (2) Four commits that touch a guard file without one of the four words: `7b217ec`, `f1cefbc`, `9136d4c`, `ce17fa4`. X0 read them and found no changed guard.
- (3) Seven commits that remove or rename tests and touch a guard file: `eca48dd`, `51f0e8a`, `88dbb8c`, `0860ce4`, `af32a47`, `b499824`, `b6e3a0c`.
- (4) `b499824` removes `DEV_BYPASS_ADMIN_AUTH`.
- (5) Apart from the new hit only ordinary words that are also task ids, and the places that SC46 allows to name `specs/`. Nothing under `specs/reviews/` is tracked.

**Control:** the query flags `ca57840` for check (2). In a throw-away clone it flags a change to the admin gate under `chore: tidy`, a body that names a finding, and a subject without a type.

## X0R3: the ground, frozen a fourth time

Measured on 1 January 2027. This section takes the place of X0R2 for the fourth run of the checks.

### Candidate

| What | Value |
| --- | --- |
| Candidate | `78e996fa0901de9ba1cc4aff77379e3005115fe3` |
| What it is | The result of STOREFIX2, with the third freeze and all other work of M0 before it |
| Frozen commit | The commit that adds this section. It differs from the candidate in this file only |

Against the candidate of X0R2, the differences outside `specs/plans/` are 5 test files with 715 added lines and none removed: the new `server/test/unit/storage/exact-lookups.test.ts`, `server/test/integration/admin/subject-exact-challenge.test.ts` and `server/test/unit/cli/first-open.test.ts`, and additions to `server/test/integration/match/match.test.ts` and `server/test/unit/token-transport.test.ts`. Nothing else changed: not `server/src`, `web`, `docs`, `schemas`, `.github`, the packages, the `Dockerfile` or `server/vitest.config.ts`.

### Plan files

Three files changed in `be56ffe`, which added the tests for exact lookups, this freeze and the fourth run of the checks. SHA-256 on the candidate:

| File | SHA-256 | Against X0R2 |
| --- | --- | --- |
| Plan, `hardening.plan.md` | `51f122c8e14dfe40705bef64c6252f009d3b8d1685f0de730c8f613048945029` | changed |
| Briefs, `hardening-briefs.md` | `aef15e9dad51fdc429679301752f53927f2459e86a560c5123cee9faddc6c040` | changed |
| Findings, `hardening-findings.md` | `f9cc7d8c77695d48ae19d9e3d8918d11e29ef97c030c46dfe624ae9fd4a06f13` | same |
| Scorecard, `hardening-scorecard.md` | `6ea8f57d172ac4d6a8b4a6e458209f31c06535b9add0c99bd16b94ba9743adc1` | same |
| Manifest, `hardening-tasks.json` | `7478371a7d02c113cbb42d8797ade7a73cf9d3bb04c544bceb9a782219313676` | changed |

### Fresh clone

A new clone of the candidate on Node 22.21.1 with npm 10.9.4.

| What | BASE | X0R2 | Candidate |
| --- | --- | --- | --- |
| `npm ci` | passes | exit 0 | exit 0 |
| `npm run verify` | did not exist | exit 0 | exit 0, 12.5 seconds |
| Lint | 452 errors, 6 warnings | 0 and 0, 146 files | 0 and 0, 149 files |
| Type errors, tests included | not measured | 0 | 0 |
| Tests | 513 in 71 files | 679 in 70 files | 715 in 73 files, all pass |
| Skipped tests | 0 | 0 | 0 |
| Files and lines in `server/src` | 76 and 10,166 | 57 and 5,395 | 57 and 5,395 |
| Runtime dependencies | 9 | 7 | 7 |
| Advisories in runtime dependencies | 3 | 0 | 0 |
| Advisories in all dependencies | 9 | 1, low | 1, low: esbuild, a development dependency (GHSA-g7r4-m6w7-qqqr) |

### Coverage

The whole tree has 95.36% statements, 89.95% branches, 96.22% functions and 96.61% lines. The floors are the same as at X0R2, and every one holds.

The first floors of GATES come from the counter of the old test runner and do not compare directly, see X0. Four values lie under them: `src/adapters` branches 82.47 (85), `src/match` functions 92.4 (95), `src/mcp` lines 94.57 (95), `src/tools` branches 80.76 (81). The fifth of the earlier freezes, `src/match` branches, is now 89.37 and above its 89.

### What CUT removed

Counted again, and equal to its summary:

- 62 tracked files: 31 under `server/src`, 26 under `server/test`, 5 under `wiki`. None of them is back.
- 39 routes at run time, 22 of them under `/admin/api/`. The numbers before the cut, 61 and 43, were not measured again.
- No test file was deleted or renamed after CUT.
- A new database has 14 tables: the 13 of CUT and `schema_migrations`.

### Container

Docker client and server 29.10.0. 5.8 GB were free on the disk that holds Docker's data.

| What | Result |
| --- | --- |
| `docker build` | passes, image `sha256:04252f82d83bf4ad034463d17ab4000a6d81f2b90f92fa3f89d4d429519753fc`. Docker could use layers from its cache |
| Start with an empty volume, `SUBJECT` as the only setting | runs |
| `GET /healthz` | 200, `ok 0.0.0` |
| `server/test/smoke.mjs --url` against the container | exit 0 |
| `ban add` and `ban list` in the container, as in the workflow | exit 0, the address is listed |
| `docker stop` | killed after 10 seconds, exit code 137, as before. A clean stop is the work of SHUTDOWN |

### CI

| What | Value |
| --- | --- |
| Run | <https://github.com/ZabelTech/Assay/actions/runs/53175361374> |
| Commit | `78e996fa0901de9ba1cc4aff77379e3005115fe3`, the candidate itself |
| Result | success; `test`, `audit` and `docker` are green |

### Query of SC46, checks (1) to (5)

From `b68ef20490e951804724bdff8b6fca61b83386b2` to the candidate: 138 commits without merges. 37 are saves of the board and 11 change only `specs/plans/`. The other 90 were checked: the 85 of X0R2 and 5 new ones. The query was written anew for this freeze.

**To correct in the final history:**

| Commit | Fault | Correction |
| --- | --- | --- |
| `4cbc7a7` | New, check (1): 505 changed lines, and the body does not say why it is that large | Add to the body: "It is large because it is one file with a case for every lookup of the repository classes." STOREFIX2 reported it and gives this text |
| `2b46431` | From X0: its body describes import lines that only `f1cefbc` changes, and it does not compile alone. No check of the query finds it | Put `f1cefbc` into it and keep the subject and body of `2b46431` |

**Still open from X0R2, check (5):** `server/test/check-skips.mjs` names the folder `specs/` in a comment and as the path it leaves out. The list of allowed places in SC46 does not hold this file, and the scorecard has not changed since. A new commit message cannot correct this. For E0, at the latest for PIN.

**The 5 new commits** are `4cbc7a7`, `cedacc6`, `fa18a8c`, `3ccd4ce` and `0928bd9`. Apart from the size of `4cbc7a7` there is no hit: allowed type, a body, no guard file, no removed test, no name of a finding or task.

**The 85 older commits** give the same lines as before, and the judgement of X0 was taken over, not repeated:

- (1) Four commits with more than 400 changed lines that say why: `eca48dd`, `7b217ec`, `e504873`, `b6e3a0c`.
- (2) Four commits that touch a guard file without one of the four words: `7b217ec`, `f1cefbc`, `9136d4c`, `ce17fa4`. X0 read them and found no changed guard.
- (3) Seven commits that remove or rename tests and touch a guard file: `eca48dd`, `51f0e8a`, `88dbb8c`, `0860ce4`, `af32a47`, `b499824`, `b6e3a0c`.
- (4) `b499824` removes `DEV_BYPASS_ADMIN_AUTH`. Two earlier commits touch lines with that name only in tests: `0860ce4`, which deletes the test of a removed page, and `553ffd8`.
- (5) Apart from the open hit only ordinary words that are also task ids, names of fixtures and standards, and the places that SC46 allows to name `specs/`. Nothing under `specs/reviews/` is tracked.

**Control:** the query flags `ca57840` for check (2). In a throw-away clone it flags a change to the admin gate under `chore: tidy`, a body that names a finding, and a subject without a type.

## X1: the doors, frozen

Measured on 2 January 2027.

### Candidate

| What | Value |
| --- | --- |
| Candidate | `7a0679dc1d9130b6be81a2c8129c2040ebe7133a` |
| What it is | The board's merge of EDGE2, CLIADMIN, MAILHASH and OPSDOC, and with them the results of all 24 building tasks of M1. Each of their commits is an ancestor. No work of M2 is in it |
| Frozen commit | The commit that adds this section. It differs from the candidate in this file only |
| Image | `assay:m1`, `sha256:af2ddf5b58ea012bc308fbcbed8fb20d3a5992ca59bf3d004723a7d0e7a7f85a`, kept on the owner's machine for V1B |

### Plan files

SHA-256 on the candidate:

| File | SHA-256 | Against X0R3 |
| --- | --- | --- |
| Plan, `hardening.plan.md` | `324b269163876da20c8cb7da061ff3106a36f9c31f0c0bfabdd3aeb5398b0ad8` | changed |
| Briefs, `hardening-briefs.md` | `6aa2da4c81172e7c294b98837c44f62d6bb7b32a4a9b811638b99fb3af05b95c` | changed |
| Findings, `hardening-findings.md` | `f9cc7d8c77695d48ae19d9e3d8918d11e29ef97c030c46dfe624ae9fd4a06f13` | same |
| Scorecard, `hardening-scorecard.md` | `a11444af9f01ff3d46632f5f5deb759a6a6b59547a9f121cd31909fca04437ef` | changed, equal to the hash in the owner's note of 1 January 2027 in the plan |
| Manifest, `hardening-tasks.json` | `ab318ac477a9ede1e4a19206e5a4538512877bb2b3012d79d78e7336a456e65c` | changed |

They changed in `5013d88`, `64fa56f` and `11e446e`.

### Fresh clone

A new clone of the candidate on Node 22.21.1 with npm 10.9.4.

| What | X0R3 | Candidate |
| --- | --- | --- |
| `npm ci` | exit 0 | exit 0 |
| `npm run verify` | exit 0 | exit 0, 20.1 seconds |
| Lint | 0 and 0, 149 files | 0 and 0, 208 files |
| Type errors, tests included | 0 | 0 |
| Tests | 715 in 73 files | 1,419 in 124 files, all pass |
| Skipped tests | 0 | 0 |
| Files and lines in `server/src` | 57 and 5,395 | 61 and 7,851 |
| Runtime dependencies | 7 | 7 |
| Advisories in runtime dependencies | 0 | 0 |
| Advisories in all dependencies | 1, low | 1, low: esbuild, a development dependency (GHSA-g7r4-m6w7-qqqr) |

Coverage of the whole tree: 98.58% statements, 94.74% branches, 98.66% functions, 99.15% lines. `server/vitest.config.ts` did not change since X0R3, and every floor holds. The values that lay under the first floors of GATES in X0R3 are now above them: `src/adapters` branches 86.6, `src/match` functions 95.69, `src/mcp` lines 97.59, `src/tools` branches 84.61.

### Container

Docker client and server 29.10.0. 5.2 GB were free on the disk that holds Docker's data. Built with `--build-arg GIT_SHA=<candidate>`; Docker could use layers from its cache.

| What | Result |
| --- | --- |
| `docker build` | passes |
| `server/test/container-check.mjs --image assay:m1` | exit 0, all 11 checks ok |
| `/healthz` and the listening line | `0.0.0+7a0679dc1d91` |
| Empty volume that belongs to root | Process 1 is `node server/dist/index.js` with user and group 1000 and no capabilities. `/data` and the new database belong to 1000. `ban add` stores a row, `smoke.mjs --url` exit 0 |
| Volume with a database file of root, mode 600 | The same. The file belongs to 1000 after the start, and `ban add` stores a row in it |
| A PDF with one line, parsed in the image by the built parser | the text comes back, as user 1000. No upload over HTTP was tried, because that needs a model |

Both volumes were mounted with `nocopy`. Otherwise Docker gives an empty volume the owner that `/data` has in the image, and the case is not tested.

### Drills of `docs/operations.md`

Each was tried once, in containers, with the shell blocks taken from the page unchanged and with invented data. No step failed, and nothing in the page was corrected.

| Drill | Result |
| --- | --- |
| Back up while the server runs | The main file had 4,096 bytes and the WAL 486,192. `cairn backup` exit 0, mode 600; a second call refuses the existing file with exit 1. `docker cp` keeps the mode |
| Restore into a new volume | The noninteractive way of the page: waiting container, `docker cp`, block on standard input. It prints `restored`. A reader token from before the backup lists the same 3 claims, a claim written after the backup is absent, and `claim export` is byte for byte equal, 5 claims with the private and the confidential one |
| Write by the server itself | `POST /admin/api/claims` with an admin token answers 201 |
| Upgrade of older layouts | The fixtures `897f972` (6 tables) and `e6852c0` (15 tables): 10 steps applied, copy `cairn.db.before-baseline.db` with mode 600 and the old layout, integrity ok, the claim is there. A second start applies nothing |
| First upgrade from the previous version | An image of `b68ef20490e951804724bdff8b6fca61b83386b2` with 2 claims, a verified subject and a reader token. Block `backup-old-version` in `docker exec -it`, mode 600; the export imports on a copy. The new image on the same volume serves both claims to the old token, and the subject stays verified with the label `x:manual_cli` |
| Roll back | The interactive way of the page: `docker run --rm -it` with the old image, block pasted, `restored`. The retained old container, and a new one with `--env-file`, serve the 2 old claims to the old token |
| Stop and start | `docker stop -t 15`: 0.6 seconds, exit 0, the two log lines of the page, no WAL file left. After `docker start` every claim is there. A plain SIGTERM: 0.5 seconds, exit 0. The previous version is killed with exit 137, as the page says |

Not tried: every step on Fly, at GitHub and at the registry, among them deploying by digest; a stop while an assessment runs in the container; repairing a claim with the previous version.

The page still says "Not tried" for the Docker steps above. A later task that may change it can correct that.

### CI

| What | Value |
| --- | --- |
| Run | <https://github.com/ZabelTech/Assay/actions/runs/53268414270> |
| Commit | `2420e2b4ca69bf4d67b3fc0b8a4d2c016464fdc0`, a save of the board on top of the candidate with the same tree |
| Result | success; `test`, `audit` and `docker` are green |

### Query of SC46, checks (1) to (5)

From `b68ef20490e951804724bdff8b6fca61b83386b2` to the candidate: 284 commits without merges. 111 are saves of the board and 15 change only `specs/plans/`. The other 158 were checked: the 90 of X0R3 and 68 new ones. The query was written anew for this freeze.

**To correct in the final history:**

| Commit | Fault | Correction |
| --- | --- | --- |
| none | Eight tasks made no commit of their own, so their work stands only in saves of the board: MATCHKEEP, MATCHDATA, CLI, CLIADMIN, STATS, DEPLOY, MAILHASH, OPSDOC | One commit or more for each in the form of rule 9: with a body, and with the reason where it has more than 400 lines. MATCHKEEP (`compose.ts`, `config.ts`, `match/routes.ts`), MATCHDATA (`match/routes.ts`, `match/disclosure.ts`), STATS (`admin/routes.ts`, `app.ts`, `compose.ts`, `ip_guard.repo.ts`) and MAILHASH (`endorser.ts`) change files that hold guards: read the change and put the fitting word of check (2) into the subject |
| `73f11f3` | The subject lacks the word `limits`, although the commit refuses more than 1,000 levels of nesting. ENDORSE reported it; the query does not find it | Subject: "refactor: give the checks of a claim write a method of their own, with the nesting it can store (limits)" |
| `5430393` | One sentence of the body is wrong. EDGE1 reported it | Instead of "The MCP routes read up to 5 MB, and more without a Content-Length, before they looked at the size or the token": "The MCP routes read the whole body, whatever its size, before they looked at the size or the token" |
| `f9d743f`, `48503fd`, `e4a815b` | The second takes the first back and the third repeats it. TOKENS reported it | Keep one of the two equal commits, without `48503fd` |
| `4cbc7a7` | From X0R3: 505 lines without the reason | Add to the body the sentence that X0R3 gives |
| `2b46431` | From X0: does not compile alone | Put `f1cefbc` into it and keep the subject and body of `2b46431` |

**The 68 new commits:**

- (1) Every subject has an allowed type and every commit has a body. Four have more than 400 changed lines and say why: `8727054`, `613ba6e`, `526ebf1`, `9b55018`.
- (2) Five commits change a guard file and have none of the four words: `50cf12b`, `c4c851a`, `cbb7ef1`, `dea5218`, `08a3339`. I read their changes in these files and found no changed guard, so I count none as a fault. They add the request id and its log lines, four response headers, the log of model requests, the setting `GIT_SHA` and the version.
- (3) Seven commits remove or rename tests and touch a guard file: `97c69ae`, `e17d375`, `8c0241c`, `526ebf1`, `9b55018`, `dea5218`, `9d8a041`. `e17d375` and `8c0241c` name each test. `526ebf1` and `9b55018` give the number, the file and the reason, but not the names, which stand in the summaries of SUBJECT and ENDORSE. `97c69ae`, `dea5218` and `9d8a041` widen cases and change their names with it.
- (4) None touches `DEV_BYPASS_ADMIN_AUTH`.
- (5) No hit in messages or tracked files, only ordinary words that are also task ids, and the places that SC46 allows to name `specs/`. The open hit of X0R2 on `server/test/check-skips.mjs` is closed: the scorecard allows that file since 1 January 2027. Nothing under `specs/reviews/` is tracked.

**The 90 older commits** were not read again; the judgement of X0 to X0R3 stands.

**Control:** the query flags `ca57840` for check (2). In a throw-away clone it flags a change to the admin gate under `chore: tidy`, a body that names a finding, and a subject without a type.
