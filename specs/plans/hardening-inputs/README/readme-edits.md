# Work list for `README.md` and `MANIFESTO.md`

Made on 2026-12-30 against the files as they were before the roadmap (`README.md` 255 lines, `MANIFESTO.md` 159 lines).
Each search string occurred exactly once then unless a count is given (counted with `grep -cF`).
Brought up to date on 2026-12-31. CUT has since deleted the section on imports and added one line with the tag `full-scope-2026-12`. Other tasks changed nothing in these two files.
Task and decision ids (CUT, DEC29) are for you: no such id goes into a document, a record, a test or a commit message.
A string that is gone is done. The list says what was wrong and what must be true afterwards. The wording is yours.

## README.md, statements that are false or stale

| Search string | What is wrong | Afterwards |
|---|---|---|
| `The hosted version lives at` | Presents a hosted service as existing | Two facts, kept apart: a demo of one server runs, see "The demo" below; a hosted service for other candidates is planned, not existing (DEC29) |
| `(self-hosted or hosted)` | Presents hosting as a choice that exists | Self-hosted; hosting is planned |
| `Hosted onboarding at assay.bot` | Roadmap item; fine as a plan | Reads as a plan for other candidates |
| `The hosted product at assay.bot is a separate commercial offering` | Present tense, in the licence section | A hosted service for others is planned and will be a separate offering; do not touch the licence sentences next to it |
| `// Tool: query_career` (start of the example block) | The answer shows a claim of level `derived` with the method `llm_selection_and_summary`. No code produces that method | The block is the answer of one real call without a model key, see the brief. What a model adds is described in words below it |
| `"role_context": "Senior mobile engineer, B2B SaaS"` | Suggests that the role shapes the answer | Leave it out unless the QUERY note says the field has an effect |
| `can be scoped to a single role` | A token opens every permissioned claim; `--purpose` is a label | Say what a token does: a label for the role, an end date, an audit trail |
| `synthesized at query time` (row `derived` of the trust table) | True since ANSWER, but it does not say what the level proves | The row says: written by a model when the question is asked, from the stored claims it names; never stored; it is no better proof than those claims |
| `The published image lands once the reference server PR is merged to `main`` | That pull request was merged on 2026-05-12 | State the image only if the unknown "is the image published" is answered with yes; otherwise delete |
| `once the published image lands` | The same | The same |
| `all live behind a CLI in v0` | Claims and tokens can also be written through the admin API, and verification by mail exists only there | Say what the CLI covers and link the admin reference. The words on the admin UI being on the v0.1 roadmap stay true |
| `node server/dist/cli/index.js` (3 lines with `docker exec`) and `node /app/server/dist/cli/index.js` (2 lines with `fly ssh console`) | CONTAINER gave the image the command `cairn`. A call that goes past the entry point runs as root and leaves files in `/data` that the server cannot write | `cairn <command>` in all 5 lines, also where a note still shows the old form |
| `IP_BAN_AFTER_VIOLATIONS`, `IP_BAN_HOURS` | Both settings go with DEC13 | The settings table leaves the README; link `docs/configuration.md` |
| `a reserved paraphrase, no quotes` (row `permissioned` of the visibility table) | Under DEC6 a `permissioned` claim counts for the score like a `confidential` one, and its content appears only in the wording the candidate approved | The table as the DISC note gives it |
| `One risk remains` | The passage states a remaining risk of the page. It is a strength. Since DEC6 the risk covers `permissioned` entries too, because the scoring call reads them in full | Keep the passage; correct it only where the DISC note says the risk changed. The last sentence, on what a token opens, loses its clause about paraphrases |
| `candidate admin API (issue #7)` | Listed as follow-up work; the API exists | Remove from the follow-up list; link the admin reference |
| `not a system that exists` | A server, a spec draft and a page exist | A dated status paragraph, see below |
| `there is no tagged release` | True until the owner tags the release, then false | Name the version 0.1.0 and link the releases page; claim no tag |
| `Recruiter-side query agent` | The roadmap has no entry for the recruiter page that exists | Name the page as record 0012 does (DEC28) |
| `please open a discussion` | Discussions are switched off in the repository | `open an issue` |
| `export-anytime` | There are two exports now (DEC20) | One sentence: `cairn career export` writes the career object of the spec, for others to read; `cairn claim export` writes the list of all claims, for a backup. Take the exact command and what it leaves out from the CAREER note |
| `The hosted version at assay.bot funds the work` and the 95% after it | Present tense, with a number nobody can show | Planned; no number |

