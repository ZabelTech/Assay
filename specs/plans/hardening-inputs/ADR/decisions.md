# Decisions, DEC1 to DEC43

One entry per decision: what is decided, why, and which options were not taken.
The ids of the form DECn stand here only so that you can match entry and record. They do not go into a record. Other records are cited by number, a row of the table record as `0013, <subject>`.
Write each record in your own sentences. If the lead gives you a newer list, that one wins.
`Why` holds the reason that was given when the decision was made. Do not add another one. Where it says `The owner's choice`, the owner gave no further reason: write that, and the consequence that stands there, and invent no motive.

## Which record holds which decision

Twelve decisions shape the system and get a record of their own. The other 31 are rows of one record, 0013. Numbers follow the order of writing. Records written later go on from 0014.

| Record | Decision |
| --- | --- |
| 0001 | DEC1 |
| 0002 | DEC2 |
| 0003 | DEC3 |
| 0004 | DEC4 |
| 0005 | DEC5 |
| 0006 | DEC6 |
| 0007 | DEC11 |
| 0008 | DEC13 |
| 0009 | DEC17 |
| 0010 | DEC18 |
| 0011 | DEC23 |
| 0012 | DEC28 |
| 0013 | DEC7, DEC8, DEC9, DEC10, DEC12, DEC14, DEC15, DEC16, DEC19, DEC20, DEC21, DEC22, DEC24, DEC25, DEC26, DEC27, DEC29, DEC30, DEC31, DEC32, DEC33, DEC34, DEC35, DEC36, DEC37, DEC38, DEC39, DEC40, DEC41, DEC42, DEC43 |

Subjects of the 31 rows, in this order: Tone and score, Paid evaluation, Daily totals, Server without mail, Manual verification, Admin token, Reader token lifetime, Protocol error codes, Admin API, Export format, Score thresholds, Container user, Lint in tests, Place of records, Steps of the owner, Planted faults, Hosted service, Security contact, Browser script tests, Polling, Operator numbers, Claims table rules, Mail link rows, Deployment, What an endorser is told, Daily clean-up, Health check, Extent of the recruiter page, Audit of the command line, Reads without a trace, Hash of an endorsement.

## DEC1

- Record: 0001
- Decided: Scope cut. Removed and kept under the tag `full-scope-2026-12`: the server-side intake path (import pipeline, corpus, drafts, conflicts, evidence upload and store, source adapters, structurer, verifier, the OAuth and web-search stand-ins, the page `/app`), the Codex CLI engines, the whole wiki and the handle routes. What stays: the MCP read path, claims, tokens, subject verification, endorsements, the admin HTTP API, the CLI, the recruiter page and the page `/cv`. `/cv` keeps only its built-in composer, which arranges stored claims by fixed rules, without a model, without research and without the wiki.
- Why: The documented way to fill a profile, the skill and the CLI, uses none of the removed parts, and the shipped image cannot run the Codex engine. Hardening them would cost weeks for code nobody depends on. That `/cv` stays is the owner's choice. The consequence: the page has to be repaired before it can ship, and it is one more surface behind the admin token.
- Not taken: (a) Remove `/cv` as well: less code to maintain, and no page that turns the claims into a document. (b) Keep the removed code switched off behind one setting: saves no work, because it still ships and has to be maintained. (c) Finish and harden everything: about 15 to 20 working days, 6 to 8 of them for the intake path, 5 to 6 or more for the Codex engines, about 4 for the wiki.

## DEC2

- Record: 0002
- Decided: A model writes the answer of `query_career`, for every caller, within a daily total. The answer is one derived claim that names the model and the stored claims it rests on; those stand next to it in the result, and the derived claim is never stored. The model gets only the claims this caller may see, marked as data. Code checks every claim id the model cites against that list. Without a model key, and when the total is used up, the model fails, answers too late or names a source it was not given or none at all, the caller gets a retrieval by keywords and no error, and the result says which of the two it is and why. The retrieval returns the matching claims and no derived claim. Words that name a type of claim, such as projects, education or talks, in the singular too, find claims of that type. A question that matches nothing returns no claims and the number of claims per type that this caller may see.
- Why: The owner's choice. The consequence: a second public path to a model. It needs a daily total, a deadline and a rule in the specification that claim text is data and never an instruction.
- Not taken: (a) No model, the retrieval by keywords alone: no spend and no deadline, but on 18 ordinary recruiter questions the plain keyword rule found 11 of 20 wanted claims; with type words and counts it found 15 of 20 and returned 9 unwanted ones. (b) A model picks claim ids, code checks them, and no text is generated: better hits than keywords, but no answer in words, and every question costs a model call all the same.

