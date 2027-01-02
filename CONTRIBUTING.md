# Contributing

## Setup and checks

Use Node 22. Install dependencies and run the checks from the repository root.

```bash
npm ci
npm test
npm run build
npm run verify
```

For a local server, see [Run locally](README.md#run-locally). Biome handles formatting and linting through `npm run lint`. Follow the [project rules](CLAUDE.md) and write tests that say why the behavior matters.

Assay is the product and package. Cairn is the protocol, and `cairn` is the CLI. The [v0 specification](spec/cairn-v0.md) uses schema version `cairn/0.1` (§5).

## Match the change to its checks

- For a new setting, add a row to the [configuration reference](docs/configuration.md). The settings test compares the table with the code.
- For a new admin route, add a row to the [admin API reference](docs/admin-api.md). The reference test checks the registrations and access rules. Add the route to the open list only if it is meant to be open.
- For a change to stored data, add a named migration step. The migration tests check upgrades from existing database layouts.
- For a new log line, add a row to the [operations log table](docs/operations.md#log-lines).
- For behavior an MCP client can observe, update the [specification](spec/cairn-v0.md) in the same pull request. Update **Last updated** and add a line under **Changes**. The spec contract tests compare the documented surface with the implementation.
- For a new document or link, make sure the file is tracked so the [document test](server/test/unit/docs.test.ts) can check it.

## Pull requests and commits

Keep each pull request to one concern. Give security fixes their own pull requests. Merge the fix, deploy it, then announce it in the release notes. Use the pull request text as the merge commit body. In the security section of the pull request template, list the security-relevant changes or write `none`.

A commit subject starts with one of `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `build:`, `chore:`. A commit that changes a guard carries one of the literal words `auth`, `visibility`, `disclosure`, `limits` in its subject.

Every commit has a body that says why. A commit of more than 400 changed lines says why it is that large. A commit that removes a test names it and says what protects the behavior now. Use a merge commit for a branch whose individual commits matter.

### Check for empty commit bodies

Replace `<base>` and `<head>` with commit names before running:

```bash
for c in $(git rev-list --first-parent <base>..<head>); do
  b=$(git log -1 --format=%b $c | sed "/^[[:space:]]*$/d" | wc -l)
  t=$(git log -1 --format="%(trailers)" $c | sed "/^[[:space:]]*$/d" | wc -l)
  [ $((b-t)) -gt 0 ] || echo EMPTY $c
done
```

Before opening a pull request, run it from the branch point to your branch tip. After a merge, run it from the old tip of `main` to the new tip to check what landed. It should print nothing. Trailer-only bodies count as empty. The historical exceptions are `96bbeb9`, `897f972`, `bcd5b33`, and `02b362f`.

## Issues, decisions, and releases

Close an issue with a comment and preserve the original issue text. Record a decision or reversal in [the decision records](docs/decisions/). Mark a superseded record `Replaced by NNNN` with the new record number.

The owner merges and tags releases. After a merge to `main`, GitHub prepares deployment of the image that CI built and tested, identified by digest. The owner approves the deployment. A change to [the deploy workflow](.github/workflows/deploy.yml) goes in its own pull request and carries `auth` in its commit subject. Follow the [upgrade instructions](docs/operations.md#upgrade) for the operator's steps.

Working plans and inputs live under `specs/plans/`. Keep links to them out of documentation, tests, and decision records. Keep personal data and facts about a real profile out of working papers.