Counts on the old file, for your acceptance numbers: `grep -c 'synthesized at query time' README.md` and `grep -c 'all live behind a CLI' README.md` printed 1 each, `grep -c 'server/dist/cli/index.js' README.md` printed 5, `grep -c 'assay.bot' README.md` printed 4, `grep -ci 'hosted' README.md` printed 5, `grep -ci manifesto README.md` printed 0, `grep -ci keyword README.md` printed 0, `grep -c 'llm_selection_and_summary\|clm_derived\|"level": "derived"' README.md` printed 3.

The section on Fly deploys the image that CI built and tested, by digest, as the section on upgrades in `docs/operations.md` describes it, and links that page: the first time by hand, afterwards GitHub prepares the deployment and the owner approves it. A `fly deploy` that builds an image of its own is no longer the described way. A reader who runs an own fork needs an own app and an own token: say so in one sentence.

## README.md, the demo

One or two sentences near the top, for the visitor of a recruiter page. What the owner states, and no command in the repository shows: a demo of one server runs at `assay-demo.fly.dev`; it moves to `assay.bot` with the final release; the old address then forwards (DEC29). Mark these sentences `stated by the owner` in your list. Use the address that the lead gives you as valid on the day of the release: if the move is done, the README names `assay.bot` only.
Never call the demo a service for others.

## README.md, parts to write

1. `## How it works`, with the example: one JSON block with the arguments (`information_needed` set to `Has this person shipped React Native to production?` and no `client`), one with the unedited `structuredContent` of that `query_career` call on the fixture profile `defaultClaims` without a token, and one sentence that this server selects claims by keywords. The test server has no model key, so this answer is the keyword result, with the member that says how the answer was made, as the ANSWER note names it (`selection` in planning, here `keywords` with the reason `off`). Add the totals of the question table from the QUERY note.
   Then a short passage on the answer of a model, in words: with a model key a model writes one answer from the claims this caller may see. It arrives as one claim of level `derived` that names the model and the claims it rests on, next to those claims. It is never stored. Code checks that every named claim is one the caller may see; it cannot check that the sentence is right, so read the claims under it. When the daily total is used up, or the model fails or is too slow, the caller gets the keyword result, and the member says so.
2. `### Run locally`: one fenced block that works when copied into a fresh clone: Node 22, `npm ci`, `mkdir -p data`, then the settings on the line of `npm run dev`. One sentence that the default paths point into the container.
3. `### First claim over MCP`: verify the subject, store one public claim from a JSON block shown, issue a reader token, and read the claim with one `curl` call of `tools/call` for `list_claims`.
4. One sentence that one installation serves one candidate (DEC17).
5. In the roadmap a dated status paragraph: what exists, what does not, the pause from May to December 2026, and the recruiter page as record 0012 words it (DEC28).
6. The first screen. Directly under the title and the first sentence, before the first heading of level 2, three lines, one per reader, each with a link to a heading of this README: the candidate who wants to run a server (`Run locally` or the quick start), the reader who got an address with a token (the passage that shows how to read a profile with it; write one with the `curl` line if none fits), and the visitor of a recruiter page (`Recruiter page`).
7. The six limits, see the next section.
8. `### CV page`: one short passage on `/cv`: the candidate opens it with the admin token, it builds a CV from the stored claims by fixed rules, without a model, and the token is not kept in the browser after the page is closed. Take what it shows per visibility level from the CV note.
9. A list of links: spec, manifesto, `CONTRIBUTING.md`, `SECURITY.md`, `docs/admin-api.md`, `docs/operations.md`, `docs/configuration.md`, `docs/decisions/README.md`.

## README.md, six limits to state