## DEC3

- Record: 0003
- Decided: The MCP layer stays hand-written and is brought to conformance. The official SDK becomes a development dependency and is used as a real client in one test.
- Why: The surface is five methods plus `ping`, without state. The SDK would not take over the parts that matter here: the error boundary, the request id, the token gate and the rule for GET stay own code either way.
- Not taken: Move the transport to the SDK: rewrites `server/src/mcp/transport.ts` and most of its tests, and ties the zod version to the SDK's range.

## DEC4

- Record: 0004
- Decided: Highscore: an entry is listed and can be opened as soon as its assessment is finished. Nobody approves it. Questions asked later and their answers appear in it too. The candidate can remove an entry with the CLI, and it ends with the storage period. An entry disappears while a claim it used is gone or less visible than before, and nothing is shown before the subject is verified.
- Why: The owner's choice. The consequence: what a stranger submits, a company name for example, is public before the candidate has read it, until the candidate removes it or the storage period ends. The page says so before somebody submits.
- Not taken: (a) Publish an entry only after the candidate approved it: nothing is public unread, but every entry waits for the candidate. (b) Ranking only: no entry can be opened, the list shows title, company and score.

## DEC5

- Record: 0005
- Decided: Strangers' submissions: no PDF file is stored, only the text that was evaluated. A failed run keeps nothing. Everything is deleted after `MATCH_RETENTION_DAYS`, default 90, minimum 1.
- Why: The file would be stored only to be shown again, and nobody checks its visible pages. One period for everything is one rule that can be told to the person who submits. The number 90 was chosen, not derived.
- Not taken: (a) Keep the file and serve it in pieces: more code and a second copy of other people's personal data. (b) Keep the entries of the highscore until the candidate removes them and let only the rest expire: one more condition.

## DEC6

- Record: 0006
- Decided: The anonymous recruiter page uses `public` claims in full. It uses `permissioned` and `confidential` claims in the same way as each other: the call that computes the score reads them in full, and in text they appear only through the wording the candidate approved. A claim of these two levels without such a wording counts for the score and its content appears nowhere. A wording must not repeat the hidden text; one check covers both levels. The 8-word quote check and its retry go. Endorsements are stored as `permissioned`, so a new one counts for the score at once.
- Why: Code decides what a visitor may read, not an instruction to a model: the calls that write for the visitor never get the hidden text. That `permissioned` counts on the page is the owner's choice. The consequence: on the page `permissioned` and `confidential` do the same and differ only over MCP, where a token can open the first and nothing opens the second.
- Not taken: (a) Leave `permissioned` claims out of the page: scores drop for a profile with such entries, because it is the default level, until the candidate has set their level again. (b) Keep the paraphrase by the model and document it: leaves a model to decide what a visitor may learn. (c) Paraphrase only for visitors with a token: a new feature.

## DEC7

- Record: 0013, row `Tone and score`
- Decided: The page says in plain words that the tone of the text follows the score. The line `"spin": null` goes from the page and from the preview image.
- Why: The friendlier tone is a documented and tested feature. What was wrong is that visitors were not told.
- Not taken: Remove the friendlier tone above 66 points instead, so that the old line becomes true.

## DEC8

- Record: 0013, row `Paid evaluation`
- Decided: An evaluation with a real model exists as `npm run eval:paid`; `npm run eval` checks the harness with a stub model and spends nothing. One paid run costs about 100 to 150 model calls. Its result file is committed, and every paid run, also a failed one, is added to a committed log. It is built and tested with a stub model. Only the owner starts a paid run.
- Why: No API key lies in CI and no pull request costs money, and still no prompt can change unnoticed.
- Not taken: Also a workflow on GitHub that the owner starts by hand, with the API key as a secret: a little more work, and a secret in the repository settings.

## DEC9

