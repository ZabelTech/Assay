# 0001. Cut the scope to what a candidate uses

- Status: Accepted
- Date: 2026-12-31

## Context

When this was decided, the repository held, beside the read path over MCP, a server-side intake path, two engines that run the Codex CLI, and a wiki with handle routes. The documented way to fill a profile is the `career-intake` skill with the command line, which uses none of these parts, and the `Dockerfile` installs nothing that the Codex engines could run. Hardening them would cost weeks for code that nobody depends on.

## Decision

The following parts are removed and kept under the tag `full-scope-2026-12`: the server-side intake path (import pipeline, corpus, drafts, conflicts, evidence upload and store, source adapters, structurer, verifier, the stand-ins for OAuth and web search, and the page `/app`), the Codex CLI engines, the whole wiki and the handle routes.

The following parts stay: the MCP read path, claims, tokens, subject verification, endorsements, the admin HTTP API, the command line, the recruiter page and the page `/cv`. The page `/cv` keeps only its built-in composer, which arranges stored claims by fixed rules, without a model, without research and without the wiki.

That `/cv` stays is the owner's choice.

## Options not taken

- Remove `/cv` as well. That leaves less code to maintain, and no page that turns the claims into a document.
- Keep the removed code switched off behind one setting. That saves no work, because the code still ships and has to be maintained.
- Finish and harden everything. That is about 15 to 20 working days: 6 to 8 for the intake path, 5 to 6 or more for the Codex engines and about 4 for the wiki.

## Consequences

A user fills a profile with the skill and the command line; the server offers no import of its own, no wiki and no handle routes. A contributor maintains much less code, and finds the removed code under the tag. The cost of keeping `/cv` is that the page has to be repaired before it can ship, and that it is one more surface behind the admin token.