Each limit stands where its reader meets it: the third under `## How it works`, the others under `### Recruiter page`. Each starts with the words in bold, so that the test finds it, and holds its number. The number comes from the code, a test or a result file as you find it, not from a note or this list.

| First words | What it says | Number |
|---|---|---|
| **Guesses about confidential entries.** | A made-up job description can test guesses, and the verdicts answer. This is the passage `One risk remains`, with the highest number of requirements per submission (constants in `server/src/match`) | The rate of confirmed guesses from `server/test/eval/results/latest.json` as k of n with date and model, and the number of paid runs in the log the EVAL note names. While the file says `paid: false`: the words `not yet measured` |
| **Limits behind a proxy.** | When `CLIENT_IP_HEADER` is not set, all visitors behind a proxy count as one address and share its limits | The two daily limits per address |
| **Answers of `query_career`.** | Without a model key, and after the daily total, the tool searches by keywords: it finds words, not meaning. With a key a model writes the answer, and it can leave out or misread a claim. In both cases an empty list does not mean that the person lacks the experience, and the claims in the result count, not the sentence above them | Found and wanted claims of the committed question table for the keyword search (the QUERY note names its test file) |
| **Daily totals.** | The totals over all visitors protect the bill, not availability: one network can use up a day. Keep the advice on a spend limit at the provider | Assessments, questions and model answers of `query_career` a day: three numbers |
| **Retention.** | A finished assessment appears in the highscore at once, without anybody reading it first; the candidate can remove it. A submission and everything stored with it, its entry included, is deleted after the period, once a day also without a visitor. This does not reach backups and the copy the server writes before an upgrade: delete those yourself | `MATCH_RETENTION_DAYS` |
| **Bans.** | A ban is set by hand, blocks anonymous POST requests of one address, and never a token holder, the admin API or a mailed link. A spent limit answers 429 and bans nobody | How long a ban lasts by default |

Case 4 of the test names the six and the passages under `keep`, compares the daily limits, the totals and the retention period with the defaults of `loadConfig`, and ties the first limit to the result file: `not yet measured` while it says `paid: false`, the numbers of the file afterwards. So the owner's paid run turns this test red until the README holds the result: say that in the message of the assertion.

## README.md, missing

- No link to `MANIFESTO.md`, `SECURITY.md`, the admin reference, the operations page, the configuration page or the decision records.
- No way to start the server without Docker, and no Node version. A start with `DB_PATH` pointing into a folder that does not exist fails; the folder `data/` is ignored by git and absent after a clone.
- No sentence that one installation serves one candidate (DEC17).
- No walk from a fresh clone to the first claim read over MCP.

## README.md, keep

- The trust table and the paragraph under it that says what version 0 does not protect.
- The passage on the remaining risk of the recruiter page.
- The sentence that the public URL serves only `public` claims and the sentence on `MCP_PUBLIC=false`.
- The licence section, word for word: the licence stays the WTFPL.
- The 4 citations of spec sections are valid today (section 15 three times, section 4 once).

## MANIFESTO.md

| Search string | What is wrong | Afterwards |
|---|---|---|
| `# Your Career Is an API` | The text speaks of the whole idea in the present tense, also of what version 0 does not do (`It answers questions.`, `Show me three projects`, `one query, fanned across fifty endpoints`, the trust levels `*Source-verified.*`, `*Issuer-attested.*`, `*Peer-attested.*`) | One added paragraph directly under the title, starting `Status, <date>:`. It says what version 0 does: one server for one candidate, claims read over MCP, questions answered by a model from the claims the caller may see, or by keyword search where no model is set up, with the levels `self_attested`, `email_attested` and `derived`, the last one only for such an answer. It says what it does not do: no search across endpoints, no hosted service for others, and the other trust levels are proposals in sections 15.3 to 15.5 of the spec. It ends with the statement that the text below describes the direction and not the state |
| `Most candidates will not run a server. So we run one.` | Presents a hosted service as existing | Planned (DEC29) |
| `The LinkedIn graph.` with `We are building the layer that replaces them.` | Contradicts the README sentence that Assay is not a LinkedIn replacement and the spec's statement of coexistence | Remove the list item or reword the closing sentence |

