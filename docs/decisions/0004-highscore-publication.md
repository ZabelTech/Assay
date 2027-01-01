# 0004. A highscore entry is public as soon as it is assessed

- Status: Accepted
- Date: 2026-12-31

## Context

The recruiter page has a highscore that lists assessed jobs, and an entry can be opened by anyone (`server/src/match/routes.ts`). The job descriptions come from strangers, so it had to be decided when an entry becomes public and who can take it away. Publishing without approval is the owner's choice.

## Decision

- An entry is listed and can be opened as soon as its assessment is finished. Nobody approves it.
- Questions that are asked later, and their answers, appear in the entry too.
- The candidate can remove an entry with the command line, and it ends with the storage period (record 0005).
- An entry disappears while a claim that it used is gone or less visible than before.
- Nothing is shown before the subject is verified.

## Options not taken

- Publish an entry only after the candidate approved it. Nothing is then public unread, but every entry waits for the candidate.
- A ranking only. No entry can be opened, and the list shows title, company and score.

## Consequences

What a stranger submits, a company name for example, is public before the candidate has read it, until the candidate removes it or the storage period ends. The page says so before somebody submits. The candidate has no approval work, but has to watch the list and remove what should not be there.
