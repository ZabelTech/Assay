# Published entries and texts to hand over

## Rows of `publication.test.ts` that change

`usedClaims` is built on `pageUse`. Its list stays what MATCHDATA made it, public, `permissioned` and confidential claims, except that a level the code does not know is on no list any more. The condition in `matches.repo.ts` stays as it is.

| Change | Expected |
| --- | --- |
| New: the profile holds a claim with the stored level `Private` during an assessment | its id is on no list and in no audit row, and the entry stays public when that claim is deleted |
| Unchanged: the consulted ids of the two audit rows | the `permissioned` and the confidential claim |
| Unchanged: a listed claim goes from `permissioned` to confidential | the entry is hidden |
| Unchanged: a listed claim goes from confidential to `permissioned` | the entry stays |

## Texts to hand over

**README notes**

- `permissioned`: counts towards the score. The recruiter page writes only from the wording the candidate approved. Without a wording the page says nothing about the entry. Holders of a reader token read the whole entry over MCP, its wording included.
- `confidential`: the same on the page, but nobody reads it over MCP.
- A new endorsement is `permissioned` and has no wording. It counts towards the score at once, and no text mentions it until the candidate sets a wording or makes it public.
- At most 30 stated and 5 inferred requirements per submission, next to the passage on the guess risk. That risk covers `permissioned` entries too.

**REF, meaning in the skill's row for `permissioned`:** Counts towards the score. Recruiters read only the wording you approve, or nothing if you set none. People with a reader token read it in full over MCP.

**SPEC:** what the page does with a level is local to this server. Over MCP `confidential` behaves like `private`.

**Decision notes:** `permissioned` and confidential claims share one rule and one mark on the page; the four limits, which leave room over real output; the lock kept per requirement; the `language` field removed.

**README, for `docs/operations.md`, and the owner:** Assessments made before this version may hold reworded text from `permissioned` entries, and they are public. Read each one with `cairn match show <id>` right after the upgrade and remove what should not stay with `cairn match remove <id>`. A `permissioned` claim that already has a wording is written about with it from now on: read these wordings before the upgrade.
