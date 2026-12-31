# 0012. The recruiter page is a demonstration, the protocol is the product

- Status: Accepted
- Date: 2026-12-31

## Context

The last commit before a pause is dated 2026-05-14 and the next one 2026-12-28, 228 days later. That next commit, `ecfd2a8`, adds the recruiter page. The repository does not record why the page was built when it was.

The page computes a fit score from 0 to 100 (`scoreOf` in `server/src/match/score.ts`) and changes the tone of its text above 66 and below 33 points (`toneFor` in `server/src/match/evaluate.ts`). Section 8.6 of `spec/cairn-v0.md` says that the protocol does not aggregate evidence into a score, and section 14 resolves that a server reports no score of its own making. The page reads the server's own store and not MCP, so no rule of the specification binds it. The list of plans in `README.md` names a recruiter-side query agent and has no entry for the page.

The repository therefore has to say what the page is. Others can build on the protocol. The page is the one part that a visitor can try without a client.

## Decision

The recruiter page is a demonstration of what a reader of the protocol can build. The protocol and its reference server stay the product.

## Options not taken

- Record the page as the main direction. `README.md` and `MANIFESTO.md` then lead with it, and the specification becomes its foundation instead of the product.

## Consequences

A user can try the page without a client, and its score is the page's own and no part of the protocol. A contributor gives the protocol and the reference server the weight of the product, and treats the page as one reader of it. The cost is that the page has to be maintained although it is not the product.
