# Decision records

A decision record states one decision: what made it necessary and why it was taken, the rule that holds, the options that were not taken and what follows. Records 0001 to 0012 each hold a decision that shapes the system. Record 0013 holds narrower decisions as rows of one table.

| Record | Decision |
| --- | --- |
| [0001](0001-scope-cut.md) | Cut the scope to what a candidate uses |
| [0002](0002-model-answers-query-career.md) | A model writes the answer of `query_career` |
| [0003](0003-hand-written-mcp-layer.md) | The MCP layer stays hand-written |
| [0004](0004-highscore-publication.md) | A highscore entry is public as soon as it is assessed |
| [0005](0005-submission-storage.md) | What is kept of a stranger's submission, and for how long |
| [0006](0006-recruiter-page-disclosure.md) | What the recruiter page may read and say |
| [0007](0007-mail-links.md) | Mail links act only on POST and expire |
| [0008](0008-no-automatic-bans.md) | No automatic bans |
| [0009](0009-single-tenant.md) | One candidate per installation |
| [0010](0010-specification-follows-server.md) | Bring the specification in step with the server |
| [0011](0011-migration-steps.md) | Schema changes are named migration steps |
| [0012](0012-recruiter-page-is-a-demonstration.md) | The recruiter page is a demonstration, the protocol is the product |
| [0013](0013-rules-for-single-subjects.md) | Rules for single subjects |

## Status

- `Accepted`: the decision holds.
- `Proposed`: the decision is written down and not yet taken.
- `Replaced by NNNN`: record NNNN holds instead.

## Adding a record

1. Take the next free number and create `NNNN-<subject>.md` in this folder, with the subject in lower case and words joined by hyphens.
2. Use this form, with at least one full sentence under each heading:

   ```markdown
   # NNNN. <title>

   - Status: Accepted
   - Date: YYYY-MM-DD

   ## Context

   ## Decision

   ## Options not taken

   ## Consequences
   ```

3. Add a row to the table above.

A record links other records only. Every other path stands in code marks, so that removing a file cannot break a record. A reversed decision gets a new record, and the old one gets the status `Replaced by NNNN`.

## Replacing a row of a table record

A row of record 0013 has the cells `| Subject | Rule | Reason | Option not taken |`. To replace one, write a new record that names the row, for example as `0013, Polling`, and note this in the index row of the table record, giving the number of the new record without a second link to it. The table record keeps its status, because its other rows still hold.

Plans and working papers lie under `specs/plans/`; they are not kept in step with the code, and no record links them.