- Record: 0013, row `Daily totals`
- Decided: Model spend has a daily total across all visitors and callers: 50 assessments, 250 follow-up questions and 250 model answers of `query_career` a day by default, each a setting.
- Why: A limit per address does not bound the whole bill, a total does. The price is that one network can use up a day. Why these numbers: plenty for one candidate, and a lower worst-case bill now that strangers can use one more paid feature.
- Not taken: Higher numbers: 200 assessments and 1,000 follow-up questions a day were planned first. Or a limit per address only.

## DEC10

- Record: 0013, row `Server without mail`
- Decided: Without mail settings the server sends no mail: the routes that need mail answer 503 and the start log says that mail is off. Tests pass a capturing mailer explicitly.
- Why: It is how the server already treats a missing model key, the documented installations keep starting, and the API no longer reports a mail it did not send.
- Not taken: Refuse to start without mail settings: every installation then needs a mail account, also one that never verifies anything.

## DEC11

- Record: 0007
- Decided: Mail links never act on GET or HEAD. GET shows a page, POST completes. Subject links expire after 24 hours, endorsement links after 30 days, and a newer link replaces an older one. The typed-code method `code_return` is removed.
- Why: Mail scanners and link previews open links with GET, so a GET must not act. A link in an old mailbox must not be able to create an attestation for ever. Nothing in the repository uses the typed code.
- Not taken: Other lifetimes. Endorsement links without an end date, as issue 7 records.

## DEC12

- Record: 0013, row `Manual verification`
- Decided: `cairn subject verify` stays as a shortcut for the operator's first start. It is labelled `x:manual_cli`, and the label is visible through the admin API.
- Why: On a self-hosted server the operator controls the database, so a mail challenge proves nothing more. An honest label costs little. Mail set up before the first start would cost every new operator.
- Not taken: Require the real mail challenge and keep the shortcut behind `--force`: depends on mail being set up before the first start.

## DEC13

- Record: 0008
- Decided: No automatic bans. The threshold, its two settings and the stored violations go. Daily limits and the MCP rate limit stay and answer 429 or `rate_limited`. A ban set by hand with the CLI stays and blocks anonymous POST requests only, never a token holder, the admin API or a verification link. MCP calls without a token write no audit row; the recruiter page writes one row per finished assessment and per answered question. `audit_log` keeps the newest 100,000 rows.
- Why: A request over the limit is refused before any model call, so a ban saves little, and it can lock out people who share an address. A caller without a token can receive no permissioned data, which is what the spec asks to log. A bound on the number of rows holds at any rate of calls.
- Not taken: Keep automatic bans, narrowed to anonymous POST requests, with a rule that never bans a shared address: about half a day more. It rests on an assumption about the addresses Fly and Docker present that nobody could test, and it saves little, since a request over the limit is already refused before any model call.

## DEC14

- Record: 0013, row `Admin token`
- Decided: The admin token expires 90 days after creation and can be shown without its secret, rotated and revoked with the CLI. `DEV_BYPASS_ADMIN_AUTH` is removed.
- Why: A token without an end stays dangerous after a leak. Without the bypass no condition around it can be wrong.
- Not taken: Another lifetime. Keeping the bypass behind guards costs about half a day and six tests for a switch that only pages on the operator's own machine used. Of these `/cv` stays, and it asks for the admin token.

## DEC15

- Record: 0013, row `Reader token lifetime`
- Decided: Reader tokens live at most 365 days, in the API and in the CLI, from one rule. This answers issue 14.
- Why: Two interfaces that issue the same token need one rule. The API already had this one.
- Not taken: No upper limit in the CLI: the two interfaces then keep different rules.

## DEC16

- Record: 0013, row `Protocol error codes`
- Decided: Protocol errors use the JSON-RPC standard codes -32700, -32600, -32601 and -32603. A fault of the server is never reported as the caller's mistake. The Cairn codes keep their numbers.
- Why: A client has to tell its own mistake from a fault of the server, and the base protocol fixes the codes for that.
- Not taken: None worth offering: the present behaviour contradicts the base protocol.

## DEC17

- Record: 0009
- Decided: The server is single-tenant: one candidate per installation. The documents say so.
- Why: The spec and the data model are built for one subject per server.
- Not taken: Several candidates per server: a different data model and a project of its own.

