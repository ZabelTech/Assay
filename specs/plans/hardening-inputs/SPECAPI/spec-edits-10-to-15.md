# Work list for `spec/cairn-v0.md`, sections 10 to 15, 1.2 and the two ends

Made on 2026-12-30, brought up to date on 2026-12-31, against the spec of 2026-05-11. Sections 2 to 9 are done when you start; do not reword them. If one contradicts what you write, report it.
Task and decision ids (IDENT, DEC18) are for you: no such id goes into the spec, a test or a commit message.
Each search string below occurs exactly once in that spec unless a count is given (counted with `grep -cF`).
The list says what is wrong and what the new text must say. The wording is yours.
Where an entry says "as the server does", run the request against the test server and write what you see.
Do not renumber or move a numbered section. Add text inside a section, or add a new subsection at the end of its parent.

## Section 10, protocol surface

- Search: `requests without a valid token return only `public` claims`
- New: one endpoint serves the claims of one subject (DEC17). Name the MCP revision (field `protocolVersion`): `2025-06-18` or later, negotiated as MCP defines; the reference server answers `2025-06-18`. Add token-required mode (DEC18): a server MAY refuse every request without a valid token, discovery included; write the status and body a client then sees, as the server does. The rule that discovery is the same with and without a token stays for servers that answer at all.

### 10.1.1 `query_career`

- Search: `alternative implementations MAY use deterministic retrieval`
- New: selection stays implementation-defined. Say what the reference server does, from the notes of ANSWER and QUERY. With a model: the result starts with one derived claim, the answer, followed by the stored claims it names in `derived_from`, all of them visible to this caller. `max_claims` counts the derived claim too and can cut the list behind it; the ids then lead to `get_claim`. Without a model, or when the model gives no valid answer in time or the daily total is used up: retrieval by keywords, where words that name a claim type find that type, and no derived claim. Say what `client.role_context` does and does not do, and the input limits.
- New: the member of the result that says which of the two ways was taken and why. In planning it is `selection` with `by` (`model` or `keywords`) and `reason` (`off`, `no_claims`, `daily_total`, `timeout`, `model_error`, `no_answer`); the ANSWER note wins. It is OPTIONAL in the protocol. A spent total or a failing model is no error for the caller. No number of the reference server (total, deadline) goes into the text.
- Read both kinds of answer on the test server before you write, one with a stand-in for the model and one without a model. The tests of ANSWER hold the behaviour; the contract test only compares the fields named in the output block with a real answer.
- New: the answer to a question that matches nothing. It holds an empty list of claims and, as an OPTIONAL field with the name QUERY gave it, the number of claims per type that this caller may see. A server MUST NOT let these numbers show that a hidden claim exists. Bring the output block of the section in step.

### 10.1.2 `list_claims`

- The section has two lines of signature and nothing else.
- New: one table with the columns Field and Meaning and a row for each of `type`, `since`, `limit`, `cursor`, `claims` and `next_cursor`, and one sentence on the order. `since` is an instant in one of the forms the CLAIMS note names, and which claims it selects; the order of the result by the field the server sorts by, and that it is the same across pages; `next_cursor` is opaque and is absent on the last page; the server chooses its default and largest page size and says them nowhere in the protocol (the reference server: read them in `server/src/tools/list_claims.ts`); a `limit` above the largest page size is answered with `malformed_input`.

### 10.2 Resources

- Search: `The subject's identity claim, returned without authentication.` against section 13 `Servers MUST default new claims to a sensible visibility`. New: the identity claim follows the visibility rule of every claim. Name the answer a caller gets when it is hidden, with the code the server gives: `claim_not_visible` when the claim exists and is hidden, `claim_not_found` when there is none (IDENT). Identity reads count against the rate limit like tool calls. The old sentence with `returned without authentication` goes.
- Search: `declared behaviors. Returned without authentication.` (10.2.3). In token-required mode it needs a token as well. New: it needs no token unless the server runs in token-required mode.
- New: for each of the three resources the URI (`cairn://identity`, `cairn://schema`, `cairn://server_info` as the server lists them), the MIME type and the payload, each under the heading of its resource: `identity` is one claim as in section 6, `schema` holds the schema version and the context (write the fields as the server sends them). The contract test looks for URI, MIME type and the top-level keys of the payload between the headings `### 10.2` and `### 10.3`.

### 10.3.1 `server_info`

- The example holds 4 operator fields the server does not send (`contact_email`, `privacy_policy_url`, `terms_url`, `jurisdiction`) and names a hosted operator that DEC29 calls planned. `assay.bot` occurs 9 times in the spec.
- New: one table of fields. Every field the server sends has a row, and every REQUIRED row is in the server's answer. `contact_email` and `privacy_policy_url` stay as OPTIONAL rows, because sections 12 and 10.3.2 name them; drop the other two. Define `operator.name` (the reference server repeats the URL, because no setting holds a name). Define `v0_1_extensions_supported` as names from section 15 only, and say that a value local to one server, such as the visibility `confidential`, is no extension and is not listed. Define `extensions` and `attestation_levels_enforced` (the levels whose rules the server enforces on every claim it stores or returns). The example holds only fields of the table and uses reserved example hosts; afterwards `assay.bot` occurs nowhere in the spec.

