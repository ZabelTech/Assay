# Work list for `spec/cairn-v0.md`, sections 2 to 9

Made on 2026-12-30, brought up to date on 2026-12-31, against the spec of 2026-05-11 (1,021 lines, 64 numbered headings).
Task and decision ids (CLAIMS, DEC18) are for you: no such id goes into the spec, a test or a commit message.
Each search string below occurs exactly once in that spec unless a count is given (counted with `grep -cF`).
The list says what is wrong and what the new text must say. The wording is yours.
Where an entry says "as the server does", run the request against the test server and write what you see.
Do not renumber or move a numbered section. Add text inside a section, or add a new subsection at the end of its parent.

## Section 2, Conformance

- Search: `A conforming server MUST accept and serve career objects that validate against the schema in §5–§9.`
- Wrong: no tool or resource returns a career object.
- New: a conforming server serves claims that validate against sections 6 to 9. The career object of section 5 is a document format in version 0: no tool or resource returns it, and a server may export it. The reference server writes it as a file with `cairn career export` (DEC20, CAREER note). It is no backup: say which claims it leaves out. Open question 2 of section 14 stays as it is.

## Section 4.1 and 7.2.1, challenge methods

- Search: ``(`click_through_link` or `code_return`)``; `code_return` occurs 2 times.
- Wrong: DEC11 removes the typed code. DEC12 keeps the operator's manual verification with the label `x:manual_cli`.
- New: `click_through_link` is the one standard method. A link in a mail never acts on GET or HEAD; the action is a POST. A subject link expires after 24 hours and an endorsement link after 30 days, and a newer link replaces an older one, if the notes of SUBJECT and ENDORSE confirm these numbers. A method label that starts with `x:` is implementation-specific; a self-hosted operator may assert the subject from the shell, and the reference server records that as `x:manual_cli`. The claim schema of the server still accepts `code_return`, so that a claim made earlier stays readable; the spec does not name it.

## Section 5, the career object

- Search: `MUST include the Cairn v0 context.`
- Wrong: the context IRI is not served anywhere and nobody is known to control its host.
- Compare the field table and the example of this section with the real output of `cairn career export` on the fixture profile. A field that differs is a fault of one of the two: report it.
- New: the JSON-LD context is informative in version 0 (DEC18): a claim is validated without fetching it. If the lead passes on that the owner controls the host, say where the context will be served; otherwise say that the IRI is a name only.

## Section 6.1, common claim fields, and section 9, visibility

- Search: `` `public`, `permissioned`, or `private`. See §9. `` and `Each claim has a `visibility` field with one of three values`
- Wrong: the reference server stores a fourth value, `confidential`, with a `disclosure` field. The word does not occur in the spec.
- New: the protocol keeps three values. One sentence: a server may keep further values of its own and never serves such a claim over the protocol, as with `private`. Name `confidential` with `disclosure` as local to the reference server (DEC18). What its recruiter page does with a level is no matter of the protocol, so it stands in one table marked `Informative: the reference server`, at the end of the introduction of section 9: the four levels, and for each what a caller without a token, a caller with a token and a visitor of the recruiter page can learn, as the DISC note says. The case on levels reads the protocol's own values from the list above that table.
- A claim that a server keeps back is not announced: no sentence asks a server to say that it holds such claims.
- The contract test compares the values that section 9 names (the three of the protocol and the local one) with the values the server accepts, and the levels in the headings of 7.1 to 7.3 with the levels it accepts. Read the accepted values from the refusal of an unknown one: the error of `parseClaim` for the visibility `none` and of `parseAttestation` for the level `none` lists them.
- Search: `Always equal to the career object's subject.`
- The field stays REQUIRED (DEC18). The privacy note for `subject` goes into section 13, which is not part of this list.

## Section 6.2, standard claim types

- 12 type headings of the form ``#### `type` ``. 9 have an example. `publication`, `credential` and `preference` have none. No type has a field table.
- New: under every type heading one field table in the format of the table in section 6.1 (columns Field, Type, Required, Description; the third column holds REQUIRED, RECOMMENDED or OPTIONAL) and one JSON example that holds every field of the table. The server's value schema is the source: a field the schema demands is REQUIRED; a field the schema knows and does not demand is OPTIONAL or RECOMMENDED. Rows are the top-level fields; a nested field such as `location.city` is described in the row of its parent. `end_date` of `employment` is OPTIONAL and bound to `status`: demanded when `ended`, refused when `current`, free when `undisclosed`. `preference` is free-form: say so, give no table, and give an example that is not empty.
- Search: `evidence_claims` (2 times, never defined). Define it in the table of `skill`.
- Search: `Compensation values SHOULD include `currency``. The server demands `currency`: make it REQUIRED.
- Search: ``Always `email_attested` (§7.2)``. Keep or reword as the note of CLAIMS says.