## DEC18

- Record: 0010
- Decided: The spec is brought in step with the server: token-required mode is a conforming way to run, the JSON-LD context is informative in version 0, `subject` stays on every claim with a privacy note, and the fourth visibility level is described as local to this server.
- Why: The deployment relies on the behaviour the old text did not describe, and an implementer can only build from a text that matches a server.
- Not taken: Change the server to the old spec text instead: removes behaviour the deployment relies on.

## DEC19

- Record: 0013, row `Admin API`
- Decided: The admin HTTP API is a supported interface. It gets a reference with one row per route and the four flows as commands, and a test compares the reference with the route list in both directions.
- Why: Verification by mail and endorsements can be started only through this API. Without a reference nobody can use them.
- Not taken: Declare it internal with one README paragraph: two hours instead of half a day, but verification by mail and endorsements then have no documented entry.

## DEC20

- Record: 0013, row `Export format`
- Decided: `cairn career export` writes the career object of spec section 5 as a file. The server does not serve it. `cairn claim export` and `claim import` keep the list of claims, for backups. Spec and README say so, and a test proves the round trip of the list.
- Why: The owner's choice. The consequence: two formats with two purposes. The career object is for others to read. It cannot carry private and confidential claims, so it is no backup; the list can, and the documented publishing flow reads it.
- Not taken: (a) Describe the career object and export nothing. (b) Make the career object the only format of export and import: it changes the file format of the documented publishing flow, and a backup would lose private and confidential claims.

## DEC21

- Record: 0013, row `Score thresholds`
- Decided: The score thresholds 66 and 33 are product constants pinned by tests.
- Why: Nothing asks for them as settings.
- Not taken: Settings: nothing asks for them.

## DEC22

- Record: 0013, row `Container user`
- Decided: The container starts as root only to make `/data` writable for the user `node`, then drops to that user.
- Why: The quick start mounts a host folder that Docker creates as root. A `chown` that somebody forgets would end every first start in a crash loop.
- Not taken: A plain `USER node` and a documented one-time `chown`: simpler, but the README's quick start mounts a host folder that Docker creates as root, so the first start would fail.

## DEC23

- Record: 0011
- Decided: Schema changes are named migration steps. An old database is never emptied: the tables of removed features stay in place and are no longer read.
- Why: Deleting tables would destroy data and would leave no lossless way back to the version before.
- Not taken: Drop the unused tables as the first step: destroys data and makes the way back to the previous image lossy.

## DEC24

- Record: 0013, row `Lint in tests`
- Decided: Lint reaches zero. Two rules, `noNonNullAssertion` and `noExplicitAny`, are off for files under `server/test` only, with the reason in a decision record. Nothing else is switched off, and no suppression comment stands without its reason on the same line.
- Why: Tests assert on parsed JSON bodies and on rows they have just created. There the two rules ask for a day of edits that change no behaviour.
- Not taken: Fix all 230 places in the tests by hand: about a day of edits that change no behaviour.

## DEC25

- Record: 0013, row `Place of records`
- Decided: Decision records live in `docs/decisions/`. The plan of this work and its working papers are part of the repository too, under `specs/plans/`, and public from the start. A record has to stand without them.
- Why: The server is not in real use yet, so open faults that the working papers describe are no danger.
- Not taken: Keep the working papers outside the repository: they describe unfinished work and go out of date.

## DEC26

- Record: 0013, row `Steps of the owner`
- Decided: An automated session never merges into the default branch, never deploys, sends mail, calls a paid model or changes a setting on GitHub. It may push the work branch, one tag and a throw-away branch that shows CI failing, from the start of the work and as it is built. The owner opens and merges pull requests, sets the branch rule and approves every deployment; the first upgrade the owner does by hand.
- Why: These steps change the live server, are public statements of the owner or cost money. A push shows unfinished work and lets the checks of CI run on it. That it is allowed from the start is the owner's choice.
- Not taken: A session that may merge and deploy on its own, or one that may never push: the checks of CI would then stay unseen until the owner pushes.

## DEC27

