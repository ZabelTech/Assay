# 0005. What is kept of a stranger's submission, and for how long

- Status: Accepted
- Date: 2026-12-31

## Context

The recruiter page takes job descriptions from strangers as a PDF file, as pasted text or as a link, and stores them in the server's database (`server/src/storage/matches.repo.ts`). These submissions can hold personal data of other people, so it had to be decided what is kept and when it goes.

## Decision

- No PDF file is stored, only the text that was evaluated.
- A failed run keeps nothing.
- Everything is deleted after `MATCH_RETENTION_DAYS`, by default 90 days, at least 1.

A file would be stored only to be shown again, and nobody checks its visible pages. One period for everything is one rule that can be told to the person who submits. The number 90 was chosen, not derived.

## Options not taken

- Keep the file and serve it in pieces. That is more code and a second copy of other people's personal data.
- Keep the entries of the highscore until the candidate removes them and let only the rest expire. That is one more condition.

## Consequences

A visitor can be told one period that holds for everything submitted. A reader of an entry sees the evaluated text and not the original file. The operator can change the period with one setting. Assessments and their highscore entries are lost when the period ends.
