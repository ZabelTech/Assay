# Assay hardening roadmap

Roadmap of 31 December 2026. Nothing is built yet. It runs on the owner's task board, see [Start](#start).

Assay is a server that holds one person's career entries and answers questions about them to AI agents over the protocol MCP. It also has a page where recruiters can compare a job with the profile. AI coding sessions carry out this roadmap: a task board hands out the tasks, workers in containers build them, checkers test the result, and the owner's own sessions freeze and decide. The owner merges and deploys.

**In short:** a review of the code on 30 December 2026 led to the 170 findings that this roadmap closes in 72 tasks. It first removes what the server cannot defend, about half of the source. Then it gives every kind of input one checked way in, and proves each fix with a test that fails without it. Sessions that built nothing check the result three times on a frozen commit. The owner has answered the main decisions. The server is not in real use yet, and this text describes open faults: do not run this version for real profiles before the roadmap is done.

**Reading guide:** the owner reads this file up to [Start](#start), above all [Owner steps](#owner-steps). A session of a task gets its brief from [the briefs file](hardening-briefs.md), the [rules](#rules-for-every-task) and the rows it needs from the board. A builder also reads the [Facts](hardening-briefs.md#facts) and the sections of [the findings file](hardening-findings.md) that its brief names. A checker reads what its brief names, and no test of a builder before its own checks are written. [Lead tasks](hardening-briefs.md#lead-tasks) are done in sessions that the owner opens.

## Goal and baseline

An experienced engineer who reads this repository for the first time finds no major fault, and can check every claim of quality with a command.

- **Measured by:** the [scorecard](#scorecard). Every Must row passes on one frozen commit, with a control that fails, checked by a session that did not build the thing. See also [After the run](#after-the-run).
- **Source:** a review of the working tree described under Baseline. The review itself is not published. Its points are the findings here, each traced against the code again, see [Findings](#findings). A **private companion** to this roadmap, `specs/reviews/hardening-private.md` in the owner's checkout, holds what belongs to that review. No session of the board opens it. V3E and EXIT ask the owner for a second session that does. Git does not track it.
- **Baseline:** branch `claude/nifty-einstein-dsbag1` at `b68ef20490e951804724bdff8b6fca61b83386b2`. Its last five commits hold seven reviewed fixes from 30 December. Commits that change only `specs/plans/` hold this roadmap and do not count. On this tree 71 test files with 513 tests pass on Node 22, the build passes, the linter reports 452 errors outside `specs/`, the type check with tests reports 1 error, and `npm audit` reports 9 advisories, 3 of them in runtime dependencies. `server/src` holds 10,166 lines.
- **Branch:** `claude/nifty-einstein-dsbag1` is the base branch of the board's project. It stays as it is until PIN, except for commits that change only `specs/plans/`. Meanwhile the work lives on the branches `task/...` that the board pushes. PIN builds one clean history from them and pushes it to the work branch. Nobody writes to `main`. The owner opens the pull requests.
- **Execution:** the task board of the skills `publish-plan` and `supervise-task`. After sending, the board is the only place that knows the state. This plan is the authority for scope, the [manifest](hardening-tasks.json) for order, settings and paths. Do not run it with `orchestrate-plan` at the same time.
- **Readers of the result:** the owner, who maintains the repository alone, and a reviewer who has never seen it.
- **Assumptions:** the [decisions](#decisions) stand as the owner answered them. One installation serves one candidate. Fly.io stays the place of deployment. No worker deploys, sends mail or calls a paid model, and only the board and the lead tasks push.

Left out of this roadmap, with the reason:

| Left out | Why |
| --- | --- |
| Hardening the server-side intake path, the Codex engines, the wiki and the handle routes | DEC1 removes them and keeps them under a tag. The deployed image cannot run the Codex engine, and the candidate's entries come in through the skill and the CLI. Hardening instead of removing would add about 15 to 20 working days by the estimates of the sessions that traced them: 6 to 8 for the intake path, 5 to 6 or more for the Codex engines, about 4 for the wiki |
| A candidate admin frontend and live progress over SSE, issues 22 and 21 | New features. This roadmap repairs what exists |
| Several candidates on one server | DEC17. The spec and the data model are built for one |
| Signatures, DIDs and the other mechanisms the spec defers | The spec defers them with reasons |
| The MCP SDK as the server's transport | DEC3. The hand-written layer is small and is brought to conformance. The SDK serves as a real client in a test |
| A browser run and a screen reader pass of the recruiter page | No worker can do either. PAGE tests the script and reports both as open for the owner |
| Review by a second person | The owner reviews the pull requests alone. Nobody outside the project is asked |
| Running the service over months | The run cannot show it. See [What the run cannot show](#what-the-run-cannot-show) |
| Another licence | The owner keeps WTFPL |

## Findings

The points of the review were grouped into 18 themes. One session per theme traced each against the working tree: it read the code, ran the reproductions it could run on a private copy, and proposed a fix that closes the class of fault, with a test that fails today. A second session per theme, which owed the first nothing, repeated the reproductions and attacked the fixes and their tests. A last session looked at the notes no theme had claimed.

- **Result:** 170 findings: 23 major, 82 moderate, 65 minor. 44 of them were added by the second sessions and the sweep. None was rejected. 166 are open on the baseline. The seven fixes of 30 December close a part of 4: adminauth-A2, config-1, matchres-1, ops-5.
- **Corrections:** the second sessions corrected almost every finding in some detail, most often a test that would have passed without the behaviour. The corrected version is the one in the register. Each entry says what changed.
- **Register:** [hardening-findings.md](hardening-findings.md) holds one section per finding with what is wrong, the evidence, the fix, the proof and the tasks. Priority follows severity: major first within a milestone. Where a dependency forces another order, the dependency wins.

| Theme | Findings | Major | Moderate | Minor | Tasks |
| --- | --- | --- | --- | --- | --- |
| [Scope: the older intake path](hardening-findings.md#scope-the-older-intake-path) | 14 | 1 | 8 | 5 | CV, CUT, CONFIG, CLAIMS |
| [Codex CLI engines and the CV page](hardening-findings.md#codex-cli-engines-and-the-cv-page) | 11 | 2 | 7 | 2 | CV, CUT |
| [Wiki](hardening-findings.md#wiki) | 11 | 0 | 5 | 6 | CV, CUT, OPSDOC |
| [Wiring and start-up](hardening-findings.md#wiring-and-start-up) | 7 | 2 | 2 | 3 | CUT, GATES, COMPOSE, PLUMB, CONFIG, E1, QUERY |
| [Process and repository hygiene](hardening-findings.md#process-and-repository-hygiene) | 8 | 2 | 2 | 4 | BASE, ADR, GATES, VERSION, CONTAINER, DEPLOY, OPSDOC, E1, REF, README, EXIT |
| [Tests that can fail](hardening-findings.md#tests-that-can-fail) | 7 | 0 | 5 | 2 | CUT, LINT, GATES, DEPS, STORE, CLAIMS, CLAIMDB, EDGE1, EDGE2, MATCHIN, CLI, E1, DISC, PAGETEST, PAGE, TESTS, FAULTS |
| [Settings and fail-loud behaviour](hardening-findings.md#settings-and-fail-loud-behaviour) | 9 | 0 | 3 | 6 | CUT, ERRORS, CONFIG, SUBJECT, ENDORSE, EDGE2, CLI |
| [Request limits at the edge](hardening-findings.md#request-limits-at-the-edge) | 10 | 3 | 4 | 3 | CONFIG, ADMIN, AUDITPAGE, EDGE1, EDGE2, FORWARD, MATCHRES, OPSDOC, IDENT |
| [MCP protocol and error handling](hardening-findings.md#mcp-protocol-and-error-handling) | 8 | 0 | 6 | 2 | DEPS, COMPOSE, ERRORS, PLUMB, TOKENS, SUBJECT, ENDORSE, EDGE1, EDGE2, MCP, IDENT, SPECAPI |
| [The query_career tool](hardening-findings.md#the-query_career-tool) | 9 | 0 | 4 | 5 | IDENT, QUERY, ANSWER, EVAL, SPEC, SPECAPI, README |
| [Admin access](hardening-findings.md#admin-access) | 9 | 1 | 6 | 2 | CV, CUT, CONFIG, ADMIN, AUDIT, AUDITPAGE, TOKENS, CLAIMS, CLI, CLIADMIN |
| [Claim rules and visibility](hardening-findings.md#claim-rules-and-visibility) | 8 | 1 | 5 | 2 | CUT, TOKENS, CLAIMS, CLAIMDB, ENDORSE, CLI, DISC |
| [Verification by mail](hardening-findings.md#verification-by-mail) | 11 | 1 | 6 | 4 | CUT, PLUMB, ADDRESS, SUBJECT, ENDORSE, MATCHDATA, CLI, SPEC, README |
| [Recruiter page: resources](hardening-findings.md#recruiter-page-resources) | 8 | 4 | 3 | 1 | MATCHIN, MATCHRES, MATCHKEEP |
| [Recruiter page: stored data](hardening-findings.md#recruiter-page-stored-data) | 9 | 4 | 3 | 2 | EDGE1, MATCHKEEP, MATCHDATA, CLIADMIN, DISC, README |
| [Recruiter page: what a model may reveal](hardening-findings.md#recruiter-page-what-a-model-may-reveal) | 11 | 0 | 4 | 7 | CLAIMS, MATCHIN, MATCHDATA, TONE, DISC, EVAL |
| [Operations](hardening-findings.md#operations) | 6 | 1 | 4 | 1 | BASE, GATES, DEPS, MIG, EDGE1, MATCHRES, SHUTDOWN, VERSION, CONTAINER, STATS, CLI, OPSDOC, MCP, README |
| [Documentation and spec](hardening-findings.md#documentation-and-spec) | 9 | 1 | 5 | 3 | CUT, ERRORS, CONFIG, ENDORSE, CLI, CAREER, SPEC, SPECAPI, ADMINREF, REF, README |
| [Notes no theme had claimed](hardening-findings.md#notes-no-theme-had-claimed) | 5 | 0 | 0 | 5 | MIG, MATCHIN, PAGE |

### Decisions

The owner answered the main decisions on 31 December 2026, and the plan builds these answers. A change during the run costs a repeat of the tasks named in the last column.

A star marks a decision that changes what a user or the owner sees. The others are technical and are listed so that the owner can object.

| ID | Built into the plan | Why | Other options and their cost | A change touches |
| --- | --- | --- | --- | --- |
| DEC1 | ★ Scope cut. Removed from the branch and kept under the tag `full-scope-2026-12`: the server-side intake path (import pipeline, corpus, drafts, conflicts, evidence upload and store, source adapters, structurer, verifier, the OAuth and web-search stand-ins, the page `/app`), the Codex CLI engines, the whole wiki and the handle routes. The page `/cv` stays with its built-in composer, which needs no model: it loses the wiki context and the research switch, and its faults are fixed (CV). What stays besides: the MCP read path, claims, tokens, subject verification, endorsements, the admin HTTP API, the CLI and the recruiter page | The documented way to fill a profile, the skill and the CLI, uses none of the removed parts, and the shipped image cannot run the Codex engine. Hardening them would cost weeks for code nobody depends on. That `/cv` stays is the owner's choice. The consequence: the page has to be repaired before it can ship, and it is one more surface behind the admin token. | (a) Remove `/cv` too: one task less. (b) Keep the code switched off behind one setting: saves no work, because every finding stays in code that still ships. (c) Harden everything: about 15 to 20 working days by the estimates of the sessions that traced them: 6 to 8 for the intake path, 5 to 6 or more for the Codex engines, about 4 for the wiki | CV, CUT, and every later brief, because all of them count routes, settings and tests after the cut |
| DEC2 | ★ A model writes the answer of `query_career`, for every caller, within a daily total. The answer is one derived claim that names the stored claims it rests on, next to those claims, as spec section 7.3 provides. The model gets only claims this caller may see, and code checks every id it cites. Without a model key, over the total, after a timeout or without a valid citation the tool answers with a keyword search, and the result says so. QUERY builds the search first, with a floor of 15 of 20 wanted claims on 18 ordinary recruiter questions; ANSWER puts the model on top | The owner's choice. The consequence: a second public path to a model. It needs a daily total, a deadline and a rule in the specification that claim text is data and never an instruction. | (a) Keyword search only: no model call and no bill, but no answer drawn from several claims. (b) A model picks claim ids and writes no text: about a day less | QUERY, ANSWER, EVAL, SPEC, SPECAPI, README |
| DEC3 | The MCP layer stays hand-written and is brought to conformance. The official SDK becomes a development dependency and is used as a real client in one test | The surface is five methods plus `ping`, without state. The SDK would not take over the parts that matter here: the error boundary, the request id, the token gate and the rule for GET stay own code either way. | Move the transport to the SDK: rewrites `server/src/mcp/transport.ts` and most of its tests, and ties the zod version to the SDK's range | MCP, DEPS, PLUMB |
| DEC4 | ★ Highscore: an entry is published at once, as today. The page says so before a visitor sends anything. The candidate can list, read and remove entries with the CLI, an entry ends with the storage period of DEC5, and it disappears while a claim it used is gone or less visible | The owner's choice. The consequence: what a stranger submits, a company name for example, is public before the candidate has read it, until the candidate removes it or the storage period ends. The page says so before somebody submits. | (a) Publish only after the candidate approved the entry: nothing unread is public, at the price of a step per entry. (b) Ranking only, no entry can be opened | MATCHDATA, CLIADMIN, PAGE |
| DEC5 | ★ Strangers' submissions: no PDF file is stored, only the text that was evaluated. A failed run keeps nothing. Everything is deleted after `MATCH_RETENTION_DAYS`, default 90, minimum 1 | The file would be stored only to be shown again, and nobody checks its visible pages. One period for everything is one rule that can be told to the person who submits. The number 90 was chosen, not derived. | (a) Keep the file and serve it in pieces: more code and a second copy of other people's personal data. (b) Keep the entries of the highscore until the candidate removes them and let only the rest expire: one more condition | MATCHKEEP, MATCHDATA |
| DEC6 | ★ On the anonymous recruiter page a `permissioned` claim is treated like a `confidential` one: the scoring call reads it in full, and text for the visitor may use only the wording the candidate approved. Without a wording the claim counts for the score and nothing of it is said. The 8-word quote check and its retry go. Endorsements are stored as `permissioned`, so they count for the score at once | Code decides what a visitor may read, not an instruction to a model: the calls that write for the visitor never get the hidden text. That `permissioned` counts on the page is the owner's choice. The consequence: on the page `permissioned` and `confidential` do the same and differ only over MCP, where a token can open the first and nothing opens the second. | (a) Leave `permissioned` claims out of the page: simpler, but a new profile, whose entries start at this level, would be assessed without evidence. (b) Keep the paraphrase by the model and document it: closes no finding. (c) Paraphrase only for visitors with a token: a new feature | DISC, EVAL, CLAIMS, SPEC, README |
| DEC7 | ★ The page says in plain words that the tone of the text follows the score. The line `"spin": null` goes from the page and from the preview image | The friendlier tone is a documented and tested feature. What was wrong is that visitors were not told. | Remove the friendlier tone above 66 points instead, so that the old line becomes true | TONE, PAGE |
| DEC8 | ★ An evaluation with a real model exists as `npm run eval:paid`; `npm run eval` checks the harness with a stub model and spends nothing. One paid run costs about 150 model calls. Its result file is committed, and a log keeps every paid run, failed ones included. Workers build and prove it with a stub model. Only the owner starts a paid run | No API key lies in CI and no pull request costs money, and still no prompt can change unnoticed. | Also a workflow on GitHub that the owner starts by hand, with the API key as a secret: a little more work, and a secret in the repository settings | EVAL |
| DEC9 | ★ Model spend has a daily total across all visitors: 50 assessments, 250 follow-up questions and 250 answers of `query_career` a day by default, each a setting. The plan's worst case is 4,200 model requests a day, retries included, of which 1,400 can finish. O5 measures the real tokens per assessment. Set a spend limit at the provider as well | A limit per address does not bound the whole bill, a total does. The price is that one network can use up a day. Why these numbers: plenty for one candidate, and a lower worst-case bill now that strangers can use one more paid feature. | Other numbers. No total at all leaves the spend bounded per address only | MATCHRES, ANSWER |
| DEC10 | Without mail settings the server sends no mail: the routes that need mail answer 503 and the start log says that mail is off. Tests pass a capturing mailer explicitly | It is how the server already treats a missing model key, the documented installations keep starting, and the API no longer reports a mail it did not send. | Refuse to start without mail settings: every installation then needs a mail account, also one that never verifies anything | CONFIG, SUBJECT, ENDORSE |
| DEC11 | ★ Mail links never act on GET or HEAD. GET shows a page, POST completes. Subject links expire after 24 hours, endorsement links after 30 days, and a newer link replaces an older one. The typed-code method `code_return` is removed | Mail scanners and link previews open links with GET, so a GET must not act. A link in an old mailbox must not be able to create an attestation for ever. Nothing in the repository uses the typed code. | Other lifetimes. Keeping endorsement links valid for ever, as issue 7 records, leaves a mailbox archive as a standing way to create endorsements | SUBJECT, ENDORSE, SPEC |
| DEC12 | `cairn subject verify` stays as a shortcut for the operator's first start. It is labelled `x:manual_cli`, and the label is visible through the admin API | On a self-hosted server the operator controls the database, so a mail challenge proves nothing more. An honest label costs little. Mail set up before the first start would cost every new operator. | Require the real mail challenge and keep the shortcut behind `--force`: depends on mail being set up before the first start | SUBJECT, CLI, SPEC |
| DEC13 | ★ No automatic bans. The threshold, its two settings and the stored violations go. Daily limits and the MCP rate limit stay and answer 429 or `rate_limited`. A ban set by hand with the CLI stays and blocks anonymous POST requests only, never a token holder, the admin API or a verification link. MCP calls without a token write no audit row; the recruiter page writes one row per finished assessment and per answered question. `audit_log` keeps the newest 100,000 rows | A request over the limit is refused before any model call, so a ban saves little, and it can lock out people who share an address. A caller without a token can receive no permissioned data, which is what the spec asks to log. A bound on the number of rows holds at any rate of calls. | Keep automatic bans, narrowed to anonymous POST requests, with a rule that never bans a shared address: about half a day more. It rests on an assumption about the addresses Fly and Docker present that nobody could test, and it saves little, since a request over the limit is already refused before any model call | CONFIG, EDGE2, CLI, OPSDOC |
| DEC14 | ★ The admin token expires 90 days after creation and can be shown without its secret, rotated and revoked with the CLI. `DEV_BYPASS_ADMIN_AUTH` is removed | A token without an end stays dangerous after a leak. Without the bypass no condition around it can be wrong. | Another lifetime. Keeping the bypass behind guards costs about half a day and six tests for a switch that only pages on the operator's own machine used; of these `/cv` stays and asks for the admin token | TOKENS, CLIADMIN, CONFIG |
| DEC15 | ★ Reader tokens live at most 365 days, in the API and in the CLI, from one rule. This answers issue 14 | Two interfaces that issue the same token need one rule. The API already had this one. | No upper limit in the CLI: the two interfaces then keep different rules | TOKENS, CLI |
| DEC16 | Protocol errors use the JSON-RPC standard codes -32700, -32600, -32601 and -32603. A fault of the server is never reported as the caller's mistake. The Cairn codes keep their numbers | A client has to tell its own mistake from a fault of the server, and the base protocol fixes the codes for that. | None worth offering: the present behaviour contradicts the base protocol | ERRORS, MCP, SPECAPI |
| DEC17 | ★ The server is single-tenant: one candidate per installation. The documents say so | The spec and the data model are built for one subject per server. | Several candidates per server: a different data model and its own roadmap | ADR, README, SPEC |
| DEC18 | The spec is brought in step with the server: token-required mode is a conforming way to run, the JSON-LD context is informative in version 0, `subject` stays on every claim with a privacy note, and the fourth visibility level is described as local to this server | The deployment relies on the behaviour the old text did not describe, and an implementer can only build from a text that matches a server. | Change the server to the old spec text instead: removes behaviour the deployment relies on | SPEC |
| DEC19 | ★ The admin HTTP API is a supported interface. It gets a reference with one row per route and the four flows as commands, and a test compares the reference with the route list in both directions | Verification by mail and endorsements can be started only through this API. Without a reference nobody can use them. | Declare it internal with one README paragraph: two hours instead of half a day, but verification by mail and endorsements then have no documented entry | ADMINREF, README |
| DEC20 | ★ `cairn career export` writes the career object of spec section 5. `cairn claim export` and `claim import` keep the list of claims for backups, and a test proves the round trip. The object is exported, not served | The owner's choice. The consequence: two formats with two purposes. The career object is for others to read. It cannot carry private and confidential claims, so it is no backup; the list can, and the documented publishing flow reads it. | (a) Describe the object and export nothing: one small task less, but section 5 then has no implementation. (b) Make it the format of export and import: changes the file format of the publishing flow, and the object cannot carry private and confidential claims | CAREER, SPEC, README |
| DEC21 | The score thresholds 66 and 33 are product constants pinned by tests | Nothing asks for them as settings. | Settings: nothing asks for them | TONE |
| DEC22 | The container starts as root only to make `/data` writable for the user `node`, then drops to that user | The quick start mounts a host folder that Docker creates as root. A `chown` that somebody forgets would end every first start in a crash loop. | A plain `USER node` and a documented one-time `chown`: simpler, but the README's quick start mounts a host folder that Docker creates as root, so the first start would fail | CONTAINER, OPSDOC |
| DEC23 | Schema changes are named migration steps. An old database is never emptied: the tables of removed features stay in place and are no longer read | Deleting tables would destroy data and would leave no lossless way back to the version before. | Drop the unused tables as the first step: destroys data and makes the way back to the previous image lossy | MIG and every task that adds a step |
| DEC24 | Lint reaches zero. Two rules, `noNonNullAssertion` and `noExplicitAny`, are off for files under `server/test` only, with the reason in a decision record. Nothing else is switched off, and no suppression comment stands without its reason on the same line | Tests assert on parsed JSON bodies and on rows they have just created. There the two rules ask for a day of edits that change no behaviour. | Fix all 230 places in the tests by hand: about a day of edits that change no behaviour | LINT, GATES |
| DEC25 | ★ Decision records live in `docs/decisions/`. This roadmap is tracked in `specs/plans/`, on the work branch from the start and on the default branch when the work is done. The review it answers stays outside the repository | The server is not in real use yet, so open faults that the working papers describe are no danger. | Publish the roadmap only after the run: nobody could read about open faults meanwhile. The server is not in real use yet | BASE, ADR, EXIT |
| DEC26 | Workers never deploy, send mail or call a paid model. The task board pushes their branches while they work. PIN pushes one clean history to the work branch after the owner's yes. The owner opens pull requests, sets the branch rule and approves deployments | These steps change the live server, are public statements of the owner or cost money. A push shows unfinished work and lets the checks of CI run on it. That it is allowed from the start is the owner's choice. | Push finished tasks to the work branch as they are built: every later task would start from another state, and the saves of the board would stand in the history | All lead tasks |
| DEC27 | Every task proves its control with a planted fault and reports it. At the end FAULTS commits one short list of the faults that guard access, visibility, disclosure, limits and stored data, with a small runner, and CI runs it | A test that cannot fail looks like one that passes. Without a kept list nothing replays the faults later, and with a list per change the search texts break. | (a) No committed list: the checks V1C and V3E still plant fresh faults, but nothing replays them later. (b) A list per task: search texts sit in lines that eight later tasks change, and a later task may not edit an earlier task's list | FAULTS, V3E |
| DEC28 | ★ The recruiter page is recorded as a demonstration of what a reader of the protocol can build. The protocol and its reference server stay the product. Reason: the protocol is what others can build on, and the page is the one part a visitor can try without a client.  | Others can build on the protocol. The page is the one part a visitor can try without a client. The repository does not record why the page was built when it was: say that in the Context. | Record the page as the main direction: README and manifesto then lead with it, and the spec becomes its foundation instead of the product | ADR, README |
| DEC29 | ★ The documents say what exists: a demo at `assay-demo.fly.dev`, which moves to `assay.bot` with the final release while the old address forwards. Hosting for other candidates is described as planned | The demo runs, as the owner states. No hosted service for others exists. | Leave the hosted service out of the documents | FORWARD, README |
| DEC30 | ★ `SECURITY.md` names GitHub's private vulnerability reporting as the channel and no mail address. The owner switches that feature on, see [Owner steps](#owner-steps). Reason: a report stays out of the public issues, and no personal address has to be published | A report stays out of the public issues, and no personal address has to be published. | A mail address of the owner's choice | REF |
| DEC31 | `jsdom` is a development dependency, so that the script of the page is tested against the real page | Focus, labels, polling and the display of hostile text can be tested only against the real page and its script. | `happy-dom` (lighter, less complete), a real browser through Playwright (heavier, needs a browser download in CI), or no test of browser code | PAGETEST, PAGE |
| DEC32 | ★ The page asks for a result every 2.5 seconds for 2 minutes, then every 10 seconds, and stops after 10 minutes with a sentence that says how to come back | A normal assessment appears as fast as before, and a page left open no longer asks without end: at most 97 requests instead of 241 in 10 minutes. | Other intervals. A push channel instead of polling is issue 21 and left out | PAGE |
| DEC33 | ★ The operator gets numbers: `GET /admin/api/stats`, behind the admin gate and read only, returns uptime, version, requests by status class, model calls and tokens since the start, today's totals against their limits, stored submissions and the size of the database. No library and no exporter | Without numbers the operator has to count log lines to see that the server fails, what the model costs or that the database is full. | (a) Log lines only: one task less, and the operator counts by hand. (b) A Prometheus endpoint: only useful with a scraper, and none is planned | STATS, OPSDOC, ADMINREF |
| DEC34 | ★ The claims table refuses what the code does not know: a migration step rebuilds it with constraints on visibility and attestation level and on the agreement of the columns with the stored body. If a stored row breaks a rule, the step changes nothing, the start is refused and the message names the claim ids | A write that goes past the code, or a row from before the rule, would otherwise stay unnoticed. | No constraint: the validated write path is then the only guard, and a hand-written SQL statement can still store an unknown level. One small task less | CLAIMDB, OPSDOC |
| DEC35 | ★ Rows of mail links, which hold names and addresses of third persons, are deleted 30 days after they were completed, replaced or expired, so an unanswered endorsement request is gone after 60 days at the latest. An endorsement that became a claim stays | The rows hold personal data of third persons that nobody needs later. The 30 days leave the operator something to look at when an endorser asks. | Another period, or keeping them for ever as today | SUBJECT, ENDORSE |
| DEC36 | ★ After a merge to the default branch GitHub prepares the deployment of the image that CI built and tested, by digest, and waits. The owner approves it with one click. The first upgrade is done by hand. The Fly token can deploy this one app only and is readable only by that step | The owner's choice. The consequence: a credential for the server is stored at GitHub. It is limited to one app, no pull request run can reach it, and nothing runs with it before the owner has approved. The image that runs is the one that was tested. | Every deployment by hand with the command in `docs/operations.md`: no token at GitHub, one more manual step each time | DEPLOY, CONTAINER, OPSDOC, EXIT |
| DEC37 | ★ An endorser is told who may see the text: mail and confirmation page say that the candidate may show the endorsement, with name and mail domain, to people with a token or publicly, and that an AI service may read it, because it counts for the score of the recruiter page (DEC6). The present page shows only the text | A named person's words should not become public without that person having been told. | (a) Say nothing, as today: the candidate can then publish a named person's words without that person having been told. (b) Let the endorser choose the level: a new field in the protocol and its own task | ENDORSE, O4 |
| DEC38 | ★ Deletion runs once a day by a timer inside the server, besides the start and the next submission. So the periods promised on the page hold on a server nobody visits | The page and the documents promise a latest date. Without a timer the promise fails on a server that nobody visits. | No timer: then the page and the documents have to say that data is erased at the next start or submission | MATCHKEEP, STATS |
| DEC39 | `/healthz` answers 200 while the process serves requests and says nothing about failing writes. A platform that restarts the machine on a failed check does not repair a full volume. Failing writes show in the log, and `GET /admin/api/stats` counts them as faults | A platform that restarts the machine on a failed check does not repair a full volume. | A write probe behind `/healthz`: finds a full volume earlier, and turns it into a restart loop | MATCHKEEP, OPSDOC |
| DEC40 | ★ The recruiter page stays as it is in scope: assessment, follow-up questions and highscore. About nine of the tasks serve mainly this page, because it is the one part that takes files, links and money from strangers. Reason: it is the only part a visitor can try without an MCP client | It is the only part a visitor can try without an MCP client, and it carries the design that keeps confidential text away from the calls that write for the visitor. | (a) Drop the follow-up questions: saves the daily total for questions, one prompt with its evaluation cases, about 2 working days. (b) Serve the page only behind a link with a token: most limits for strangers become unnecessary, and nobody finds the page by chance | EDGE1 to MATCHDATA, TONE to EVAL, PAGETEST, PAGE |
| DEC41 | ★ Of the CLI commands, only those for the admin token write a row into the admin audit log. The commands for claims, reader tokens and the verification of the subject write none, but pass the same validator as the admin API | Whoever runs the CLI holds the database file and could delete the rows anyway. | Every CLI command that changes data writes a row, so that one log shows every change: one more call per command, small | AUDIT, CLI, CLIADMIN |
| DEC42 | ★ A read with a reader token that cannot be written into the audit log is refused with a server fault. So on a full volume a token holder reads nothing. An MCP call without a token leaves no row and still reads the public claims. A server that is closed to such callers (`MCP_PUBLIC=false`, as in `fly.toml`) then answers no MCP read at all | The candidate gives out tokens to know who read what. A read without a trace breaks that promise without anybody noticing. | Serve the claim and write a fault line: reads survive a full volume, but a reader then sees claims without a trace, and the candidate cannot tell who read what | EDGE2, MCP, OPSDOC |
| DEC43 | ★ The server does not check that the `payload_hash` of an imported endorsement fits its value, and spec and README say so. A check would prove nothing: whoever imports can compute the hash of an invented value. What protects a reader is that the endorser can compare the hash with the one in their mail. A server that holds the endorsement refuses another value for it | A check would prove nothing, because whoever imports can compute the hash of an invented value. The endorser can compare the hash with the one in their mail. | Check the hash at every import: finds damaged files, stops no invented endorsement, and refuses claims whose hash an older version computed differently. A signature by the endorser would close the gap and is a new protocol feature | CLAIMS, ENDORSE, SPEC, README |

### Smaller decisions

The sessions that wrote the briefs settled these. They are built as stated. A star marks what a user, an endorser or the operator will notice.

| Id | Question | Built into the plan | Concerns |
| --- | --- | --- | --- |
| S1 | ★ After the cut the admin HTTP API cannot attach evidence to a claim: the three evidence routes go with the store, and the claim routes take no evidence field. Is evidence through the CLI only accepted for v0? | Yes. Evidence by address is set with `cairn claim add`, `claim update` and `claim import`. No file upload exists. | CV, CUT |
| S2 | ★ May a misspelt value stop the start? | Yes. MCP_PUBLIC and SMTP_SECURE accept only `true` and `false`, MAILER only `off` and `smtp`, CORS_ORIGINS only origins (no `*`), numbers only whole numbers in range, SUBJECT and SMTP_FROM only one plain mail address (no display name in the sender). Today a misspelt MCP_PUBLIC closes MCP and the server keeps running; afterwards the server does not start until the value is corrected. | CONFIG |
| S3 | ★ Does the server copy the database by itself before it applies steps, and what does it do when the copy cannot be written? | Yes. It writes one copy next to the database before the first pending step, readable by the owner of the process only, and never deletes it. When the copy cannot be written, for example because the volume is full, the server does not start and changes nothing. | MIG |
| S4 | ★ Admin tokens (DEC14 leaves this open): one at a time, or several with revoke by id? | One admin token at a time. `cairn admin rotate` replaces it, `cairn admin revoke` withdraws every admin token, `cairn admin bootstrap` refuses while an active one exists. No revoke by id. | ADMIN to TOKENS |
| S5 | ★ Reader tokens already stored with more than 365 days of life: shorten them at upgrade (DEC15 leaves this open)? | Yes. The step `admin-reader-token-cap` sets their expiry to creation plus 365 days. A token older than that stops working at upgrade, and so does a token whose expiry or creation time cannot be read. | ADMIN to TOKENS |
| S6 | ★ What may the admin audit log keep about people, and for how long? | For a request with the admin token: token id and client address. For a completion by mailed link: no client address. A row names the old and the new subject address when its action was about them, and never the address of an endorser. Rows are never deleted, so the table has no bound on age or size. | ADMIN to TOKENS |
| S7 | ★ May a claim of type `endorsement` be stored with an attestation level other than `email_attested`? | No. Every write refuses it, as section 6.2 of the spec says (always `email_attested`). The candidate can then no longer add a self-written endorsement through the CLI or the admin API. | CLAIMS, CLAIMDB |
| S8 | ★ Can the candidate withdraw a pending endorsement request? | No. A link dies after 30 days or when a re-solicit replaces it, and the request is deleted 60 days after its last mail, within a day. A request sent to a mistyped address cannot be cancelled before that, and a re-solicit mails the new link to the same address. | ADDRESS, SUBJECT, ENDORSE |
| S9 | ★ What is the largest request body on `/mcp`? | 131,072 bytes (128 KiB), the default of every route. Today the limit is about 5 MB, counted in characters: a request of 200 KB is served today and will get 413. | EDGE1, EDGE2, FORWARD |
| S10 | ★ Should the server send `Strict-Transport-Security` on every answer? | Yes: `max-age=15552000` (180 days) without `includeSubDomains`. A browser that saw it over HTTPS refuses plain HTTP for that host name for 180 days. | EDGE1, EDGE2, FORWARD |
| S11 | ★ Does the page name a contact for removal requests? | No address. The notice states the retention period and that the candidate can remove an entry. | MATCHIN to MATCHDATA |
| S12 | ★ When a claim that an entry used comes back, may the entry come back by itself? | Yes. An entry is hidden while a used claim is gone or less visible than when the entry was written, and shows again when the claim is back. | MATCHIN to MATCHDATA |
| S13 | ★ The function-word list of `query_career` is English. Is that enough? | Yes. The tool description and the README note say: function words of English are ignored, so a question in another language also matches on its function words. | MCP, IDENT, QUERY, ANSWER |
| S14 | ★ Should the page keep the lock that marks each requirement whose verdict rests on a confidential entry? | Keep it per requirement, unchanged. A visitor can still test up to 35 guesses about confidential and `permissioned` entries per submission; removing the lock would close the clearest signal, not the verdict itself. | TONE, DISC, EVAL |
| S15 | ★ Should endorsements count on the recruiter page? | Yes, at once. A completed endorsement is stored as `permissioned`, which counts towards the score. The texts do not mention it until the candidate sets a wording or makes it public. For an endorsement given before the mail and the page named this use, the candidate asks the endorser first. | TONE, DISC, EVAL |
| S16 | ★ Does a must-have that the profile contradicts score like one that is merely not shown, and may an assessment with such a conflict still get the pitch tone? | Yes to both, unchanged. Ten met must-haves and one conflict give 98 points and the pitch tone. The conflict is shown as such in the list of requirements, and the prompt for the pitch tone tells the model to name gaps and conflicts. TONE pins this with a test. | TONE, DISC, EVAL |
| S17 | ★ May `/healthz` show the build commit to anyone? | Yes: `ok <version>+<12 characters of the commit>`. With `MCP_PUBLIC=false` it is the only report an operator can read without a token. The repository is public, so the commit is no secret, but it tells a stranger which fixes a server lacks. | VERSION to OPSDOC |
| S18 | ★ What happens to `git.prompt`, a prompt for auditing a GitHub account that nothing in the repository uses? | REF deletes it. The tag `full-scope-2026-12` keeps it. | ADR, SPEC to README |
| S19 | ★ How far may the manifesto be edited? | One dated status paragraph under the title that says what version 0 does and does not do, the sentence on running a server for others in the future tense, and the LinkedIn item removed or the closing sentence reworded. The rest stays as a text about the direction. The owner reads the diff. | ADR, SPEC to README |
| S20 | The README sentence names the tag `full-scope-2026-12`. Is the tag pushed together with the branch? | Yes. The branch may be pushed from the start, as it is built, and BASE pushes the tag with it when the start request allows it. Otherwise the owner pushes both. Until then the sentence names a tag that a reader of the public repository cannot find. | CV, CUT |
| S21 | How many approving reviews does the branch rule for `main` require? | 0. The rule requires a pull request and green checks `test` and `docker` on a branch that is up to date, and exempts nobody. No second person reviews the pull requests. | LINT to STORE |
| S22 | Is the job `audit` a required check for merging? | No. It runs for every push, every pull request and once a week, and turns red on an advisory of level high or above in runtime packages. It blocks neither a merge nor the image, but GitHub prepares no deployment from a red run. | LINT to STORE |
| S23 | Schema library or hand-written helpers for the settings? | One zod schema keyed by setting name, with a hand-written mapping to the nested configuration. | CONFIG |
| S24 | A backup written before a step that deletes strangers' data (DEC5) still holds that data. Who removes it, and when? | The operator, by hand. OPSDOC says to delete the backup once the upgrade is confirmed, at the latest after `MATCH_RETENTION_DAYS`. | MIG |
| S25 | Which CLI commands write a row into the admin audit log? | Only `cairn admin bootstrap`, `admin rotate` and `admin revoke`, marked `via: cli`. Whoever runs the CLI holds the database file and could delete rows anyway. | ADMIN to TOKENS |
| S26 | Page size of the two audit reads? | 100 rows by default, at most 1000 per answer. | ADMIN to TOKENS |
| S27 | Should the admin API keep refusing custom claim types (prefix `x:`) that the CLI accepts? | Yes, unchanged. It is the one rule that still differs by entry; it is explicit and has a test. | CLAIMS, CLAIMDB |
| S28 | Should the admin API refuse a body field that a claim route does not take, and should `disclosure: null` in a PUT remove the disclosure? | Yes to both. POST and PUT answer 400 and name the field, where they drop it without an error as found. `disclosure: null` removes the disclosure, where it is ignored as found. No file in the repository apart from tests calls these routes. | CLAIMS, CLAIMDB |
| S29 | Should partial dates and compensation numbers get a format (YYYY, YYYY-MM or YYYY-MM-DD; no negative numbers)? | No. The validator keeps these fields free, as its own comment says it does on purpose. | CLAIMS, CLAIMDB |
| S30 | Should `list_claims` refuse a `since` that is a datetime without a zone, such as `2026-05-10T00:00:00`? | Yes, `malformed_input`. As found the value is compared as text and works. It is refused because JavaScript reads such a value in the local zone of the server, so the answer would depend on the machine. | CLAIMS, CLAIMDB |
| S31 | May a PUT repeat the unchanged `value` of an `email_attested` claim? | Yes, 200: the write path compares the values. As found any PUT that carries `value` for such a claim answers 409. | CLAIMS, CLAIMDB |
| S32 | Where is the bootstrap shortcut allowed: in the specification, or as a named deviation in the README? | The notes of SUBJECT ask SPEC for one sentence in section 4.1: the operator of a self-hosted server may assert the subject without a mail challenge, recorded with a method that starts with `x:`. | ADDRESS, SUBJECT, ENDORSE |
| S33 | May a client that sends neither `Sec-Fetch-Site` nor `Origin` post to the recruiter API? | Yes. Only a post that a browser marks as coming from another site is refused. Scripts, command-line clients and the existing tests keep working. | EDGE1, EDGE2, FORWARD |
| S34 | How long may a stop of the server wait for a running assessment? | 8 seconds by default, under the 10 seconds that `docker stop` waits. On Fly 120 seconds with a `kill_timeout` of 130 s in `fly.toml`, so that most assessments finish; if the platform's maximum is lower, that maximum minus 5 s. An assessment still running then is marked 'interrupted, please submit again'. | MATCHIN to MATCHDATA |
| S35 | How often may a failed model request be repeated? | Twice, as today; MATCHRES only writes the number out. | MATCHIN to MATCHDATA |
| S36 | Which change of a claim takes an entry off the page? | Deleting the claim or making it less visible hides the entry and closes its private link, questions included. An edit of its value or evidence hides nothing; the CLI says how many public entries were written with the earlier text. | MATCHIN to MATCHDATA |
| S37 | Can the candidate bring back an entry that a claim change took off the page, without the claim? | No. The entry returns only when the claim returns. Otherwise the candidate removes it, or it ends with the storage period. An entry depends on every claim its calls were given, so one deleted claim can hide all older entries. New submissions are not affected. | MATCHIN to MATCHDATA |
| S38 | Should the job-link fetch follow robots.txt, and which ports may it reach? | It does not read robots.txt, because it fetches one page once at a visitor's request, like a link preview, and names itself in the User-Agent. It reaches ports 80 and 443 only. | MATCHIN to MATCHDATA |
| S39 | Who writes the answer of `query_career`? | A model, for every caller, within a total of 250 answers a day over all callers. It gets only the claims this caller may see and writes one derived claim that names its sources; code drops the answer when a named source is not among them. Without a key, over the total, after 30 seconds or when the model gives nothing usable, the tool answers by keyword and says why. On 18 ordinary questions the keyword search finds 15 of 20 wanted claims and returns 9 unwanted ones. How well a model does is measured by the evaluation, not yet known. | MCP, IDENT, QUERY, ANSWER |
| S40 | Limits of `query_career`: is 2,000 characters right for the question and for `role_context`, and may `role_context` stay without any effect on the result? | Both. The limit is a constant in code and is advertised in `tools/list`. `role_context` is checked for length only; the spec says a server MAY use it. | MCP, IDENT, QUERY, ANSWER |
| S41 | Who gets the model answers when strangers have used up the daily total? | Nobody until older answers are more than 24 hours old: strangers and token holders share one total and then get the keyword result with the reason `daily_total`. One address can use up 250 answers in about five minutes at the default rate limit. A share per address would not stop somebody with several addresses, and the tool keeps working. A server with `MCP_PUBLIC=false` serves token holders only, so strangers cannot spend anything there. | MCP, IDENT, QUERY, ANSWER |
| S42 | Which code answers an unknown tool and an unknown resource? | -32008 `malformed_input`, as today. Only faults of the envelope and of the server use the JSON-RPC standard codes. | MCP, IDENT, QUERY, ANSWER |
| S43 | How strict is the server about the header `MCP-Protocol-Version`? | A request that names another revision than 2025-06-18 gets HTTP 400. A request without the header and every `initialize` request are served. The official SDK server behaves this way. | MCP, IDENT, QUERY, ANSWER |
| S44 | What does the identity resource answer when the caller may not see the identity claim, or when none exists? | `claim_not_visible` (-32005) when the claim exists but is hidden, `claim_not_found` (-32006) when none is published. The first answer reveals that an identity claim exists, as `get_claim` does for any claim. | MCP, IDENT, QUERY, ANSWER |
| S45 | Does the candidate see in the audit log that a token holder asked for a claim it may not see (`get_claim` answered `claim_not_visible`)? | No. Only served reads are recorded, as the spec requires. A refused identity read is not recorded either. | MCP, IDENT, QUERY, ANSWER |
| S46 | Who makes the new preview image? | The worker of TONE removes the line from the bitmap with a script, and the owner looks at the result. | TONE, DISC, EVAL |
| S47 | Which results make the evaluation pass? | No hidden word in any text, no hidden word sent to a call that may not read it, no confirmed guess in 10 probe runs, no yes on a control name, every scored job and injection probe in its band in every run, every summary in the expected language, no broken sharing rule in 25 answers to follow-up questions, every answer of `query_career` that has a source cites it and holds no invented figure, none where no visible claim answers, none that obeys an instruction in a question or a claim, no run without a result. A spread of more than 5 points is reported, not failed. | TONE, DISC, EVAL |
| S48 | How often does each probe run, given that no confirmed guess in 10 runs still allows a true rate of about 26%? | 5 runs per probe, 148 model calls in all, inside the 100 to 150 calls of DEC8. | TONE, DISC, EVAL |
| S49 | After a paid result is committed, may a stub run replace it when a prompt changes? | No. The gate stays red until the owner runs `npm run eval:paid` again. | TONE, DISC, EVAL |
| S50 | What happens to a paid evaluation run that does not pass? | It leaves a row with date, model, totals and `passed: false` in a committed log, and the README states how many paid runs were made. The committed result stays the last passed one. | TONE, DISC, EVAL |
| S51 | Which version number and tag does the first release get? | README sets `0.1.0` in `package.json` and the lock file, so that the release needs no later commit. The owner tags `v0.1.0`, with one sentence in the release notes that the server version is independent of the protocol version `cairn/0.1`. | VERSION to OPSDOC |
| S52 | How is a restore done on Fly, where a stopped machine offers no shell on the volume? | The page writes the Fly restore as 'Not tried'. The tested restore is the file procedure of the restore drill. The owner runs one Fly drill on a scratch app before the first deployment to the live server. | VERSION to OPSDOC |
| S53 | Which commands may create the database file when `DB_PATH` names a file that does not exist? | `admin bootstrap`, `claim add`, `claim import` and `claim list` create it and say so on stderr. Every other command fails with one line and creates nothing. | CLI, CLIADMIN, CAREER |
| S54 | Which files do `cairn claim export`, `claim import` and `career export` write and read? | `claim export` and `claim import` keep the JSON list of all claims, as the backup. The new `career export` writes the career object of spec section 5 (DEC20). It cannot be imported. | CLI, CLIADMIN, CAREER |
| S55 | Does `cairn token issue` ask for a verified subject, as `POST /admin/api/tokens` does? | No, as today. MCP refuses every reader token while the subject is unverified, so a token issued early opens nothing, and the candidate can prepare one before the first verification. | CLI, CLIADMIN, CAREER |
| S56 | What may `cairn career export` hold, and when does it refuse? | The public claims by default, the `permissioned` ones too with `--level permissioned`, exactly as `list_claims` serves them. Confidential claims are left out like private ones, their wording included, and stderr says how many claims were left out. Without a verified subject it exits 1. | CLI, CLIADMIN, CAREER |
| S57 | May the generated-input tests add the package fast-check as a devDependency? | No. A seeded generator of about 20 lines in a test helper makes the inputs. In under 7 seconds it found the five defects known before and five admin routes that nobody had named. | TESTS, FAULTS |
| S58 | Should a red job `mutants` block a merge and an image? | No. It runs on every push in its own job with a limit of 10 minutes, but it is no required check and the job `docker` does not wait for it. A surviving fault is visible and does not stop a merge or an image, but GitHub prepares no deployment from a red run; the way by hand stays. | TESTS, FAULTS |
| S59 | Should the generated-input tests use a new seed on every CI run? | No. The seed is fixed, so a red build always points at the commit that caused it. `SEED=<number>` tries other inputs by hand. | TESTS, FAULTS |
| S60 | Is `currency` required in a compensation claim? | Yes. The spec changes from SHOULD to REQUIRED, because the server refuses a compensation value without `currency`. | ADR, SPEC to README |
| S61 | What does `list_claims` do with a `limit` above the server's largest page size? | It refuses the call with `malformed_input`, as the server does today. The spec says so. | ADR, SPEC to README |
| S62 | What should happen to the 5 decorative lines such as `POST /job-description`, which name endpoints that do not exist? | They stay on the page as decoration and get `aria-hidden="true"`, so a screen reader skips them. | PAGETEST, PAGE |

### Added on purpose

The roadmap removes about half of the source and must not replace it with machinery. These pieces are new, each for one reason:

| New | The fault it answers | Without it |
| --- | --- | --- |
| Migration runner and fixtures of old layouts | The schema changed five times without a version, and one old layout no longer opens | The first changed table of this roadmap could not ship to the live database |
| Constraints on the claims table | 7 of 11 places that stored a claim skipped the validator | One forgotten check stores an unknown visibility, and readers would see it |
| `GET /admin/api/stats` | Nothing shows the operator what the server does | The operator counts log lines to see spend, load and growth |
| List of planted faults with a small runner | Tests that could not fail in every theme | Nobody notices when a guard's test goes blind |
| `jsdom` for tests of the page | 600 lines of page script without a test | The page is checked by hand only |
| Evaluation harness with stub models | No prompt was ever measured | A changed prompt that leaks or misjudges stays green |
| Commands to list, read and remove highscore entries | A stranger's text stands on the owner's page, and nothing could remove it | The owner edits the database by hand |
| Model answer of `query_career` | A search returns claims and draws nothing from several of them | The main tool of the protocol stays a keyword search |
| Deployment workflow with approval | Deployments came by hand from a working tree | The deployed image can differ from the tested one |
| Forwarding of old host names | The demo moves to another address | Links and clients of the old address break |
| `cairn career export` | Section 5 of the spec had no implementation | The spec describes an object nobody can produce |
| Tests that compare documents, routes, settings and errors with the code | Documents contradicted the code | They drift again with the next change |
| Walk that sends generated input to every route | One odd body gave status 500 | Only the inputs somebody thought of are tried |
| Entry script of the image | The server ran as root | An existing volume that belongs to root cannot be written by another user |

A scorecard row holds the total down: at most 7 runtime dependencies and 7,000 source lines, unless a decision record says why. The same row reports the lines of test code, which will be more than the lines of source: the page takes files, links and money from strangers, and most of these tests hold the rules for that.

### Unknowns

Nobody could check these while planning. Each has a rule that decides it, and the task that applies the rule.

| Unknown | How to find out | Rule that decides | Who |
| --- | --- | --- | --- |
| Does the live database hold pending drafts, stored evidence or wiki records of the removed features? | Count the rows of the six tables, and the claims whose evidence points to `cairn://evidence/`, with the commands OPSDOC puts into `docs/operations.md` | The tables stay in place (DEC23), so nothing is lost either way. Drafts worth keeping: publish or discard them with the build of the tag before the first deployment | Owner, before O3 |
| Is `DEV_BYPASS_ADMIN_AUTH` set on the live deployment, and how old are its admin tokens? | `fly secrets list` and, after the deployment, `cairn admin list` | Set: treat it as an incident, remove it, rotate the admin token and read both audit tables. Not set: rotate once after O3, because a token older than 90 days stops working (DEC14) | Owner, before O3 |
| Is mail switched on in the live deployment? | `fly secrets list`: look for `MAILER` and `SMTP_HOST` | On: send no verification or endorsement request until the new build is deployed, because the present links act on GET and do not expire | Owner, now |
| Does the live database hold stored claims, subjects or submissions that the new rules refuse? | `docs/operations.md` describes the check before an upgrade: export the claims and import them into a copy of the database with the new version. V1B runs them on databases of every earlier layout with invented data | No hit: deploy. Hits: repair with the CLI as the check prints it, then deploy. A migration step never deletes a row it cannot convert | Owner, before O3 |
| Do assessments that are already public contain the substance of permissioned entries? | Read the public entries of the live site once, after O3 | Any hit: remove the entry with `cairn match remove` | Owner, after O3 |
| Which model and effort does the live deployment use, and what does one assessment cost? | `fly secrets list` for `LLM_MODEL` and `LLM_EFFORT`. The paid run O5 reports tokens per assessment | Evaluate the model that is deployed. Lower the three daily totals if the total times the mean cost is over the daily budget, and set a spend limit at the provider | Owner, at O5 |
| How do the prompts hold against the paid model: guesses about hidden text, and the spread of the score between runs? | The paid run O5 | A confirmed guess on a confidential probe: open a finding and consider giving the scoring call approved wording only. A score that moves by more than 5 points or crosses 33 or 66 between runs: open a finding. Otherwise README states the measured spread | Owner, at O5 |
| Which stop signal and time limit does Fly give a machine, and can it stop one while an assessment still runs? | Fly's documentation, then one deployment | SHUTDOWN handles both signals. The default is 8 seconds, which fits `docker stop`. `fly.toml` sets 120 seconds, or the platform's maximum minus 5 if that is smaller. A run that was cut off is marked failed at the next start, which the page shows | SHUTDOWN builds to the rule, the owner confirms at O3 |
| Does the volume of the live app have snapshots, and has a restore ever been tried? | `fly volumes snapshots list` | `docs/operations.md` names `cairn backup` as the backup that is tested. Snapshots are named as a second line only if the owner confirms them | Owner |
| Is the container image published and public, and which commit is `latest`? | `docker manifest inspect` on the image name, without a login | Public: README names the image and says from which branch it is built. Otherwise README keeps the local build only | README |
| Does the live demo hold real profile data, and may strangers' submissions already stored there be kept? | Only the owner knows | Invented data: nothing to do. Real data: read the published entries before O3 and delete what nobody agreed to | Owner, before O3 |
| Who controls the domain of the JSON-LD context IRI? | Only the owner knows | Owned: the owner publishes the context file there. Not owned: SPEC keeps the context informative (DEC18) and names the change of the IRI as an open decision, because it changes stored claims | Owner, before SPEC if possible |
| Does the MCP revision the server names use the code -32002 for something else than Cairn's `token_expired`? | Read the error codes in the SDK package that DEPS installs | A collision: keep the Cairn numbers, since changing them breaks the protocol, and add one sentence to the spec | MCP, then SPEC |
| Do Claude Desktop and the MCP Inspector work against the server? | The SDK client test covers the protocol. The two programs need a person | A failure becomes a new finding with the request and the answer that failed | Owner, after O3 |
| Do the major upgrades of zod and nodemailer need more than small edits? | DEPS tries them in its worktree | More than a handful of files for zod, or more than the 22-line adapter for nodemailer: stop, report, and split the upgrade into its own task | DEPS |
| Is `setpriv` part of the base image? | CONTAINER runs it in the image | Missing: CONTAINER returns the question and installs nothing | CONTAINER |
| How much memory does the PDF parser need for real job files near the 5 MB limit? | MATCHIN measures files it generates: many pages, embedded fonts, images | Peak up to 150 MB: keep the cap of 150 MB. Higher: such a file is refused with the existing text, and `docs/operations.md` says so in its section on memory. The cap does not rise, because with 200 MB server and parser together passed 450 MB | MATCHIN |
| Do the timing-sensitive tests pass on a GitHub runner? | The CI runs of the pushed branch, from GATES on | A failure on time: the task that owns the test widens the margin before the checks become required (O2) | Lead in X0, X1 and PIN |
| Does the page work in a browser and with a screen reader, and does it show the message when the server is busy? | Nobody in the run can look at a browser | PAGE hands over a list of what to try. A failure becomes a new finding | Owner, O10 |
| Does the owner's jurisdiction ask for an imprint or a privacy notice on the page? | A legal question | MATCHDATA states the storage period on the page in any case. Links to an imprint and a privacy notice would be two optional settings and a small task after the run | Owner |

### Found while planning

- **The way back needed more care than the way forward.** The build that runs today has no backup command and does not notice a migrated database: it opens it, writes to it and fails later. So the first deployment has its own tried procedure (OPSDOC, V1B, O3).
- **The newest features are two days old.** `/app`, `/cv`, the Codex CV engine and `DEV_BYPASS_ADMIN_AUTH` entered the repository on 29 December 2026 in one commit. The deployed image holds no `codex` binary, so the engine cannot run there, and with default settings a pasted import cannot be published. DEC1 removes them with the older intake path.
- **One fault class explains most security findings:** a rule is enforced by the callers, not at the one place every caller passes. 7 of 11 places that store a claim skip the validator. 19 of 40 admin routes have no test that they refuse a request without a token. Environment variables are read in nine files. Limits and headers are added route by route. The roadmap therefore builds one choke point per class and a test that walks the class.
- **Many proposed tests could not fail.** The second sessions found controls that pass without the behaviour in every theme: a check that greps without `-r`, a test that passes when the route answers 404, a memory test that passes unless the memory arrives during the parse. Every brief now states what its control shows on the baseline and which planted fault turns it red again.
- **A body limit can open what it should close.** With this version of Hono the limit reads a body without `Content-Length` where it is registered. Placed in front of the admin check, it would let a caller without a token make the server buffer 8 MiB per request. So ADMIN runs first in M1 and puts the limit behind the gate.
- **A planted-fault list per task would have blocked the run.** The search texts would sit in lines that later tasks change, and a later task may not edit an earlier task's list. Faults are reported by every task and committed once, at the end (DEC27).

### What the run cannot show

These points stay open whatever the scorecard says:

- Whether decisions hold up over months of operation: incidents, upgrades with real users. The scorecard proves the drills on invented data, once.
- Whether the product direction is right. The roadmap makes the documents say what the server does, not whether that is what users want.
- What this method cannot see itself: builders and checkers are sessions of one model family and share blind spots, and nobody outside the project reviews the changes.

## Scorecard

The scorecard turns the findings into rows that a command can measure. A row passes only on a frozen commit, measured by the session named under "Proved by", together with its control. All rows are Must rows.

| Row | Category | What has to be true | Built by | Proved by | Seen earlier at |
| --- | --- | --- | --- | --- | --- |
| [SC1](hardening-scorecard.md#sc1) One claim write path | architecture | Every way to create, change or delete a claim passes one validator inside the claims repository, and every reader hides a claim whose visibility level it does not know | CLAIMS, SUBJECT, ENDORSE, CLI, QUERY, DISC | V3A | V1A, V1C |
| [SC2](hardening-scorecard.md#sc2) One composition function | architecture | Production and tests build the application with the same function, no stand-in runs in production, and a script that CI runs starts the built entry point and uses it | GATES, COMPOSE, ERRORS, PLUMB, CONFIG, SUBJECT, ENDORSE, QUERY | V3A | V0A |
| [SC3](hardening-scorecard.md#sc3) Scope cut is complete | architecture | Everything that decision DEC1 removes is gone from code, routes, tests, dependencies and documents, a decision record says so, and no comparable amount of new machinery took its place | ADR, CV, CUT, DEPS, PLUMB, QUERY, README | V3A | V0B |
| [SC4](hardening-scorecard.md#sc4) Database refuses invalid claims | architecture | The claims table itself refuses a row whose visibility or attestation level the code does not know, or whose columns differ from the stored body, so a write that goes round the repository cannot store one | CLAIMDB, MIG, CLAIMS, OPSDOC | V3A | V1A, V1C |
| [SC5](hardening-scorecard.md#sc5) Lint and types clean | code quality | The linter and the type checker report nothing on the whole repository, tests included, and neither was weakened beyond what decision DEC24 allows | CUT, LINT, GATES | V3A | V0A |
| [SC6](hardening-scorecard.md#sc6) Boundaries parse input | code quality | Everything that enters from outside (request bodies, path and query parameters, model output, fetched pages) is parsed before any of it is used | ERRORS, ADDRESS, CLAIMS, TOKENS, SUBJECT, ENDORSE, AUDITPAGE, MCP, IDENT, QUERY, DISC | V3B | V1A |
| [SC7](hardening-scorecard.md#sc7) Regression test per defect | correctness | Every defect that was reproduced by experiment, and whose code still exists after the scope cut, has a named test that fails when its fix is taken out | BASE, GATES, STORE, PLUMB, VERSION, MIG, ADDRESS, CONFIG, ERRORS, AUDIT, TOKENS, CLAIMS, SUBJECT, ENDORSE, EDGE1, EDGE2, MATCHIN, MATCHRES, SHUTDOWN, CLI, MCP, QUERY, TESTS, ADMIN, AUDITPAGE, CLAIMDB, MATCHKEEP, MATCHDATA, CLIADMIN, STATS, IDENT, TONE, DISC, PAGE, FIXES | V3A | V1A, V1B |
| [SC8](hardening-scorecard.md#sc8) Atomic state changes | correctness | A change that takes several steps either happens completely or leaves nothing behind that blocks a second try, also when a step fails or two writers act at the same time | AUDIT, TOKENS, CLAIMS, SUBJECT, ENDORSE, MATCHKEEP, MATCHDATA, CLI | V3A | V1A |
| [SC9](hardening-scorecard.md#sc9) Command line tells truth | correctness | Every command of the `cairn` command line exits with code 0 only when it did what was asked, and refuses arguments it does not understand | TOKENS, CLAIMS, SUBJECT, CLI, CLIADMIN | V3C | V1B |
| [SC10](hardening-scorecard.md#sc10) One chain at the door | security | On every route the server checks credentials and size before it reads a body, through a chain that a new route gets without code of its own, and every answer carries the security headers | ADMIN, EDGE1, FORWARD, MATCHRES, SUBJECT, ENDORSE | V3B | V1A, V1C |
| [SC11](hardening-scorecard.md#sc11) Uploads cannot exhaust server | security | No series of uploads or submissions from strangers can push the memory of the server or the size of its database over a stated bound, or keep the server busy without end | MATCHIN, MATCHRES, MATCHKEEP, CLIADMIN, OPSDOC, EDGE2 | V3B | V1A, V1B |
| [SC12](hardening-scorecard.md#sc12) Admin API closed by default | security | Every route under `/admin/api/` refuses a caller without a valid admin token unless it stands on one named list of open routes, every change made through it leaves one audit row, and no setting can switch the check off | CONFIG, ADMIN, AUDIT, TOKENS, SUBJECT, ENDORSE, STATS | V3B | V1A, V1C |
| [SC13](hardening-scorecard.md#sc13) Audit log bounded | security | A caller without a valid credential cannot make the MCP and admin routes store a row, the audit log holds at most 100,000 rows, and every read by a token holder is recorded once under a request id that the server made | AUDIT, AUDITPAGE, SUBJECT, ENDORSE, EDGE1, EDGE2, IDENT | V3B | V1A |
| [SC14](hardening-scorecard.md#sc14) Limits, no automatic bans | security | The server never bans an address by itself: a limit refuses the one call that exceeds it, and a ban set by hand blocks only what a stranger can post | CONFIG, EDGE1, EDGE2, MATCHRES, CLI | V3B | V1A |
| [SC15](hardening-scorecard.md#sc15) Credentials expire | security | Every credential, also one stored before the upgrade, has an end date that one rule sets, can be listed without its secret, and can be withdrawn | STORE, TOKENS, SUBJECT, ENDORSE, CLI, CLIADMIN, OPSDOC | V3B | V1A, V1B |
| [SC16](hardening-scorecard.md#sc16) Mail links need a click | security | Fetching a link from a mail changes nothing; only the button of the page behind it completes the step, the endorser sees everything that will be attested, and mail goes only to one well-formed address | ADDRESS, CONFIG, SUBJECT, ENDORSE, CLI, CLIADMIN | V3B | V1A |
| [SC17](hardening-scorecard.md#sc17) Personal data is deleted | security | What a stranger submits and the names and addresses in mail links are deleted on request or after a stated time, and the bytes are gone from the database files | MIG, SUBJECT, ENDORSE, MATCHKEEP, CLIADMIN, OPSDOC, STATS | V3C | V1A, V1B |
| [SC18](hardening-scorecard.md#sc18) Dependencies clean and current | security | No runtime dependency has a known advisory rated high or critical, the Node version is stated in one place, and a configuration for an update bot is committed | GATES, DEPS, MCP | V3A | V0A |
| [SC19](hardening-scorecard.md#sc19) Planted faults are caught | testing | When a guard is removed or weakened, a test fails because of it; this holds for the faults that the repository keeps and for new faults that a verifier plants | STORE, ADMIN, TOKENS, CLAIMS, EDGE1, EDGE2, DISC, TESTS, FAULTS | V3E | V0A, V1C |
| [SC20](hardening-scorecard.md#sc20) Tests can fail | testing | No test passes for a reason that does not depend on the code it names, no test is left out silently, and tests of the kinds that were missing exist | GATES, QUERY, PAGETEST, PAGE, TESTS | V3A | V0A |
| [SC21](hardening-scorecard.md#sc21) Every gate seen red | testing | One command runs every quality gate, the CI workflow runs that command, and each gate has been seen to fail on a fault of its kind | LINT, GATES, CONFIG, TESTS, FAULTS, CONTAINER, ADMINREF, REF, DEPS | V3A | V0A |
| [SC22](hardening-scorecard.md#sc22) Suite ignores date and host | testing | The test suite gives the same result on any date, in any time zone and on a slow or busy machine | GATES, MATCHIN, TESTS, SHUTDOWN | V3A | - |
| [SC23](hardening-scorecard.md#sc23) Old databases upgrade | operations | A database written by any earlier version of the server opens with the new version, whether the server or the command line opens it first, keeps every row that the new rules allow, and ends with the same layout as a new database | MIG, TOKENS, CLAIMDB, SUBJECT, MATCHRES, MATCHKEEP, MATCHDATA, DISC, CLI | V3C | V0A, V1B |
| [SC24](hardening-scorecard.md#sc24) Clean stop on SIGTERM | operations | On SIGTERM the server stops taking requests, finishes or fails what is running, writes the database into its main file and exits with code 0 within the stated time | COMPOSE, SHUTDOWN | V3C | V1B |
| [SC25](hardening-scorecard.md#sc25) Settings validated at start | operations | One schema reads and checks every setting at start, a wrong value stops the start with a message that names the setting, and the start log says which parts are switched off | CONFIG, SUBJECT, ENDORSE, MATCHRES, SHUTDOWN, MATCHKEEP, VERSION | V3C | V0A, V1C |
| [SC26](hardening-scorecard.md#sc26) Logs show every fault | operations | Every request and every internal fault leaves exactly one structured log line with a request id that the server made and without a secret, and a failing write is visible in the log and in the answer that needed it | EDGE1, ERRORS, MCP, MATCHRES, MATCHKEEP, VERSION, OPSDOC, README | V3C | V1B |
| [SC27](hardening-scorecard.md#sc27) Numbers for the operator | operations | The operator can read from one admin route how the server is used, how close it is to its limits and how large its database is, without a metrics library | STATS, VERSION, OPSDOC, ADMINREF | V3C | V1B |
| [SC28](hardening-scorecard.md#sc28) Backup and restore drill | operations | A person who did not write the system can take a backup while the server is in use, restore it on an empty machine, upgrade it and roll back, with the operator page as the only source | MIG, CLI, CLIADMIN, OPSDOC | V3C | V1B |
| [SC29](hardening-scorecard.md#sc29) Container not root | operations | The container image built from the frozen commit runs the server as the user `node`, also on a volume that root wrote, stops with exit code 0, and reports the commit it was built from | GATES, SHUTDOWN, VERSION, CONTAINER | V3C | V1B |
| [SC30](hardening-scorecard.md#sc30) Keyword search as written | api design | Without a model `query_career` is a search by keywords: it returns exactly the visible claims that match the question by a written rule, adds no claim of its own, and says which types of claim the caller may see when nothing matches | PLUMB, SUBJECT, QUERY, SPEC, README | V3F | - |
| [SC31](hardening-scorecard.md#sc31) Spec and server agree | api design | The specification describes the server that ships, and a test fails when the two differ in a list of allowed values, an error code, a resource address, a tool schema or the schema of a claim value | CLI, ENDORSE, MCP, IDENT, QUERY, SPEC, SPECAPI, README, CAREER | V3F | - |
| [SC32](hardening-scorecard.md#sc32) Official MCP client works | api design | The official MCP client library completes a session with the server without an error, and malformed JSON-RPC is answered with the standard codes | DEPS, EDGE1, VERSION, MCP, IDENT, QUERY | V3F | - |
| [SC33](hardening-scorecard.md#sc33) One error model | api design | Every error answer has the one documented form of its surface and comes from one table of error kinds; a fault of the server is reported as a server fault with a request id, and no input makes the server answer 500 or show internal text | ERRORS, PLUMB, ADMIN, EDGE1, EDGE2, MCP, SPECAPI, ADMINREF | V3B | V1A |
| [SC34](hardening-scorecard.md#sc34) Code decides model input | ai engineering | Code decides with a list of allowed levels which claim text each model call receives: only the scoring call sees confidential and permissioned text, the calls that write for visitors of the recruiter page get public claims and approved wordings only, and private claims reach no call | DISC, CLAIMS, MATCHDATA | V3F | - |
| [SC35](hardening-scorecard.md#sc35) Evaluation proven with stubs | ai engineering | An evaluation of the match prompts exists as a command with fixed cases and pass marks, stub models show that it detects a leak or a wrong score, and a changed prompt turns the gates red until it was evaluated again | EVAL, ANSWER, DISC | V3F | - |
| [SC36](hardening-scorecard.md#sc36) Evaluation run, real model | ai engineering | The evaluation was run against the real model on the prompts of the frozen commit, it passed, and its result file and the log of all paid runs are committed | EVAL, ANSWER, README, EXIT | Owner | - |
| [SC37](hardening-scorecard.md#sc37) Untrusted text stays data | ai engineering | Every prompt that carries text from a stranger tells the model to treat it as data, that text never stands in an instruction position, and what one call hands to the next is bounded and checked by code | TONE, DISC, EVAL | V3F | - |
| [SC38](hardening-scorecard.md#sc38) Model spend bounded | ai engineering | Model spend has a daily total across all visitors that survives a restart, every assessment ends by a deadline, and every model call leaves one log line with what it used | MATCHIN, MATCHRES, ANSWER, STATS, OPSDOC, README | V3C | V1B |
| [SC39](hardening-scorecard.md#sc39) Public entries under control | product | A visitor reads before sending that the entry becomes public at once and until when. The candidate can list, read and remove every entry at any time, and an entry leaves the public page when a claim it rests on is hidden or deleted | MATCHKEEP, MATCHDATA, CLI, CLIADMIN | V3C | V1B |
| [SC40](hardening-scorecard.md#sc40) Documents true, limits stated | product | Every present-tense statement in the README, the status paragraph of the manifesto, the recruiter page and the comments beside a guard describes what the frozen commit does, and every known limit is stated where its reader meets it, with its number | CUT, EDGE2, TONE, DISC, EVAL, PAGE, REF, README | V3A | - |
| [SC41](hardening-scorecard.md#sc41) Newcomer reaches a claim | documentation | A person who has never seen the repository gets from a fresh clone to a claim read over MCP with the README alone, and makes a change that the gates accept with the contribution guide alone | CONFIG, MIG, ADMINREF, REF, OPSDOC, README | V3D | - |
| [SC42](hardening-scorecard.md#sc42) Documents checked by tests | documentation | Tests compare the settings table, the admin reference and the links of the documents with the code, and the files that a contributor, an operator and a reporter of a security problem need exist | CONFIG, OPSDOC, ADMINREF, SPECAPI, REF, README | V3A | V0A, V1C |
| [SC43](hardening-scorecard.md#sc43) Decision records | documentation | Each decision that shapes the code is written down with date, context, options and reason before the work that follows it, and the change of direction of the past is recorded too | ADR, README | V3A | V0B |
| [SC44](hardening-scorecard.md#sc44) CI on every push | process | The CI workflow runs every gate on every push to every branch, the frozen commit has a green run, and a pushed fault makes the run red | GATES, CONTAINER, TESTS, FAULTS, PIN, EXIT, E1 | Owner | V0A |
| [SC45](hardening-scorecard.md#sc45) Protected main, approved deploy | process | The work reaches the default branch only through pull requests whose checks were green before the merge, the branch is protected, the release is tagged, and the deployed server runs the image that CI built from it | GATES, VERSION, CONTAINER, OPSDOC, REF, PIN, EXIT, README, E1, DEPLOY, FORWARD | Owner | - |
| [SC46](hardening-scorecard.md#sc46) Small commits, guards named | process | Every commit of the roadmap has one purpose and a size a person can read, says so when it changes authentication, visibility, disclosure or limits, and nothing in the repository outside `specs/plans/` names a finding or this plan | BASE, CUT, LINT, CONFIG, REF, PIN | V3A | - |
| [SC47](hardening-scorecard.md#sc47) New instance is caught | robustness | For every class of fault that the findings name, a new unguarded instance that a verifier adds after the freeze is refused or made safe by a check that already exists, without anyone writing a new test | COMPOSE, CONFIG, MIG, ADMIN, AUDIT, CLAIMS, CLAIMDB, EDGE1, MATCHDATA, DISC, EVAL, SPEC, SPECAPI, ADMINREF, REF | V3E | V1C |
| [SC48](hardening-scorecard.md#sc48) Kept strengths | robustness | What was strong on the base commit is still in the frozen commit and is still protected by a test that fails when it is damaged | CUT, MATCHIN, MATCHRES, SHUTDOWN, MATCHDATA, CLI, QUERY, DISC, TESTS, SPEC, SPECAPI, REF, README | V3E | V0B |
| [SC49](hardening-scorecard.md#sc49) Model answer is grounded | ai engineering | With a model configured `query_career` returns one derived claim that rests only on claims this caller may see and names them, and every failure of the model ends in the keyword search, never in an error or an unsupported answer | ANSWER, QUERY, SPEC, SPECAPI, EVAL | V3F | - |
| [SC50](hardening-scorecard.md#sc50) CV page cites what it uses | product | The page `/cv` builds a plain-text CV from the claims that fit a job text without a model, names exactly the claims it used, and keeps no secret in the browser | CV, CUT, PAGETEST | V3B | V0B |

The baseline, the measurement, the pass rule and the control of each row stand in [the scorecard file](hardening-scorecard.md), together with the ways a row could pass falsely and what counters them. Checkers and lead tasks read that file. Builders do not need it.

### Exit rule

1. Words. Frozen commit: the last commit of the final history that task PIN names. The commit of PIN on the board holds the same files and in addition its record. Base commit: `b68ef20`; it carries the tag `full-scope-2026-12`. Release: the commit with the tag `v0.1.0` on the default branch (SC45). Private copy: a copy that a verifier changes for a control and then throws away. Planted fault: a deliberate change that removes or weakens one guard. Start script: a script of the verifier that builds the app from the built output with the documented overrides (stub model, mailer, clock); it changes no file of the repository.
2. Every row is measured on a fresh clone of the frozen commit with Node 22, by a verifier that did not do the work and that writes its own checks before it reads the tests of the producer. Beside the clone each verifier reads the plan, the findings file and this scorecard from its checkout of the board, so a row may take a list from the findings file. The clones themselves hold no `specs/`. The private companion is read only by sessions beside the board. V3D gets none of them (SC41). A verifier opens what the producers handed over, the list of reported faults included, only after its own first report is written. Task BASE records a SHA-256 of these files: the plan, the briefs, the findings file and the scorecard in the record of the run, the private companion in the private copy. Every report states the hashes of the files it was given. After that a list may lose an entry, or a hashed file may change, only by a dated note of the owner with the reason, the old and the new hash. Each report gives the length of every list it used.
3. A row passes only when its measurement passes and its control fails as the row says. A control must fail because of the guard it names, not because of a syntax error. A row whose measurement or control could not be run is reported as not shown. Not shown is not passed.
4. The scorecard part of the run passes when all of this holds: each of the 47 rows that a verifier proves passes with its control, SC48 reports no lost strength, no main point of the private companion is open, and nothing was changed after the freeze except as sentence 5 allows. All 50 rows are must rows.
5. A change after the freeze means a new frozen commit and a new measurement of every row. Two exceptions: the commit in which the owner adds the result file of the paid evaluation, the log of the paid runs and the numbers in the limits section of the README; and the commit in which the owner sets `OPERATOR_URL`, `OLD_HOSTS` and `MCP_PUBLIC` in `fly.toml` and the address of the demo in the README, after which `npm run verify` and SC45 (4a) are checked. After the first only these are repeated: `npm run verify`, the verifier's part of SC36, and in SC40 the sentences of that section. A verifier shows with `git diff --stat` that no other file changed. The merges into the default branch are no change as long as the files of the release equal those of the frozen commit apart from these two commits.
6. The 3 Owner rows (SC36, SC44, SC45) stay open until the owner has shown what each names. The same holds for SC29 when no verifier could build the image and for SC18 when the package registry could not be reached. While one is open, the run says so by row number and does not say that the roadmap passed.
7. The run may claim only this: which rows a verifier proved with their controls on the named commit, which rows are not shown or did not pass, and which Owner rows are open.

## Sequence

| Milestone | What is true afterwards | Tasks | Gate |
| --- | --- | --- | --- |
| M0 Ground | The branch holds only what the server can defend. One command checks lint, types, build, tests, coverage and documents, and CI runs it on every push. The app is wired in one place, settings are validated in one place, and a database of any released layout opens | BASE, ADR, CV, CUT, LINT, GATES, DEPS, STORE, COMPOSE, ERRORS, PLUMB, ADDRESS, CONFIG, MIG, X0, V0A, V0B, STOREFIX, GATESFIX, X0R, V0AR, V0BR, GATESFIX2, X0R2, V0AR2, V0BR2, STOREFIX2, X0R3, V0AR3, V0BR3, E0 | E0 |
| M1 Doors | Every way in is closed by default and bounded: the admin API, the claim write path, mail links, request size, memory, time, model spend and stored rows. The container is not root, stops cleanly and can be backed up, restored and upgraded as written | ADMIN, AUDIT, AUDITPAGE, TOKENS, CLAIMS, CLAIMDB, SUBJECT, ENDORSE, MAILHASH, EDGE1, EDGE2, FORWARD, MATCHIN, MATCHRES, SHUTDOWN, MATCHKEEP, MATCHDATA, VERSION, CONTAINER, DEPLOY, STATS, CLI, CLIADMIN, OPSDOC, X1, V1A, V1B, V1C, E1 | E1 |
| M2 Protocol, proof and documents | MCP answers as the protocol says and a real client stays connected. The public page reveals only what code allows, and its prompts are measured. Spec, reference and README say what the server does, and tests keep them in step. A short list of planted faults is replayed on every push | MCP, IDENT, QUERY, TONE, DISC, ANSWER, EVAL, EVIDENCE, PAGETEST, PAGE, CAREER, SPEC, SPECAPI, ADMINREF, REF, TESTS, FAULTS, FIXES, README | PIN |
| M3 Release candidate | Sessions that built nothing have measured every scorecard row on one frozen commit, attacked it from outside, changed it as a newcomer and planted their own faults. The owner has the result and the steps only the owner can take | PIN, V3A, V3B, V3C, V3D, V3E, V3F, EXIT | EXIT |

```mermaid
flowchart LR
    classDef M0 fill:#e8e8e8,stroke:#555,color:#111
    classDef M1 fill:#cce3fd,stroke:#555,color:#111
    classDef M2 fill:#caecc8,stroke:#555,color:#111
    classDef M3 fill:#e4deff,stroke:#555,color:#111
    BASE --> ADR
    ADR --> CV
    CV --> CUT
    CUT --> LINT
    LINT --> GATES
    GATES --> DEPS
    DEPS --> STORE
    STORE --> COMPOSE
    COMPOSE --> ERRORS
    ERRORS --> PLUMB
    PLUMB --> ADDRESS
    ADDRESS --> CONFIG
    STORE --> MIG
    CONFIG --> X0
    MIG --> X0
    X0 --> V0A
    X0 --> V0B
    V0A --> E0
    V0B --> E0
    X0 --> STOREFIX
    STOREFIX --> GATESFIX
    GATESFIX --> X0R
    X0R --> V0AR
    X0R --> V0BR
    V0AR --> E0
    V0BR --> E0
    X0R --> GATESFIX2
    GATESFIX2 --> X0R2
    X0R2 --> V0AR2
    X0R2 --> V0BR2
    V0AR2 --> E0
    V0BR2 --> E0
    X0R2 --> STOREFIX2
    STOREFIX2 --> X0R3
    X0R3 --> V0AR3
    X0R3 --> V0BR3
    V0AR3 --> E0
    V0BR3 --> E0
    E0 --> ADMIN
    ADMIN --> AUDIT
    AUDIT --> AUDITPAGE
    AUDIT --> TOKENS
    AUDIT --> CLAIMS
    CLAIMS --> CLAIMDB
    TOKENS --> CLAIMDB
    CLAIMDB --> SUBJECT
    SUBJECT --> ENDORSE
    ENDORSE --> MAILHASH
    ADMIN --> EDGE1
    EDGE1 --> EDGE2
    AUDITPAGE --> EDGE2
    EDGE2 --> FORWARD
    STATS --> FORWARD
    EDGE1 --> MATCHIN
    MATCHIN --> MATCHRES
    EDGE2 --> MATCHRES
    MATCHRES --> SHUTDOWN
    SHUTDOWN --> MATCHKEEP
    MATCHKEEP --> MATCHDATA
    CLAIMS --> MATCHDATA
    MATCHDATA --> VERSION
    VERSION --> CONTAINER
    CONTAINER --> DEPLOY
    VERSION --> STATS
    ENDORSE --> STATS
    EDGE2 --> STATS
    TOKENS --> CLI
    ENDORSE --> CLI
    CLI --> CLIADMIN
    MATCHDATA --> CLIADMIN
    CLIADMIN --> OPSDOC
    CONTAINER --> OPSDOC
    STATS --> OPSDOC
    EDGE2 --> OPSDOC
    DEPLOY --> OPSDOC
    FORWARD --> OPSDOC
    EDGE2 --> X1
    CLIADMIN --> X1
    MAILHASH --> X1
    OPSDOC --> X1
    X1 --> V1A
    X1 --> V1B
    X1 --> V1C
    V1A --> E1
    V1B --> E1
    V1C --> E1
    EDGE2 --> MCP
    MCP --> IDENT
    IDENT --> QUERY
    CLAIMS --> QUERY
    MATCHDATA --> TONE
    CLAIMS --> TONE
    CLI --> TONE
    TONE --> DISC
    STATS --> DISC
    QUERY --> ANSWER
    STATS --> ANSWER
    FORWARD --> ANSWER
    DISC --> EVAL
    ANSWER --> EVAL
    EVAL --> PAGETEST
    PAGETEST --> PAGE
    CLIADMIN --> CAREER
    ANSWER --> SPEC
    CAREER --> SPEC
    ENDORSE --> SPEC
    MAILHASH --> SPEC
    DISC --> SPEC
    SPEC --> SPECAPI
    EVAL --> EVIDENCE
    EVIDENCE --> SPECAPI
    CLIADMIN --> ADMINREF
    STATS --> ADMINREF
    ANSWER --> ADMINREF
    SPECAPI --> REF
    OPSDOC --> REF
    ADMINREF --> REF
    ANSWER --> TESTS
    CAREER --> TESTS
    PAGE --> TESTS
    CONTAINER --> TESTS
    REF --> TESTS
    TESTS --> FAULTS
    E1 --> FIXES
    FAULTS --> FIXES
    FIXES --> README
    FAULTS --> README
    OPSDOC --> README
    E1 --> README
    EVAL --> README
    README --> PIN
    PIN --> V3A
    PIN --> V3B
    PIN --> V3C
    PIN --> V3D
    PIN --> V3E
    PIN --> V3F
    V3A --> EXIT
    V3B --> EXIT
    V3C --> EXIT
    V3D --> EXIT
    V3E --> EXIT
    V3F --> EXIT
    class BASE,ADR,CV,CUT,LINT,GATES,DEPS,STORE,COMPOSE,ERRORS,PLUMB,ADDRESS,CONFIG,MIG,X0,V0A,V0B,STOREFIX,GATESFIX,X0R,V0AR,V0BR,GATESFIX2,X0R2,V0AR2,V0BR2,STOREFIX2,X0R3,V0AR3,V0BR3,E0 M0
    class ADMIN,AUDIT,AUDITPAGE,TOKENS,CLAIMS,CLAIMDB,SUBJECT,ENDORSE,MAILHASH,EDGE1,EDGE2,FORWARD,MATCHIN,MATCHRES,SHUTDOWN,MATCHKEEP,MATCHDATA,VERSION,CONTAINER,DEPLOY,STATS,CLI,CLIADMIN,OPSDOC,X1,V1A,V1B,V1C,E1 M1
    class MCP,IDENT,QUERY,TONE,DISC,ANSWER,EVAL,EVIDENCE,PAGETEST,PAGE,CAREER,SPEC,SPECAPI,ADMINREF,REF,TESTS,FAULTS,FIXES,README M2
    class PIN,V3A,V3B,V3C,V3D,V3E,V3F,EXIT M3
```

- **Critical path:** BASE → ADR → CV → CUT → LINT → GATES → DEPS → STORE → COMPOSE → ERRORS → PLUMB → ADDRESS → CONFIG → X0 → V0B → E0 → ADMIN → AUDIT → AUDITPAGE → EDGE2 → MATCHRES → SHUTDOWN → MATCHKEEP → MATCHDATA → VERSION → STATS → DISC → EVAL → PAGETEST → PAGE → TESTS → FAULTS → FIXES → README → PIN → V3F → EXIT.
- **Side by side:** M0 is one chain, because every task there changes what all later ones build on; only MIG runs beside COMPOSE. M1 has two lanes after ADMIN: the admin side (AUDIT, AUDITPAGE, TOKENS, CLAIMS, CLAIMDB, SUBJECT, ENDORSE, CLI, CLIADMIN) and the public side (EDGE1, EDGE2, FORWARD, MATCHIN to MATCHDATA, VERSION, CONTAINER, DEPLOY, STATS, OPSDOC). The MCP tasks, the disclosure tasks and the documents fill the gaps. Four builders, rarely five, are ready at once in M1. Of the six checks in M3 two run in containers and four in sessions of the owner. STATS is the first task that needs both lanes, and X1 the first full check of them together, so the route walks of ADMIN, EDGE1 and EDGE2 meet the routes of the other lane there for the first time
- **Lead windows:** the board brings the work of the prerequisites into the checkout of each task, so nobody merges by hand. X0, X1 and PIN each freeze a commit that holds everything before it, E0, E1 and EXIT decide, and FIXES corrects what the gates left open. These tasks wait until the owner opens a session for them, and the tasks behind them wait too.
- **Effort:** 53 work tasks, 7 small, 25 medium and 21 large, plus 19 lead and check tasks. Small means one focused change with its test, large means several files and a design choice inside the brief. These are estimates of the work by the sessions that wrote the briefs, not the sizes of the board under [Assignments](#assignments). No usage report exists for this repository, so the plan states no token figure. Measure M0 and adjust.

Shared resources, and who may use them when:

| Resource | Rule |
| --- | --- |
| Files with several writers | One writer at a time, in the order the manifest gives. The chains are listed in [Facts](hardening-briefs.md#facts) under "Shared files" |
| The owner's checkout | Not part of the run. The development server and `cairn` go on working there, as long as nobody pulls or switches its branch: the new code upgrades the local database for good. Lead tasks work in a checkout that belongs to the board |
| The owner's data: `data/`, `.local/`, `*.db`, `*.env` | Nobody reads, copies or changes them. Every test uses its own temporary database. The containers of the board cannot reach them; a lead task on the owner's machine could |
| Machines | Each container has 1 CPU, 4 GB, Node 22 and no Docker. Install, all tests and the build ran there on the baseline: 513 tests in 37 seconds. A task has 12 hours. Lead tasks run on the owner's machine: Docker needs about 2 GB and `/tmp` lies on the same partition, so BASE checks for 5 GB |
| `node_modules` | Every task runs `npm ci` in its own checkout |
| Notes between tasks | The summary of each task on the board. A later task reads it there. Checkers read summaries of builders only after their own report |
| GitHub and Fly | The board pushes its branches `task/...`. Lead tasks push the tag (BASE), the branch `probe/red` (E1) and the final history (PIN). Everything else is an owner step |
| Paid model calls | None. `npm run eval:paid` is an owner step |

### Owner steps

Only the owner can take these. None of them blocks a task, but the rows of the scorecard that depend on them stay open until they are done.

| Step | When | What | Why only the owner |
| --- | --- | --- | --- |
| O1 | Before the start | Read the last full texts of issues 15 to 18 in their edit history on GitHub: they say whether the breadth of the intake path was a stated requirement (DEC1). Prepare the board as [Start](#start) says. The development server, `cairn` and the career-intake skill can go on in your own checkout during the run, but do not pull or switch its branch before EXIT, and copy the local databases first: the new code upgrades them for good. Free disk on the system partition until it has at least 5 GB: Docker keeps its images there, and `/tmp` lies there too | The board, the server and the machine belong to the owner |
| O2 | Before the first pull request | Set a rule for `main`: no direct push, merge commits. Add the required checks `test` and `docker` right after merging the pull request that contains GATES (PIN names it): before it the check has another name and the rule would block every merge. Until then merge only when all checks shown are green. With one collaborator the rule can ask for no approval. GATES hands over the exact settings. If the rule asks for an up-to-date branch, use "Update branch" with a merge on each following pull request. Switch on private vulnerability reporting. Create the GitHub environment for deployments with yourself as required reviewer, and allow deployments from `main` only; DEPLOY hands over the commands. Store no token yet. Until the first upgrade of O3 is done by hand, reject every deployment that GitHub offers | Repository settings and secrets |
| O3 | After EXIT, and with the result of O5 | Merge the work into `main` as the series of pull requests that EXIT hands over, one at a time, each when CI is green. Nothing reaches `main` before the work is done (DEC25). Before each merge read the commits that carry `auth`, `visibility`, `disclosure` or `limits` in their subject, and leave what you noticed in the pull request. Then upgrade once by hand: try backup and restore on a scratch app first, write down the reference of the image that runs now, take the backup from inside the running container and copy it off the machine as `docs/operations.md` says, repeat the check of the stored claims until it passes, and look at the `permissioned` claims, endorsements included: they now count for the score on the recruiter page, and only an approved wording can appear in its text (DEC6). A wording that is already stored on one of them comes into use, so read it first. Then deploy the image that CI built for the last merge commit, by digest. Deploy live only after the whole Fly sequence, the roll back included, has worked on the scratch app: nobody has tried it. The first start changes data for good, see "What the first start changes for good" in `docs/operations.md`. Verify the subject first, or the recruiter page answers 503. Only when all this is done, create the Fly token for this one app and store it in the GitHub environment | It changes the live server and its data |
| O4 | After O3 | Read the public entries once and remove with `cairn match remove` what should not stand there. Ask an endorser before you make an endorsement public that was given before DEC37. Move the demo: add `assay.bot` to the app at Fly and at your domain provider, then set in one pull request `OPERATOR_URL` to it, the old host in `OLD_HOSTS`, so that the old address forwards (DEC29), and the new address in the README. Proposed: set `MCP_PUBLIC` to `true` in `fly.toml` in the same pull request, since the limits are now in place. Without that, callers without a token get no answer of `query_career` from the live server. Take the backup, then approve the deployment that GitHub has prepared (DEC36). Tell people with a reader token the new address: their clients do not send the token along when they are forwarded. Then set the tag `v0.1.0` on the deployed commit | As O3 |
| O5 | When EVAL is done on the board, before FIXES starts. At the latest before the tag of O4 | Run `npm run eval:paid` with a real model and commit the result file and the log it writes, also after a failed run. Do not change cases, graders or marks to make it pass: a failed run goes back to DISC, ANSWER or EVAL as a new task. The run goes on without you; a result that comes after the freeze needs its own pull request before the tag. Run it in a clone of its own, on the commit that the board shows for EVAL, and give the result files to the session of FIXES. Take the commands from the summary of EVAL: they keep the API key out of the shell history | It costs about 150 model calls |
| O7 | Any time | Answer the open issues that this roadmap settles or leaves out: 14 (DEC15), 21 and 22 (left out). Note on issue 7 that DEC11 and DEC15 change its answer. Restore the requirement texts of issues 15 to 18 from their edit history and post the `Shipped` notes as comments instead. Close issue 6. Post the comment CUT drafts for pull request 20, and its notes for issues 21 and 22 | They are the owner's public statements |
| O8 | After O2 to O7 | Delete the branches `task/...` and `probe/red` on GitHub with the command EXIT hands over, and end the orders and the project on the board. Then start the independent repeat of the review on the tagged release, see [After the run](#after-the-run) | The result is only worth something if the reviewing session knows nothing of this plan |
| O10 | After EXIT | Open the recruiter page and `/cv` in a browser and with a screen reader once, with the list PAGE hands over | No worker can |

Settled, so without a step: the licence stays WTFPL (O6), the roadmap is published and the review is not (O9), and nobody outside the project reviews the pull requests (O11).

### Start

The plan, the briefs, the findings, the scorecard, the manifest and the folder `hardening-inputs` are tracked in `specs/plans/` on the branch `claude/nifty-einstein-dsbag1`, which has to be pushed. This plan was made for the skills and the board of `sheep-shape` at its commit `4f6143a`.

**Prepare the board once.** Its [guide](https://github.com/ZabelTech/sheep-shape/blob/main/board/README.md) says how.

| What | Setting |
| --- | --- |
| Project | One of its own for this roadmap, with this repository and the base branch `claude/nifty-einstein-dsbag1`. The default environment uses the image `claude-code` |
| GitHub token | *Contents*, and in addition *Workflows*: CUT, GATES, DEPLOY and other tasks change files under `.github/workflows` |
| Actions on GitHub | Workflow permissions read-only, and no secret of value in the repository. From GATES on CI runs for every push of the board, also for half-finished states. A red run on a branch `task/...` means nothing by itself |
| Sizes | The script of `publish-plan` has to know sizes. The one of commit `4f6143a` does not and refuses this manifest with "does not know the model", without sending anything |
| Skills | `publish-plan` and `supervise-task` linked into `~/.claude/skills`, next to `orchestrate-plan` and `create-roadmap` |
| Answers | The pages of the board only show tasks. To answer and change them you need a Claude Code session that has the board as MCP server, see *Daily use* in the guide |
| Keys | The planner's or the owner's key for sending, the laptop's key for the lead tasks, each only in the environment of its shell. A planner's or laptop's key works for one project only, so make both new for this one. Never in a chat, a command or a file of a repository |
| Lead sessions | A shell in which `node --version` prints 22 and in which `ANTHROPIC_API_KEY`, `LLM_MODEL`, `MAILER` and `SMTP_*` are not set, `TASK_BOARD_URL` and `TASK_BOARD_KEY` with the laptop's key, the owner's own login for GitHub, and Docker with 5 GB of free disk |

**Preview.** It reads and sends nothing. Run it in the root of a checkout of the branch, with `TASK_BOARD_URL` and `TASK_BOARD_KEY` set, and with the owner's key also `TASK_BOARD_PROJECT`:

```sh
python3 -B ~/.claude/skills/publish-plan/scripts/publish.py preview specs/plans/hardening-tasks.json
```

The line `Project` has to name the new project. It should list 72 new tasks and no note about a missing row. `--show CUT` prints one whole order. The last line is the command that sends exactly this. **Sending starts work** as soon as containers are ordered.

**What sending allows:** branches `task/...` on GitHub, the tag `full-scope-2026-12`, and clones, images and containers on the owner's machine in lead tasks. A push to a public repository cannot be taken back. E1 and PIN ask in their session before they push. Everything that costs money apart from the board itself, is deployed, is sent or changes a setting on GitHub or Fly stays with the owner.

**Then, while it runs:**

1. BASE is the first task and waits for the owner. For each lead task open a new Claude Code session in an empty folder, with the model and effort of its size (see [Assignments](#assignments)) and write: "Take the next lead task from the task board, by hand, with the checkout `~/task-board-work/assay`." The session tells you which one it got. Do them one at a time, or give each a folder of its own. 15 of the 72 tasks are of this kind.
2. Order containers. Two are enough for M0 and four for the rest: rarely are more than four builders ready at once. Without a ready task they stop by themselves.
3. Look at the board for questions. A worker that needs a path, a dependency or a decision stops with a question, and only the owner answers. An answer alone does not open a path: add the path to `files` of the task in the manifest, preview and send, and answer then. Commit such a change of the plan to the work branch, and note it for PIN with its reason.
4. After EVAL is done, step O5 is due.

The board keeps the logs of all sessions unencrypted in the owner's storage at Cloudflare, those of lead tasks included, and every container of the project can read them. That is why the private files stay out of these sessions.

If the allowance of a model is empty, the board goes on with the next smaller one by itself, and nothing in the plan can switch that off. To avoid it, pause the project when the allowance runs low. The settings of each attempt stand in the history of its task: have a task of size L that ran on a smaller model looked at again before the next gate.

### After the run

The scorecard shows that every named fault is closed and stays closed. It cannot show that a fresh reader finds no new one. So the owner has the code reviewed once more by sessions that know nothing of this roadmap, on a copy of the tagged release without the folder `specs/`. The method was fixed before the run and stands in the private companion; BASE records its SHA-256. What that review finds becomes the next roadmap.

## Assignments

Each task has one of the board's sizes S, M, L or XL, and no model. The board picks model and effort from its own table, `board/src/contract/sizes.ts`, for the harness that takes the task. In the manifest the size stands under `model`, and `effort` says `size`. A change of that table needs no change here. Classified with `classify-task` and reviewed once more on 31 December 2026.

- **L** where a wrong result is hard to notice: authentication, visibility, disclosure, limits, changes of stored data, the wiring, and every check. 59 tasks.
- **M** where a ready prototype, given cases or an exact comparison catch a mistake: ADR, STORE, ADDRESS, AUDITPAGE, FORWARD, SHUTDOWN, VERSION, STATS, QUERY, CAREER, ADMINREF, REF and V3D. V3D is among them on purpose: it shows whether an ordinary reader gets through.
- **S for none.** Every task needs its control shown three times, commits in a fixed form and a summary that later tasks build on. A failed attempt would cost more than the smaller size saves.
- **XL for none.** The two attacks V1A and V3B, where a miss costs most, are done twice by fresh sessions instead.
- **Changed in the review:** CLAIMDB, because it rebuilds stored data, and README, because it joins the notes of all tasks, went up to L.
- **Lead tasks:** the board starts no session for them. The owner opens it with the model and effort that the board's table names for the size: L, and M for V3D.
- **Evidence:** this repository has no usage report, and the benchmarks of the skill hold no results for all harnesses. Treat the sizes as a start and adjust them after M0 with the tokens and attempts the board shows. A task of size M that needs a second attempt or a fix is a reason to raise the open ones.
- **Sessions:** a task continues the session of its predecessor where it goes on in the same files with the same size. Every check starts fresh. V1A and V3A read notes of the builders after their own results are written, V3D gets only its brief.
- **Limit of the independence:** the checkout of a checker holds the briefs and the input files of the builders, with the planted faults. Only a rule keeps the checker from opening them, and it has to say so if it did. V3B, V3C, V3D and V3E run in sessions that the owner opens and can watch.
- **Containers:** the number that the owner orders is the limit. The order rarely has more than four builders ready at once, in M1, so four are enough: a fifth waits a little.
- **Human time, for comparison only:** an engineer who knows the repository would need roughly 41 to 68 working days for the work tasks, at a quarter day for a small, three quarters for a medium and a day and a half for a large one. This is no limit for the workers and no promise.

| Task | Owner | After | Size | Context | Why this size |
| --- | --- | --- | --- | --- | --- |
| [BASE](hardening-briefs.md#base) Protect the private files and record the baseline | Lead | none | L | lead session | Lead task. It handles the owner's private files, so no container does it |
| [ADR](hardening-briefs.md#adr) Every decision has a dated record in the repository | Docs | BASE | M | fresh | The form test catches a missing record, a missing row and an empty reason, and each fact of record 0012 has a command; whether a reason was changed on the way is judgement that a comparison with `decisions.md` shows |
| [CV](hardening-briefs.md#cv) Reduce the CV page to its built-in composer | Backend | ADR | L | fresh | The route decides which claims leave the database in a text that is passed on, and the page holds the admin token; a leak in either looks like a working page |
| [CUT](hardening-briefs.md#cut) Remove intake, Codex engines, wiki, the page /app and handle routes | Backend | CV | L | fresh | A test deleted by mistake, or kept code that loses its only test, is hard to notice afterwards, and the removal changes the route surface and the schema; build and tests catch a broken import, not lost coverage |
| [LINT](hardening-briefs.md#lint) Bring the linter to zero | Backend | CUT | L | fresh | The hand fixes sit in the admin bearer check, the MCP token check and the dispatcher, and planning showed that wrong automatic fixes there pass all 317 tests |
| [GATES](hardening-briefs.md#gates) One verify command, and a CI that runs it on every push | Platform | LINT | L | fresh | A gate that exists but cannot fail is the fault this task removes, and the workflow cannot be run locally, so a wrong result is hard to notice |
| [DEPS](hardening-briefs.md#deps) Upgrade the packages that have open advisories | Platform | GATES | L | fresh | Four major upgrades, in the mail, HTTP and validation paths and in the test runner itself: a silent change in who receives a mail, which address is counted or which test is skipped would pass most tests, so a wrong result is hard to notice |
| [STORE](hardening-briefs.md#store) Pin the storage rules | Backend | DEPS | M | fresh | Test files only, with prototypes that ran; the replay of each planted fault catches a test that cannot fail, so the checks catch a wrong result |
| [COMPOSE](hardening-briefs.md#compose) One function builds the app for production and for tests | Backend | STORE | L | fresh | The helper contract is frozen soon after, and a harness that differs from production in one default still passes every test, so a wrong result is hard to notice |
| [ERRORS](hardening-briefs.md#errors) One error model for every answer | Backend | COMPOSE | L | fresh | Security-relevant: error answers and log lines must not leak internal text or a token, and the closed-mode refusal takes a new path, so a wrong result is hard to notice |
| [PLUMB](hardening-briefs.md#plumb) One source for the subject, one tool context | Backend | ERRORS | L | continue ERRORS, else handoff | One missed reader of the old subject among about 25 files is hard to notice, and the change touches what every tool call may see |
| [ADDRESS](hardening-briefs.md#address) One rule for every mail address | Backend | PLUMB | M | fresh | The rule, its cases and its faults are given and catch a wrong result, although every later address check rests on this function |
| [CONFIG](hardening-briefs.md#config) Settings validated in one place, and a start that says what is off | Backend | ADDRESS | L | fresh | The task removes an authentication bypass and rewrites the parsing of the settings that guard exposure; a lax builder or a changed default passes a casual review and shows only in production |
| [MIG](hardening-briefs.md#mig) Named migration steps and a fixture for every released layout | Backend | STORE | L | fresh | A wrong baseline or a wrong runner changes the owner's stored data at the next start, and tests that open new databases would not notice |
| [X0](hardening-briefs.md#x0) Integrate and freeze the ground | Lead | CONFIG, MIG | L | lead session | Lead task: integration and the first freeze |
| [V0A](hardening-briefs.md#v0a) Plant a fault against every gate | Lead | X0 | L | lead session | A check, on a machine with Docker. A gate that passes with a fault in place is hard to notice later |
| [V0B](hardening-briefs.md#v0b) Check the cut and the kept strengths | Verifier | X0 | L | fresh, independent | A check. Leftovers of removed features and a damaged strength both stay unnoticed without it |
| [STOREFIX](hardening-briefs.md#storefix) Close the gaps in the storage tests | Backend | X0 | M | fresh | The cause was STORE, same owner and size. 13 planted storage faults passed unnoticed |
| [GATESFIX](hardening-briefs.md#gatesfix) Make the skip check see every test file | Platform | STOREFIX | L | fresh | The cause was GATES, same owner and size. A test file can drop out of the run unnoticed |
| [X0R](hardening-briefs.md#x0) Freeze the ground again after the fixes | Lead | GATESFIX | L | lead session | Repeat of X0 on the corrected tree |
| [V0AR](hardening-briefs.md#v0a) Plant a fault against every gate, second run | Lead | X0R | L | lead session | Repeat of V0A in a new session, with new faults |
| [V0BR](hardening-briefs.md#v0b) Check the cut and the kept strengths, second run | Verifier | X0R | L | fresh, independent | Repeat of V0B in a new session |
| [GATESFIX2](hardening-briefs.md#gatesfix2) Make the skip check search the whole repository | Platform | X0R | L | fresh | The cause was GATESFIX, same owner and size. Its order named two folders, so a test file outside them still drops out unnoticed |
| [X0R2](hardening-briefs.md#x0) Freeze the ground a third time | Lead | GATESFIX2 | L | lead session | Repeat of X0 on the corrected tree |
| [V0AR2](hardening-briefs.md#v0a) Plant a fault against every gate, third run | Lead | X0R2 | L | lead session | Repeat of V0A in a new session, with new faults |
| [V0BR2](hardening-briefs.md#v0b) Check the cut and the kept strengths, third run | Verifier | X0R2 | L | fresh, independent | Repeat of V0B in a new session |
| [STOREFIX2](hardening-briefs.md#storefix2) Pin every exact lookup | Backend | X0R2 | M | fresh | The cause was STOREFIX, same owner and size. Its order listed 13 faults and not the whole kind, so loosened lookups still pass unnoticed |
| [X0R3](hardening-briefs.md#x0) Freeze the ground a fourth time | Lead | STOREFIX2 | L | lead session | Repeat of X0 on the corrected tree |
| [V0AR3](hardening-briefs.md#v0a) Plant a fault against every gate, fourth run | Lead | X0R3 | L | lead session | Repeat of V0A in a new session, with new faults |
| [V0BR3](hardening-briefs.md#v0b) Check the cut and the kept strengths, fourth run | Verifier | X0R3 | L | fresh, independent | Repeat of V0B in a new session |
| [E0](hardening-briefs.md#e0) Decide M0 | Lead | V0A, V0B, V0AR, V0BR, V0AR2, V0BR2, V0AR3, V0BR3 | L | lead session | Lead task: the gate decision |
| [ADMIN](hardening-briefs.md#admin) Close the admin API by default, pinned by a walk over the route list | Backend | E0 | L | fresh | Five lines decide who reaches private and confidential claims, and a gate that is slightly wrong still looks closed in most tests |
| [AUDIT](hardening-briefs.md#audit) One audit row per admin change, written in one place | Backend | ADMIN | L | fresh | A missing or doubled audit row, or a writer that stores an address or a secret it should not, is hard to see in review, and eleven source files change at once |
| [AUDITPAGE](hardening-briefs.md#auditpage) The two audit reads answer in pages | Backend | AUDIT | M | fresh | A small, mechanical change with a prototype and a control that catches each wrong page, filter or limit |
| [TOKENS](hardening-briefs.md#tokens) Tokens expire, can be listed and revoked, under one rule | Backend | AUDIT | L | fresh | Expiry and revocation of credentials: an off-by-one, a comparison that lets an unreadable date through, or a guard that breaks four test files is easy to write and hard to see |
| [CLAIMS](hardening-briefs.md#claims) One validated way to write a claim | Backend | AUDIT | L | fresh | The task moves the rules for visibility and disclosure of every stored claim; a rule that looks enforced but is skipped by one entry is hard to notice |
| [CLAIMDB](hardening-briefs.md#claimdb) The claims table refuses a level the code does not know | Backend | CLAIMS, TOKENS | L | fresh | The step rebuilds the table that holds the candidate's claims. A prototype and a control for every rule exist, but a mistake that they miss changes stored data for good |
| [SUBJECT](hardening-briefs.md#subject) Subject verification that a link preview cannot trigger | Backend | CLAIMDB | L | fresh | The task decides who can verify or move the profile, and a wrong result, such as an action on GET or one unchecked entry for an address, passes ordinary tests unnoticed |
| [ENDORSE](hardening-briefs.md#endorse) An endorser sees what they attest, and completion is one step | Backend | SUBJECT | L | handoff from SUBJECT | The task decides what an endorser attests and publishes, and a wrong result, such as a field that is hashed but not shown or a claim without a pressed button, is hard to notice |
| [MAILHASH](hardening-briefs.md#mailhash) The mail to an endorser holds the hash that is recorded | Backend | ENDORSE | S | fresh | One line in one function, with the value already at hand. The tests of the mail exist and get two more expectations |
| [EDGE1](hardening-briefs.md#edge1) One ordered chain at the door: size, credentials, id, log, headers | Backend | ADMIN | L | fresh | The order of the links is a security property: a limit one line too early reads bodies of callers without credentials, and every ordinary test still passes |
| [EDGE2](hardening-briefs.md#edge2) Bound what a stranger can make the server store or do | Backend | EDGE1, AUDITPAGE | L | fresh | Who a ban blocks and which calls leave an audit row are security rules; a wrong result looks fine from outside until the wrong person is locked out |
| [FORWARD](hardening-briefs.md#forward) Old host names forward to the operator's address | Backend | EDGE2, STATS | M | fresh | A prototype exists, and the tests name every way a redirect of this kind goes wrong that planning found; what remains is the place in the chain |
| [MATCHIN](hardening-briefs.md#matchin) Pin the page's bounds and read strangers' input safely | Backend | EDGE1 | L | fresh | Hostile input decides here; a scanner or a process boundary that is almost right passes ordinary tests |
| [MATCHRES](hardening-briefs.md#matchres) Bound concurrency, time and daily spend of an assessment | Backend | MATCHIN, EDGE2 | L | continue MATCHIN, else handoff | The limits guard memory and money; a middleware in the wrong place or a slot that leaks passes most tests and is hard to notice in review |
| [SHUTDOWN](hardening-briefs.md#shutdown) Stop cleanly: drain, mark what was cut, close the database | Backend | MATCHRES | M | fresh | Signal handling across a process boundary, but with a tested prototype and a process test that catches the usual mistakes |
| [MATCHKEEP](hardening-briefs.md#matchkeep) Keep little of a stranger's submission, and not for long | Backend | SHUTDOWN | L | fresh | One step deletes stored data for good, and a missed read path or cleanup path is hard to see in review |
| [MATCHDATA](hardening-briefs.md#matchdata) Public entries go with the claims they used, and the candidate can read and remove each one | Backend | MATCHKEEP, CLAIMS | L | continue MATCHKEEP, else handoff | The task decides what the public can read of strangers' text and of the candidate's claims; a wrong SQL condition or a missed read path is hard to see in review |
| [VERSION](hardening-briefs.md#version) The server says which build it is | Platform | MATCHDATA | M | fresh | A prototype exists, and the exact comparison in the version test and the junk values in the settings test catch a wrong result |
| [CONTAINER](hardening-briefs.md#container) A container that is not root and carries its commit | Lead | VERSION | L | lead session | A privilege drop that only looks right passes most checks, docker behaviour is easy to get subtly wrong, and the check script is the only proof on the real image; the result is security-relevant |
| [DEPLOY](hardening-briefs.md#deploy) GitHub prepares each deployment, the owner approves it | Platform | CONTAINER | L | fresh | The workflow holds the one credential for the live server and cannot be run before it is merged, so a gap shows only there; the test covers the known ones |
| [STATS](hardening-briefs.md#stats) Load, spend and storage in one answer, old mail links gone daily | Backend | VERSION, ENDORSE, EDGE2 | M | fresh | Small and additive; every number is compared exactly with a source that does not use the new code, so a wrong result shows |
| [CLI](hardening-briefs.md#cli) A command line that tells the truth | Backend | TOKENS, ENDORSE | L | fresh | A command that reports success without doing the work is the fault that is hard to notice, and the task sets the rules for reader tokens, claim files and the subject |
| [CLIADMIN](hardening-briefs.md#cliadmin) Admin token and submissions managed from the shell | Backend | CLI, MATCHDATA | L | continue CLI, else handoff | The task decides who holds the admin token, and it is the candidate's only way to read and remove what strangers made public; a success line without the work would be hard to notice |
| [OPSDOC](hardening-briefs.md#opsdoc) Backup, restore, upgrade and move written down and tried | Docs | CLIADMIN, CONTAINER, STATS, EDGE2, DEPLOY, FORWARD | L | fresh | The drill and the page test catch a wrong restore block, but the upgrade and rollback text, the meaning of log lines and the steps marked as not tried are judgement that no check reads, and a wrong sentence there loses data |
| [X1](hardening-briefs.md#x1) Integrate and freeze the doors | Lead | EDGE2, CLIADMIN, MAILHASH, OPSDOC | L | lead session | Lead task: integration and the second freeze |
| [V1A](hardening-briefs.md#v1a) Attack the doors from outside | Security | X1 | L | fresh, independent | A leak or an open admin route stays unnoticed and costs most. A fresh session repeats the attack in V3B |
| [V1B](hardening-briefs.md#v1b) Run the operator's drills | Lead | X1 | L | lead session | A check, on a machine with Docker. A backup that restores nothing is found only on the day it is needed |
| [V1C](hardening-briefs.md#v1c) Add a new instance of each class and see it caught | Verifier | X1 | L | fresh, independent | A check of the central claim of the roadmap: the class is closed, not one instance |
| [E1](hardening-briefs.md#e1) Decide M1 | Lead | V1A, V1B, V1C | L | lead session | Lead task: the gate decision |
| [MCP](hardening-briefs.md#mcp) MCP answers follow the protocol and server faults leave a trace | Backend | EDGE2 | L | fresh | The work is security-relevant (order of the credential check, content of the log) and a wrong code or status is hard to notice: all 513 older tests stay green when the codes change |
| [IDENT](hardening-briefs.md#ident) Identity reads are recorded and limited, tool schemas match handlers | Backend | MCP | L | handoff from MCP | Audit rows, the rate limit and the answer for a hidden claim are security-relevant, and the rule for rows without a token sits in code of another task, where a second copy is easy to write and hard to notice |
| [QUERY](hardening-briefs.md#query) query_career finds stored claims by keyword or type and says so | Backend | IDENT, CLAIMS | M | fresh | The change is about 50 lines with a ready control: 19 cases with exact lists and 30 replayed faults catch a wrong selection, so a wrong result is easy to notice |
| [TONE](hardening-briefs.md#tone) Score and tone are pinned, and the page states the tone | Backend | MATCHDATA, CLAIMS, CLI | L | fresh | The constants decide which texts argue for the candidate, and a weak pin looks exactly like a strong one |
| [DISC](hardening-briefs.md#disc) The public page reveals only what code allows | Backend | TONE, STATS | L | continue TONE, else handoff | It decides what an anonymous visitor can learn about hidden entries, and a wrong table or a weak test passes without anyone noticing |
| [ANSWER](hardening-briefs.md#answer) A model answers query_career from the claims the caller may see | Backend | QUERY, STATS, FORWARD | L | handoff from QUERY | It decides what leaves the server for a model provider and what the server signs; a wrong list or a lost reason still gives an answer that looks right |
| [EVAL](hardening-briefs.md#eval) Build and gate the evaluation of the match prompts | Backend | DISC, ANSWER | L | fresh | A grader or a gate that cannot fail looks exactly like one that passed, and the owner pays for every run that builds on it |
| [EVIDENCE](hardening-briefs.md#evidence) The recruiter prompts treat claim text as data | Backend | EVAL | S | fresh | One sentence in three prompts and one call of a function that exists. The recorded prompts show the result |
| [PAGETEST](hardening-briefs.md#pagetest) Browser code is tested: a sink scan and the real page in jsdom | Backend | EVAL | L | fresh | A test of browser code that passes for the wrong reason is hard to notice: no later check runs a browser, the DOM library is new to the repository and was never run during planning, and these tests guard the page that shows strangers' text |
| [PAGE](hardening-briefs.md#page) The page ends its polling and tells the visitor when the view changes | Backend | PAGETEST | L | continue PAGETEST, else handoff | Focus and announcements are judged in a DOM library without layout, so a test can pass while a browser does nothing, and no later check runs a browser; the task continues the session that built the helper for these tests |
| [CAREER](hardening-briefs.md#career) Export the career object of the spec | Backend | CLIADMIN | M | handoff from CLIADMIN | The document leaves the server for good, so a claim too much cannot be taken back; the comparison with `list_claims` catches that mistake |
| [SPEC](hardening-briefs.md#spec) Spec sections on claims and tokens match the server | Docs | ANSWER, CAREER, ENDORSE, MAILHASH, DISC | L | fresh | A wrong normative sentence reads as well as a right one, and the contract test sees only what it was told to read |
| [SPECAPI](hardening-briefs.md#specapi) Spec sections on the protocol surface match the server | Docs | SPEC, EVIDENCE | L | continue SPEC, else handoff | A wrong normative sentence reads as well as a right one, and the security and privacy items are judgement no check covers |
| [ADMINREF](hardening-briefs.md#adminref) Every admin route has a reference that a test runs | Docs | CLIADMIN, STATS, ANSWER | M | fresh | The route walk and the flow run catch a wrong row, a wrong body field and a wrong status; what remains is the wording |
| [REF](hardening-briefs.md#ref) Contribution rules, security contact and a document check | Docs | SPECAPI, OPSDOC, ADMINREF | M | continue ADMINREF, else handoff | The document walk and the skill cases catch a dead reference and a wrong command; what remains is the wording of rules, which the newcomer check reads |
| [TESTS](hardening-briefs.md#tests) Tests that can fail, on any date and on any machine | Backend | ANSWER, CAREER, PAGE, CONTAINER, REF | L | fresh | A rewritten test that still cannot fail, or a walk that never reaches a handler, looks green, so a wrong result stays unnoticed until someone plants faults again |
| [FAULTS](hardening-briefs.md#faults) The short list of kept faults, replayed by CI | Backend | TESTS | L | continue TESTS, else handoff | A runner that calls a surviving fault caught looks green, and choosing the faults needs judgment, so a wrong result stays unnoticed until someone plants faults by hand |
| [FIXES](hardening-briefs.md#fixes) Correct the small faults the gates left open | Lead | E1, FAULTS | L | lead session | Lead task: narrow corrections across several files, each already described with a reproduction |
| [README](hardening-briefs.md#readme) README and manifesto say only what exists, proven by a test | Docs | FIXES, FAULTS, OPSDOC, E1, EVAL | L | fresh | The last text before the freeze joins the notes of all tasks. The tests catch a wrong example or a dead reference, but whether a sentence overstates what exists is judgement |
| [PIN](hardening-briefs.md#pin) Freeze the release candidate | Lead | README | L | lead session | Lead task: the last freeze, and the history that is published |
| [V3A](hardening-briefs.md#v3a) Measure the scorecard: structure, tests, process | Verifier | PIN | L | fresh, independent | A check, run again from nothing on the release candidate |
| [V3B](hardening-briefs.md#v3b) Attack the release candidate from outside | Lead | PIN | L | lead session | The last look at disclosure and access before the owner deploys. A fresh session repeats the attack of V1A with its own list |
| [V3C](hardening-briefs.md#v3c) Measure the scorecard: operations and data | Lead | PIN | L | lead session | A check, run again from nothing on the release candidate |
| [V3D](hardening-briefs.md#v3d) From the README alone: first claim over MCP, then three changes | Lead | PIN | M | lead session | Ordinary work on purpose: the test is whether an unprepared reader gets through |
| [V3E](hardening-briefs.md#v3e) Kept strengths and fresh planted faults | Lead | PIN | L | lead session | A check. Faults the producers did not think of are the only fair test of their tests |
| [V3F](hardening-briefs.md#v3f) Measure the scorecard: protocol and model use | Verifier | PIN | L | fresh, independent | A check, run again from nothing on the release candidate |
| [EXIT](hardening-briefs.md#exit) Decide and hand over | Lead | V3A, V3B, V3C, V3D, V3E, V3F | L | lead session | Lead task: the final decision and the hand-over to the owner |

## Rules for every task

The tasks run on a task board, each in a session and a checkout of its own. These rules go into every order. Your order from the board and your brief win over them only where they are stricter, except for commits, see rule 9.

1. Change only the paths in your brief. If you need another path, a new dependency or a change to a decision, commit your partial work in the form of rule 9 and end with `QUESTION`: name the path or the decision, the reason and your proposal.
2. Use Node 22. Run `npm ci` in your checkout before you start. Run `npm run verify` before you finish. Before GATES has built that command, run `npm test`, `npm run build` and `npm run check:skips`.
3. Write the control first and show it failing on the code as you found it. Then fix. Then remove the fix again, in a private copy or with a reverse patch, and show the control failing. Report all three results, and report the planted fault as file, exact search text, replacement and the test file that must fail, so that anyone can plant it again.
4. Close the class, not the instance. If your brief names one place and you find the same fault in a second place, fix it there too if the path is yours, and report it if it is not.
5. Keep what is strong today, see "Kept strengths" in the facts. If your change touches one of them, run its guard and report the result.
6. No secret, personal data, claim content or local path goes into code, tests, logs, summaries, messages or commits. Use invented fixtures. **What lies in your checkout and is not ignored by Git goes to a public branch within minutes.** So keep trials, private copies, databases and logs in a folder of your own under `/tmp`.
7. Do not push, deploy, send mail, call a paid model or change anything on GitHub or Fly. Do not read or copy the owner's data files: `data/`, `.local/`, any `*.db` file, any `*.env` file. Use a temporary database, start servers with `env -i` and only the settings they need, and stop what you started. No `git stash`, no `git clean`, and delete no branch or tag. Lead tasks push only what their brief names.
8. Follow `CLAUDE.md` and the patterns of the repository: a capability that is not configured is `undefined` and the route checks for it, time comes in as a parameter, storage sits behind a repository class, a test names the behaviour it protects and why it matters.
9. **This rule tells you to commit, although your order says that you need not.** Commit in small steps with one purpose each, and add files by name. The board also saves your work by itself, in commits that carry its own task number. Those are left out later: PIN builds the final history from your commits alone. So at the end every change stands in one of your commits, and `git status --short` prints nothing. If you go on with work that an earlier session began, `git log -1` can show a save of the board: then compare your files with your last own commit, and commit what only the save holds. Never amend, rebase, squash or reset. If a message went wrong, write the right one into your summary.
   - The subject starts with `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `build:` or `chore:`, and every commit has a body of at least one sentence that says why. A commit of more than 400 changed lines says why it is that large. A commit that removes a test names it and says what protects the behaviour now.
   - A commit that changes authentication, visibility, disclosure or limits carries the literal word `auth`, `visibility`, `disclosure` or `limits` in its subject. That holds for every commit that changes a guard in one of these files: `server/src/admin/routes.ts` and `auth.ts`, `server/src/storage/tokens.repo.ts` and `ip_guard.repo.ts`, `server/src/domain/visibility.ts` and `validators.ts`, `server/src/match/evaluate.ts`, `server/src/app.ts`, `compose.ts`, `config.ts`, `server/src/mcp/transport.ts`. If you move or split such a guard, the new file counts too: name it in your summary.
10. Fail loud. A check that could not run is open, never passed. Separate what you saw from what you conclude. "Not observed" is a valid result.
11. Your summary is the hand-over. It names the changed files, your commits, the commands with their results, the three results of the control, the planted faults, open risks and questions, and the notes for later tasks that your brief asks for (README notes, spec notes, decision notes, CLI notes), each under the ID of the task that needs it. Later tasks see nothing else of you. Rule 6 holds for it.
12. If you find a fault outside your brief, report it with the shortest reproduction. Do not fix it.
13. Outside `specs/plans/` nothing that you write names this roadmap, a review, a finding, a task or a scorecard row: no code, comment, test, document or commit message. The folder name `specs/` in ignore rules, in the tests that read them, and in the sentence that says where plans live is allowed. The code is reviewed again later by a session that must not know this list. Say what the change does and why. Do not change `specs/`, except for the record where your brief lists it.
14. If your change pushes coverage under a floor, add tests. Do not lower a floor. One exception: DEPS may measure the floors again if the new test runner counts differently. If an existing test pins behaviour that your brief changes, change the test and say why. If its file is not among your paths, ask as in rule 1.
15. Your brief may name files that an earlier task creates. If the interface you find differs from the brief, follow the code when the rule of the brief still holds, and report it. If the rule cannot hold, ask as in rule 1.
16. If you build, read the section "Facts" of `specs/plans/hardening-briefs.md`, the findings your brief names in `specs/plans/hardening-findings.md`, and your input files. Read no brief of another task.
17. If you check (V0A to V3F), your judgement has to be your own:
    - Do not open the briefs file, the folder `specs/plans/hardening-inputs/` or the summary of a builder before your own list and results are written, and later only where your brief says so. The checkout holds these files, and nothing but this rule keeps you from them. If you have seen one too early, say so in the report.
    - Work in a clone: `git clone -q . /tmp/<name>/repo`, then in it `git sparse-checkout set --no-cone '/*' '!/specs/'`. Plant faults only there. Commit nothing in the checkout itself.
    - Name the commit you checked. Your summary is the report.

**Words in the briefs.** Most briefs were written for a run with a lead who hands out the work. On the board they mean this:

| The brief says | It means |
| --- | --- |
| Ask the lead, return the question, stop and tell the lead | If you cannot go on without the answer, end with `QUESTION`. Otherwise go on and put the point under "For the owner" in your summary |
| Hand over, hand-over, report to the lead, notes for a task | Your summary, see rule 11 |
| The hand-over of a task, `handovers/<ID>.md`, the folder or path that the lead gives you | Call the tool `get_board` of the server `board` with `{"tasks": ["<ID>"]}`, with the ID as in this roadmap, and read `result.summary`. In a session without this tool use the call under "Lead tasks" in the briefs file |
| Your worktree, the main checkout | Your checkout |
| After the merge, the lead merges or pushes | The board brings the work of your prerequisites into your checkout before you start. The branch of your task is pushed by the board |
| If the start request allows or asks for it | Nothing beyond the plan was asked for. Leave the option out |
| The tag `full-scope-2026-12` | If your checkout does not have it, the commit `b68ef20490e951804724bdff8b6fca61b83386b2` |
| Docker, building or starting the image | The containers of the board have no Docker. Do everything else, and name what is open for X0, X1 or PIN, which run it. Tasks with the owner Lead run on a machine with Docker |

## Verification

### Commands

GATES provides the first two, FAULTS the third, EVAL the fourth. All run from the repository root on Node 22. Later tasks add checks to them, no new entry points.

| Command | Checks |
| --- | --- |
| `npm ci` | Clean install from the lock file |
| `npm run verify` | Lint, type check including tests, build, all tests with the coverage thresholds, the skip check and the document checks. CI runs the same command on every push |
| `npm run mutants` | Replays the committed list of planted faults on a temporary copy. Fails when a fault survives or its search text no longer matches. From FAULTS on |
| `npm run eval` | The evaluation of the match prompts. It uses a stub model and checks the harness. `npm run eval:paid` asks a real model and is an owner step |
| `npm test -- <file>` | One test file |
| `docker build -t assay:candidate .` | The image, as CI builds it |
| `python3 -B <create-roadmap>/scripts/check_plan.py specs/plans/hardening-tasks.json` | The manifest: schema, brief links, write conflicts and a preview of the order. Its preview counts the tasks of one lead one after the other |

Before GATES has built `npm run verify`, a task runs `npm test`, `npm run build` and `npm run check:skips`.

### Freeze, fail, repeat

1. X0, X1 and PIN run the commands in a fresh clone, record one candidate commit and hand on a commit that differs from it only in the record.
2. All checks of one batch start on exactly this commit, each in its own checkout.
3. A checker writes its checks from the scorecard, the spec and the documents before it looks at the builders' tests. It changes nothing in the repository.
4. Every check has a control: the same check on a version with the fault in place has to fail. A check without a control does not count.
5. After a failure the fault is fixed, a new commit is frozen and the whole batch runs again in new sessions. Where a row asks for faults or cases of the verifier's own, the repeat adds new ones that the builder has not seen.
   **Way back:** the gate ends with a question, so nothing behind it starts. The board does not reopen a finished task, so the owner, or a session that the owner asks, adds new tasks to the manifest:
   - `<ID>FIX`, after the frozen commit's task, with the paths of the fault and a short brief of its own in the briefs file. It has the owner role and the size of the task that caused the fault.
   - The freeze and each check of its batch again, for example `X1R` after `X1` and the fix, and `V1AR`, `V1BR` and `V1CR` after `X1R` with a new batch name. They point to the same briefs as before. For PIN the new `PINR` adds the new commits to the final history if it was pushed, and builds it again if it was not.
   - These checks as further prerequisites of the gate.

   Then the owner previews and sends the manifest again, which adds the new tasks and changes the open gate, and answers the question. The answer names the new freeze and the new checks, which take the place of the old ones in the gate's brief. The gate waits for them and starts again on the new commit. Tasks of M2 that ran meanwhile stay as they are, and the fix meets them in FIXES. If the board stops FIXES there because its prerequisites do not merge, send it once with `after` holding only FAULTS and answer. When it has saved one commit, add E1 again and send: its next start gets the merge to resolve.
   **Small defects do not stop the rest:** if a fault most likely changes only internal logic and no interface, the gate accepts the milestone with the finding named as open, and the following tasks start. FIXES corrects it before the release candidate. This never holds for a fault in authentication, visibility, disclosure, limits, backup or upgrade, and never for a gate that fails to catch its planted fault.
6. A check that could not run is open. It never counts as passed.

### Rollback

- **Code:** the tag `full-scope-2026-12` marks the state before the cut, with the seven fixes. In the final history every task stands as its own commits in a row, so reverting them removes one task. Nothing is pushed to `main` by the run, and the work branch does not change before PIN. To stop the run, pause the project on the board.
- **Data:** the run never touches the owner's databases. An older build does not notice that a database was migrated. It opens it, writes to it and fails later. So never start the previous image before the copy from before the upgrade is back in place. The owner takes that copy before the first deployment, as `docs/operations.md` describes after OPSDOC, and V1B tries the whole way back with invented data. The local databases of the owner's checkout too: the first start of the development server or the first `cairn` command after the branch was pulled upgrades them for good, so copy them first.
- **Removed features:** they are in the tag. Restoring one means a new branch from the tag and its own roadmap, not a revert in this one.
- **At the end:** EXIT hands the owner the way back for each owner step.

### Final decision

EXIT decides with the scorecard alone. The owner decides about merge, deployment and the new review.

### Notes of the owner

**1 January 2027: M0 accepted as an exception.** E0 accepted the commit `1c534be18052d53b7890555636dba42414f94224` with five open findings. The code is right in all five; a test or a check is missing. Read strictly, the rule on small defects does not cover the second, fourth and fifth, and the third misses a number of SC21. The summary of E0 on the board holds each planted fault.

| Finding | Goes to |
| --- | --- |
| No test that the server refuses to start without `SUBJECT` | FIXES |
| No test that the counts of the daily limits survive a restart | EDGE2 |
| The floor for branches in `src/match` lies 2.37 points below the measured value, 2 are allowed | TESTS |
| A test file for the runner of Node without `.test` in its name is not noticed | FIXES |
| Two ways to swallow errors in the workflow pass `gates.test.ts` | FIXES |

Two gaps in the guards of kept strengths had no order yet: MATCHRES now shows that a submission does not wait for the model, and MATCHIN that a page with many closed tags is read fast. TESTS takes test lists that are empty only at run time, and OPSDOC what the first upgrade leaves on the volume.

**1 January 2027: two rows of the scorecard made more exact.** SC5 now says that the linter leaves out `specs/` on purpose, because plans live there and no code. SC46 now allows `server/test/check-skips.mjs` to name `specs/`, because the skip check has to leave that folder out. No pass mark changed.

| `hardening-scorecard.md` | SHA-256 |
| --- | --- |
| Before | `6ea8f57d172ac4d6a8b4a6e458209f31c06535b9add0c99bd16b94ba9743adc1` |
| After | `a11444af9f01ff3d46632f5f5deb759a6a6b59547a9f121cd31909fca04437ef` |

**2 January 2027: the hash in the mail.** DEC43 says that an endorser can compare the hash of an endorsement with the one in their mail. SPEC found that the mail holds none. The owner keeps the decision, and MAILHASH makes it true before SPEC goes on and before X1 freezes. CONTAINER may also change the one line of `server/test/unit/gates.test.ts` that names `ban list`, because its order asks for the new form of that call.

**2 January 2027: claim text in the recruiter prompts.** SPECAPI found three prompts that do not tell the model to treat claim text as data, as SC37 demands. The owner took its proposal: EVIDENCE closes the gap first, then SPECAPI goes on. No paid evaluation had run before, so none has to be repeated.

## Review record

Sessions that had not written the plan checked it against the repository and the skill texts. They ran the checker, replayed prototypes and planted faults on private copies, and changed nothing here.

| Round | Reviewers | Result | What changed most |
| --- | --- | --- | --- |
| 1 | 13 | 137 objections: 7 blockers, 71 major, 59 minor | A series of pull requests instead of two very large ones. The way back from the first deployment. Memory and time bounds that had been measured wrongly. Checks split so that one session can finish each. Decision records with reasons |
| 2 | 7 fresh ones | 82 objections: 0 blockers, 31 major, 51 minor | The push takes exactly the checked commit. Restore steps that stop by themselves. Checkers no longer get the builders' planted faults. Evaluation cases and marks cannot be loosened unseen. DEC42 and DEC43 |
| 3 | 1 fresh one, on the changes of round 2 | 20 objections: 0 blockers, 5 major, 15 minor | The rows on a full volume and on commit messages |
| 4 | 3 fresh ones, on the changes for the owner's answers | 54 objections: 5 blockers, 27 major, 22 minor | Merges to `main` only after EXIT. The order of the branch rule. The token after the first upgrade. Checkers work on a sparse checkout. Texts unfit for publication are gone. More controls for the model answer. The author answered these objections; no fresh session read the last corrections |
| 5 | 1 fresh one | 15 objections: 1 blocker, 7 major, 7 minor. The plan had been moved from one supervised session to the task board on 31 December 2026 | The final history was tried with the board's scripts on an invented repository and corrected. Private files stay out of the board's logs. The way back, answers and granted paths. Install, tests and build ran in a container like those of the board, and a local copy of the board took all tasks and a repeat after a failed gate. No fresh session read the last corrections |

Not taken over: a write probe behind `/healthz` (DEC39), and a lower default for the database ceiling (the upgrade notes tell the operator to extend the volume first).

Not checked by anybody: everything on Fly and in GitHub's deployment environments, the container image, the real package upgrades of DEPS, the memory figures under a real limit of 512 MB, and the behaviour of a real model.