- Record: 0013, row `Planted faults`
- Decided: A change that adds a rule proves its test with a planted fault: the fault goes in, the test fails, the fault goes out. One short list of the faults that guard access, visibility, disclosure, limits and stored data is kept with a small runner, `npm run mutants`, and CI runs it.
- Why: A test that cannot fail looks like one that passes. Without a kept list nothing replays the faults later, and with a list per change the search texts break.
- Not taken: (a) No kept list: nothing replays the faults later. (b) A list per change: search texts sit in lines that later changes rewrite, so the lists break.

## DEC28

- Record: 0012
- Decided: The recruiter page is a demonstration of what a reader of the protocol can build. The protocol and its reference server stay the product.
- Why: Others can build on the protocol. The page is the one part a visitor can try without a client. The repository does not record why the page was built when it was: say that in the Context.
- Not taken: Record the page as the main direction: README and manifesto then lead with it, and the spec becomes its foundation instead of the product.

## DEC29

- Record: 0013, row `Hosted service`
- Decided: README and manifesto say that a demo runs at `assay-demo.fly.dev`. With the final release it moves to `assay.bot`, and the old address forwards. A hosted service for other candidates is described as planned, not as existing.
- Why: The demo runs, as the owner states. No hosted service for others exists.
- Not taken: Describe the hosted service as running, or say nothing about it.

## DEC30

- Record: 0013, row `Security contact`
- Decided: `SECURITY.md` names GitHub's private vulnerability reporting as the channel and no mail address. The owner switches that feature on.
- Why: A report stays out of the public issues, and no personal address has to be published.
- Not taken: A mail address of the owner's choice.

## DEC31

- Record: 0013, row `Browser script tests`
- Decided: `jsdom` is a development dependency for the tests of the browser script: they run the real page and the real page script. It does not reach the container. A text scan for HTML sinks stays beside it.
- Why: Focus, labels, polling and the display of hostile text can be tested only against the real page and its script.
- Not taken: (a) `happy-dom`: one package with its own types; its handling of focus is said to be looser, which nobody measured. (b) No library: a text scan and a hand-written stand-in; focus, labels and the display of hostile text stay untested. (c) A real browser in CI: the only option that shows layout and real focus; it adds a download of several hundred megabytes to every run.

## DEC32

- Record: 0013, row `Polling`
- Decided: The page asks for a result every 2.5 seconds for 2 minutes, then every 10 seconds, and stops after 10 minutes with a sentence that says how to come back.
- Why: A normal assessment appears as fast as before, and a page left open no longer asks without end: at most 97 requests instead of 241 in 10 minutes.
- Not taken: (a) Slow down from the first request on: fewer requests, but a finished assessment can appear up to 10 seconds late. (b) Other numbers, for example a stop after 6 minutes.

## DEC33

- Record: 0013, row `Operator numbers`
- Decided: `GET /admin/api/stats`, behind the admin gate and read only, returns uptime, version, requests by status class since the start, model calls and tokens since the start, today's totals against their limits, stored submissions and the size of the database. It holds no content and no address. The page `docs/operations.md` says which numbers to watch.
- Why: Without numbers the operator has to count log lines to see that the server fails, what the model costs or that the database is full.
- Not taken: A metrics library with an exporter, or tracing: more than a server with one process and one operator needs. No numbers at all: the operator has to count log lines.

## DEC34

- Record: 0013, row `Claims table rules`
- Decided: The claims table refuses what the code does not know: a migration step rebuilds it with CHECK constraints on visibility and attestation level (`derived` is refused) and on the agreement of the columns with the stored JSON body. If a stored row breaks a rule, the step changes nothing, the start is refused and the message names the claim ids. The step never rewrites a claim.
- Why: A write that goes past the code, or a row from before the rule, would otherwise stay unnoticed.
- Not taken: (a) Check in the code only: a write that goes past the code, or an old row, stays unnoticed. (b) A trigger: the rule then stands beside the table and not in it. (c) Repair a wrong row during the upgrade: the server would change what the candidate wrote.

## DEC35

- Record: 0013, row `Mail link rows`
- Decided: Rows of mail links (subject and endorsement challenges, which hold names and addresses of third persons) are deleted 30 days after they were completed, replaced or expired. An open request ends with its link (24 hours or 30 days), so an unanswered endorsement request is gone after 60 days at the latest. An endorsement that became a claim stays.
- Why: The rows hold personal data of third persons that nobody needs later. The 30 days leave the operator something to look at when an endorser asks.
- Not taken: Keep the rows without an end, or delete them as soon as a link is used: the first keeps personal data nobody needs, the second leaves the operator nothing to look at when an endorser asks.

