# 0006. What the recruiter page may read and say

- Status: Accepted
- Date: 2026-12-31

## Context

The recruiter page is open to anonymous visitors. It scores the profile against a job and writes text about it (`server/src/match/`), and each claim carries a visibility level. The page therefore needs a rule for what a claim of each level adds to the score and what a visitor may read. The rule rests on this: code decides what a visitor may read, not an instruction to a model, so the calls that write for the visitor never get the hidden text.

## Decision

- The page uses `public` claims in full.
- It uses `permissioned` and `confidential` claims in the same way as each other: the call that computes the score reads them in full, and in text they appear only through the wording that the candidate approved.
- A claim of these two levels without such a wording counts for the score, and its content appears nowhere.
- A wording must not repeat the hidden text. One check covers both levels.
- The check of the model's output for quotes of 8 words, and its retry, are removed.
- Endorsements are stored as `permissioned`, so a new one counts for the score at once.

That `permissioned` claims count on the page is the owner's choice.

## Options not taken

- Leave `permissioned` claims out of the page. Scores then drop for a profile with such entries, because it is the default level, until the candidate has set their level again.
- Keep the paraphrase by the model and document it. That leaves a model to decide what a visitor may learn.
- Paraphrase only for visitors with a token. That is a new feature.

## Consequences

On the page `permissioned` and `confidential` do the same. They differ only over MCP, where a token can open the first and nothing opens the second. A candidate who wants something said about such a claim has to approve a wording for it; without one, a visitor reads nothing of it.