## Section 7.2, `email_attested`

- Search: `SHA-256 hash over the canonicalized `value``
- Wrong: version 0 names no canonical form. RFC 8785 appears only in section 15.2 and in the references.
- New: `payload_hash` is `sha256:` followed by the lowercase hex SHA-256 of the UTF-8 bytes of the RFC 8785 serialisation of `value`. Add one test vector: a `value` that has the keys `10` and `2` among others, its serialisation and its hash. Compute the hash with the server's own function and with a second, independent serialisation written in the test; both must agree. If they do not, the function was not fixed: stop and report. Known pair: `{"10":"x","2":"y","a":1}` gives `4b1b2aac51495e9eb42398c562832cc2986df6153b670094abfa6b4cb9cfe9fc`.
- Say what the hash proves and what it does not (DEC43): the endorser can compare it with the one in their mail; a server does not check at an import that it fits the value, and whoever runs a server could store an invented endorsement with a fitting hash.
- Section 6.2, dates: the server accepts the date fields of the standard types as free text, year-only and year-month included. State that in the field table.
- From the ENDORSE note: `attestation.endorser_name` equals `value.endorser_name`; the local part of the address is published only when the endorser ticks a box. The sentence that an endorser MAY edit the text stays; the reference server offers no edit step.
- All hashes in the examples of sections 7 and 8 get 64 hex characters (today 4 examples are refused by the server only because their hashes are shortened: the email attestation and the document, image and screenshot evidence).

## Section 7.3, `derived`

- Search: `llm_selection_and_summary`
- New, word for word: `A derived claim MUST carry visibility `permissioned` when any claim it was made from is permissioned, also one that was read and is not listed in `derived_from`, and `public` otherwise.` Say what the reference server does (DEC2): with a model it answers `query_career` with at most one derived claim, a narrative whose `method` names the model (`llm_answer:<model id>` in planning) and whose `derived_from` lists stored claims this caller may see; it stores no derived claim; without a model it emits none. The example of the section becomes one that this server could give, with its `method`: take the form from the ANSWER note. The visibility rule in the sentence above binds that claim too: read in the code that ANSWER follows it, and stop if it does not. Keep the passage under the heading `Conformance scope` word for word.

## Section 9.1, 9.1.1, 9.4 and 9.5, tokens

- Search: ``MUST be `"permissioned"` in v0``. The server keeps no `scope` field. New: the table describes what a server keeps about a token; `scope` is implicit in version 0. Add the longest lifetime only if the TOKENS note says it is a protocol rule and not a server limit.
- Pair 1. Search: `the server MUST reject the request with HTTP 400`, against section 10.4 `JSON-RPC error responses MUST remain inside `200` responses`. New: a request that carries the token in two forms that disagree is refused at the transport, before any JSON-RPC message is read; write the status and the body as the server does. Section 10.4 follows in the next task.
- Pair 3. Section 9.1.1 says MUST NOT for the token in error messages; search in 9.5: `SHOULD NOT include it in error responses or stack traces`. New: MUST NOT in both places.
- Search: `Servers exposing HTTP and WebSocket MCP transports MUST support all three forms.` The server has no WebSocket transport. Reword for HTTP only.
- Search: `a server-generated stable identifier`. Say what the request id is after EDGE1 (per request, made by the server).
- Section 9.4: a read of the identity resource with a token is logged like a tool call; the reference server names it `resource:identity` (IDENT note). A request without a token can receive no permissioned claim, so a server need not log it; the reference server writes no entry for it (DEC13). The first sentence of 9.4 stays.
- Section 9.4, the id lists. Search: `claims appearing in the response` and `MUST also record every source claim consulted during selection or synthesis`. The reference server stores the first ids of each list and, when there were more, one last entry `+<number> more` (EDGE2 note). New: an entry records the claims returned and the claims consulted; a server MAY cut either list when the entry says how many ids it left out. Name the form of the reference server, not its number.
- Section 9.5, the first paragraph gives the reason for tokens in URLs. Add one sentence: the authorization rules of MCP keep OAuth access tokens out of the query string; a token of this protocol is no OAuth access token but a share link that the candidate hands out, and the header is the preferred form once a client has it. The rule of MCP is named from memory here. If you cannot check it, say `MCP's own authorization rules advise against it` and report it.
- `https://assay.bot` stands in sections 4.3, 7.2 and 7.3 as an example of a hosted service that does not run. Use a reserved example host.

## For the next task

Hand over one line per change that a client or a second server can observe. Hand over as well every sentence with MUST, MUST NOT or REQUIRED that the old text had and the new one lacks or weakens, each with its reason (for example `MUST accept and serve career objects`: no tool in version 0 serves one). They go into the section `Changes`, which the next task writes, together with `**Last updated:**`.
