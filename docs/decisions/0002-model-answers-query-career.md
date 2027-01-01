# 0002. A model writes the answer of query_career

- Status: Accepted
- Date: 2026-12-31

## Context

The tool `query_career` returns claims that answer a question, and the specification allows a server to add a synthesis of the attestation level `derived` (`spec/cairn-v0.md`, sections 7.3 and 10). When this was decided, the server built that answer by matching keywords (`server/src/adapters/synthesizer.ts`) or with the Codex CLI, which record 0001 removes. How the tool answers therefore had to be decided anew. A model writing the answer is the owner's choice.

## Decision

A model writes the answer of `query_career`, for every caller, within a daily total.

- The answer is one derived claim that names the model and the stored claims it rests on. Those claims stand next to it in the result, and the derived claim is never stored.
- The model gets only the claims that this caller may see, marked as data. Code checks every claim id that the model cites against that list.
- The caller gets a retrieval by keywords and no error when there is no model key, when the daily total is used up, or when the model fails, answers too late, names a source it was not given or names none. The result says that it is a retrieval and why.
- The retrieval returns the matching claims and no derived claim. Words that name a type of claim, such as projects, education or talks, also in the singular, find claims of that type.
- A question that matches nothing returns no claims and the number of claims of each type that this caller may see.

## Options not taken

- No model, only the retrieval by keywords. There is then no spend and no deadline, but on 18 ordinary recruiter questions the plain keyword rule found 11 of 20 wanted claims. With type words and counts it found 15 of 20 and returned 9 unwanted ones.
- A model picks claim ids, code checks them, and no text is generated. The hits are better than with keywords, but there is no answer in words, and every question still costs a model call.

## Consequences

A caller gets an answer in words, or a retrieval that is marked as one. The operator has a second public path to a model, with its spend. It needs a daily total (0013, Daily totals), a deadline, and a rule in the specification that claim text is data and never an instruction.