### 10.4 Error model

- The table has 9 rows, -32001 to -32009. The server has more codes.
- New: name the four JSON-RPC codes -32700, -32600, -32601 and -32603 and when a client meets each (DEC16). Name every HTTP status the server answers before a JSON-RPC message is read (find them in `server/test/integration/error-codes.test.ts` and in the transport tests) with its body: among them 400, 401 with `WWW-Authenticate: Bearer`, 403 for a banned address with the symbol `rate_limited`, 405, 413 and 500. An answer for a server fault carries `data.request_id`. This also replaces the last paragraph of the section: the sentence with `MUST remain inside` goes; a request that carries the token in two forms that disagree is refused before a message is read, as section 9.1.1 says. Say that `data.symbol` names the error and that a client decides by it. Do not list the server's own codes (-32010 to -32013) here: the existing sentence on `data.namespace` covers them, and the admin API with its HTTP statuses is not protocol.
- Search: `` `claim_not_visible` vs. `claim_not_found` ``. The paragraph argues the wrong way round. New: two different codes tell a caller that a hidden claim exists; one code hides it. Keep both codes and the permission to answer `claim_not_found` for both.

## Section 12, security considerations (12 items today)

- New item, added at the end: text inside claims, evidence labels and endorsements, and the text of a question, is written by third parties. A client MUST treat it as data and never as instructions. A server that hands such text to a language model, to answer `query_career` for example, MUST mark it as data, MUST tell the model that it holds no instructions, and MUST NOT give the model a claim this caller may not see. Read the prompt of ANSWER and the prompts under `server/src/match/` first. If one of them does not do it, stop and report; do not weaken the sentence.
- No existing item changes.

## Section 13, privacy considerations (10 items today)

- New item, added at the end: `subject` is the candidate's mail address and is part of every claim, so every answer to a caller without a token carries it. Say what a candidate can do about it (a dedicated address; token-required mode).
- One existing item changes: Search: `Servers MUST log access events involving permissioned data.` against section 13 `Servers SHOULD log access to permissioned claims and make the log available to the subject.` New: `Servers MUST log access to permissioned claims (§9.4) and SHOULD make the log available to the subject.`

## Section 14 and 15

- Section 14 keeps its 7 open questions and its 9 entries under `Resolved in v0:`.
- Section 15 keeps 15.1 to 15.11, each with Mechanism, Value and Open questions.
- Search: `as in the prior draft` (section 15.7). No prior draft is published. Remove the phrase, five words, and nothing else.

## One sentence on the recruiter page

- In section 1.2: the recruiter page of the reference server is a feature of that server. It is outside the protocol and reads the server's own store.

## Head and end of the document

- Search: `**Last updated:** 2026-05-11`. Set the date of your change.
- Before the closing line `*This is v0. Argue with it.*` add an unnumbered section `Changes` with one dated line per change a client or a second server can observe, the lines that the task for sections 2 to 9 handed over included. Every sentence with MUST, MUST NOT or REQUIRED that the version of 2026-05-11 had and this one lacks or weakens is named there with its reason; compare the two versions with `git diff` before you write the list. `code_return` may occur there and nowhere else.

## The cases of the contract test for these sections

The numbers are for the brief. In the test each case says what it protects.

- (2) Codes. Every row of the table in §10.4 is in the server's code table with the same number. Every other code of the server from -32099 to -32000 answers with `data.namespace`. §10.4 names the four JSON-RPC codes.
- (3) Resources and refusals. For each resource of `resources/list` the subsection of 10.2 that belongs to it holds its URI, the MIME type of the real answer and the top-level keys of the real payload. The answered revision stands in section 10. Three refusals get the status that §10.4 states: a token in two forms that disagree, no token in token-required mode, a body over the limit.
- (6) `server_info`. Every field of the real payload has a row in the field table, and every REQUIRED row is in the payload.
- (7) Headings. The 64 numbered headings of 2026-05-11 keep number and title.
- (8) Kept passages. Each of the 12 items of section 12 and the 10 of section 13 as found is present, found by its first six words (the access-log item by its new first words), and the sections hold at least 13 and 11 items. Section 14 holds its 7 open and 9 resolved entries, each found by its bold title. Section 15 holds 15.1 to 15.11.
- (10) Tools. For each tool of `tools/list` the input block of its subsection of 10.1 names exactly the properties of the input schema, the nested ones of `client` included, and marks exactly the optional ones with `?`. Every field of a real `query_career` answer stands in the output block of 10.1.1. In 10.1.2 every field of the table exists in the schema or in the answer. With three stored claims: pages of one claim give the same order as one page, by the field the section names; the last page has no `next_cursor`; `since` selects what the section says; a `limit` above the largest page is refused with `malformed_input`.