## DEC36

- Record: 0013, row `Deployment`
- Decided: After a merge to `main`, and after CI has built and tested the image, GitHub prepares the deployment of exactly that image, by digest. It waits until the owner approves it with one click. The first upgrade is done by hand, with the commands in `docs/operations.md`. The Fly token can change this one app only and lies in the GitHub environment that asks for the approval.
- Why: The owner's choice. The consequence: a credential for the server is stored at GitHub. It is limited to one app, no pull request run can reach it, and nothing runs with it before the owner has approved. The image that runs is the one that was tested.
- Not taken: (a) Every deployment by hand, by digest: no stored credential, and more steps each time. (b) A workflow that deploys after a merge without asking: nobody takes a backup first.

## DEC37

- Record: 0013, row `What an endorser is told`
- Decided: An endorser is told who may see the text: mail and confirmation page say that the candidate may show the endorsement, with the endorser's name and mail domain, to people with a token or publicly, and that an AI service may read it. Before an endorsement given earlier becomes public, the candidate asks the endorser.
- Why: A named person's words should not become public without that person having been told.
- Not taken: (a) Show only the text, as before. (b) Let the endorser choose the level: a new field in the protocol and work of its own.

## DEC38

- Record: 0013, row `Daily clean-up`
- Decided: Deletion of old submissions and of ended mail links runs once a day by a timer inside the server, besides the start and the next submission or link.
- Why: The page and the documents promise a latest date. Without a timer the promise fails on a server that nobody visits.
- Not taken: No timer: the page and the documents then have to say that data is erased at the next start or submission.

## DEC39

- Record: 0013, row `Health check`
- Decided: `/healthz` answers 200 while the process serves requests and says nothing about failing writes. Failing writes show in the log and in `GET /admin/api/stats`.
- Why: A platform that restarts the machine on a failed check does not repair a full volume.
- Not taken: A write probe behind `/healthz`: finds a full volume earlier and turns it into a restart loop.

## DEC40

- Record: 0013, row `Extent of the recruiter page`
- Decided: The recruiter page stays in full: assessment, follow-up questions and highscore.
- Why: It is the only part a visitor can try without an MCP client, and it carries the design that keeps confidential text away from the calls that write for the visitor.
- Not taken: (a) Without the follow-up questions: saves their daily total, and one prompt with its evaluation cases. (b) The page only behind a link with a token: most limits for strangers become unnecessary, and nobody finds the page by chance.

## DEC41

- Record: 0013, row `Audit of the command line`
- Decided: Of the CLI commands, only `cairn admin bootstrap`, `cairn admin rotate` and `cairn admin revoke` write a row into the admin audit log, marked `via: cli`. The commands for claims, reader tokens and the verification of the subject write none. They pass the same validator as the admin API.
- Why: Whoever runs the CLI holds the database file and could delete the rows anyway.
- Not taken: Every CLI command that changes data writes a row, so that one log shows every change: one more call per command in CLI, CLIADMIN and CLAIMS, small.

## DEC42

- Record: 0013, row `Reads without a trace`
- Decided: A read with a reader token that cannot be written into the audit log is refused with a server fault. MCP calls without a token leave no row and go on; a server that is closed to them then answers no MCP read.
- Why: The candidate gives out tokens to know who read what. A read without a trace breaks that promise without anybody noticing.
- Not taken: Serve the claim and write a fault line: reads survive a full volume, but a reader sees claims without a trace.

## DEC43

- Record: 0013, row `Hash of an endorsement`
- Decided: The server does not check that the `payload_hash` of an imported endorsement fits its value. Specification and README say so. A server that holds the endorsement refuses another value for it.
- Why: A check would prove nothing, because whoever imports can compute the hash of an invented value. The endorser can compare the hash with the one in their mail.
- Not taken: Check the hash at every import: finds damaged files, stops no invented endorsement and refuses hashes that an older version computed differently. A signature by the endorser would close the gap and is a new feature of the protocol.