The manifesto dates from 2026-05-10 and was edited twice on 2026-05-12. It is the author's voice: add the status paragraph, change the two passages, and leave the rest, `The keyword screen.` included: the status paragraph is the place that says version 0 itself falls back to keywords.
Counts on the old manifesto: it holds neither `hosted` nor `assay.bot`, so a search for these words finds nothing to change there. `grep -c 'So we run one' MANIFESTO.md` printed 1, `grep -c 'email_attested' MANIFESTO.md` printed 0, and `grep -cF -e 'The LinkedIn graph.' -e 'We are building the layer that replaces them.' MANIFESTO.md` printed 2.

## CONTRIBUTING.md, additions

The file exists since REF. Leave its form of a commit subject as it is. Add what came after it: `npm run mutants`, `npm run test:future` and `SEED=<number> npm test` as the notes of TESTS and FAULTS give them, and three rules: no test asserts on elapsed wall time; a check that something is absent stands beside proof that the call reached the code; a new rule on access, visibility, disclosure, limits or stored data gets a planted fault in the kept list. A new log line needs a row in `docs/operations.md`: name the test that now notices it.

## The version

Set `version` to `0.1.0` with `npm version 0.1.0 --no-git-tag-version`: it changes `package.json` and both places in `package-lock.json` and creates no tag. The owner tags the released commit later, without a further commit. If a test compares with `0.0.0`, it is not yours: report it.

## docs/decisions/, records of the run

Read every hand-over for decision notes. A decision that shapes the system gets a record of its own. All others go as rows into one more record with the table of 0013 (`| Subject | Rule | Reason | Option not taken |`): date, form and index as for the others. A note that replaces a row of 0013 names the row, and the index notes it beside 0013; record 0013 itself is not rewritten. In a replaced record only the status line changes. One record names the gaps that were known and stayed open for a time, and how each was closed, in plain words and as closed facts: claims could be stored past their rules, a setting switched the admin check off, addresses were banned automatically. A note without a reason gets the sentence `The repository does not record the reason.` and goes into your hand-over.

## docs/operations.md and its test

- OPSDOC wrote the page and `server/test/unit/operations-doc.test.ts`. The page has a table `Log lines` (line, when, what to do). Tasks after OPSDOC may have added log calls. Collect their notes and add the rows.
- OPSDOC wrote two walks: every command and every setting that the page names exists. Turn both round as well: every command of `COMMANDS` and every row of `docs/configuration.md` is named in the page, or stands in a list in the test with its reason (a setting that the page has no procedure for is a good reason). Add what later tasks brought.
- The paragraph on assessments made before this version, from the note of DISC, if the page lacks it: such a text may hold reworded `permissioned` entries, so read it with `cairn match show` and remove it with `cairn match remove` if it says too much. The sentence of IDENT that the rate limit counts identity reads, if the page lacks it.
- The log walk, a new case in that test file, compares in both directions. Each log call in `server/src` outside `server/src/cli` (`console.log`, `info`, `warn`, `error` and the log function at the door) has its fixed leading text or event name in the first column of the table, and each row matches a call. OPSDOC ran such a walk once and hands you its code and result.
- A log call without fixed text is listed in the test with its reason and gets a row. A walk that finds no call or no row fails.

- What landed after OPSDOC: the log line of a model answer, the setting `QUERY_ANSWERS_PER_DAY_TOTAL` and the field for it in the answer of `GET /admin/api/stats` (ANSWER), the command `cairn career export` (CAREER). The section on what to watch gets the new field with the value at which to act. The section on opening MCP gets the step on what changes: strangers can ask `query_career` questions, and each answer that a model writes costs money, up to the daily total; `0` for that total keeps the tool open with keyword search only.

## Two sentences from decisions

- With the limits: an endorsement rests on the server of the candidate. The hash lets the endorser compare the text with their mail; the server does not check it at an import (DEC43).
- Where the page is explained: every entry except a `private` one counts for the score. `public` entries can be quoted. Of a `permissioned` or `confidential` entry a visitor reads only the wording the candidate approved for it, and nothing when there is none. A new entry is `permissioned` by default (DEC6).
