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
