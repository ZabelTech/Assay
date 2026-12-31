# The `cairn` command line: frame and 15 commands

Detail for the brief. Where the prototype `cli-frame-prototype.ts` differs, this text wins. Where this text and the code of an earlier task differ in the words of a refusal, the words of that code win.

## Frame in `server/src/cli/index.ts`

- `COMMANDS`: one row per command with name, usage line, argument names, allowed flags, `createsDatabase`, `readOnly` and `run`. Argument names: `token_id` and `claim_id` for ids, `file` for a JSON file the command reads, `target` for the file `backup` writes. Tests find commands by these names.
- `usageText()` builds the usage text from `COMMANDS`. It prints commands as `cairn <command>`.
- `runCli(argv, deps)` keeps its name, its file and the injected `db`, `config` and `io`, and gains an optional `now` (a function that returns milliseconds).
- Order inside `runCli`: find the command, parse with `parseArgs` of `node:util` in strict mode, count the arguments, load the settings, apply the database rule, run, close what it opened.
- One `catch` prints the failure and calls `io.exit(1)`. It takes the place of the `catch` around `loadConfig` and prints a `ConfigError` in the lines that `catch` prints today. No error leaves `runCli`, also not one of an unknown kind. A usage text may have several lines; every other failure of a command is one line. Never print a stack.
- `startedDirectly()` replaces the comparison of `import.meta.url` with `process.argv[1]`. It resolves `process.argv[1]` with `createRequire(import.meta.url).resolve`, compares `realpathSync` of both sides, and returns false instead of throwing.

`parseArgs` in strict mode refuses `--day 7` (`Unknown option '--day'`), a trailing `--days` (`argument missing`) and `--days -1` (ambiguous). It lets `--days=-1`, `abc`, `1.5` and `1e3` through; the CLI refuses them. A whole number matches `^[0-9]+$`.

## Database rule

It applies only when no `db` is injected and the path is not `:memory:`.

| Command | If the file is missing |
| --- | --- |
| `admin bootstrap`, `claim add`, `claim import`, `claim list` | create it and say so on stderr |
| every other command | fail with `no database at <path>; check DB_PATH`, create nothing |

An unknown command, an unknown flag, a missing value and a wrong number of arguments fail before a setting is read or a file is opened.

`backup` opens its source itself with `readonly: true` and `fileMustExist: true`. Every other command uses `openDatabase` and so applies pending migration steps.

## Commands

Success lines keep the wording they have today. Every failure has exit code 1 and empty stdout.

| Command | Work | Fails with |
| --- | --- | --- |
| `token issue [--days N] [--audience HINT] [--purpose TEXT]` | 90 days without `--days`. Check the whole number, then pass the expiry (`now` plus N days) and `now` to the shared expiry rule (`tokenExpiryError` in `server/src/storage/tokens.repo.ts`), then call `TokensRepo.issue(opts, now)` | `--days: ` and the refusal of the rule |
| `token list` | One JSON object per line from `TokensRepo.list()`, without the secret | |
| `token revoke <token_id>` | Print `revoked <id>` only when `TokensRepo.revoke` reports a row | `token <id> not found` |
| `claim add <file>` | Keys `type`, `value`, `visibility`, `evidence`, `disclosure` only. The CLI sets id, subject, level and times | the unknown key by name and a pointer to `cairn claim import` |
| `claim update <claim_id> <file>` | The last four of these keys. Read and check the patch file first, then `ClaimsRepo.update(claim_id, mutate)`; `mutate` merges the patch and sets `updated_at`. `"disclosure": null` removes the wording, as the PUT route does. A `permissioned` claim, an endorsement included, gets its wording this way: `{"disclosure": "..."}` | the unknown key by name; `nothing to update`; `claim <id> not found` when `update` returns `undefined`; the refusal of `update` |
| `claim remove <claim_id>` | As today | `claim <id> not found` |
| `claim list` | One JSON claim per line, as today | |
| `claim export` | All claims as one JSON list, private and confidential ones included; the usage text says so | |
| `claim import <file>` | Read the list that `claim export` writes, write all claims in one transaction, then name the claims the server holds beyond the file, as today | not a list; a claim whose subject is not the server's subject (found as `claim add` finds it); any refusal of the write path, among them another value for an endorsement the server holds. It stops at the first claim it refuses |
| `subject verify <email>` | See below | an address that is not the server's subject |
| `admin bootstrap [--subject EMAIL]` | Issue the token and print it with the prefix `admin_token: `. Print `subject:` only when this run set the subject | `--subject: ` and the refusal of the address rule; the server has another subject |
| `ban list` | As today | |
| `ban add <ip> [--hours N]` | 24 hours without `--hours`, from `MANUAL_BAN_HOURS`, which stands in the CLI already; N is a whole number of at least 1 | not an address; `--hours` is no such number |
| `ban remove <ip>` | As today | `<ip> is not banned` |
| `backup <target>` | See below | the target exists already; no database |

`-` as a `file` reads stdin. A file that is missing or is not JSON fails with one line that names the file.

**`subject verify`.** The argument goes through `parseEmail`, then to `verifySubjectManually` in `server/src/verification/subject.ts`. It refuses an address that is not the server's subject, ignores case, and returns `{ email, verified_now, verified_at, challenge_method }`. It leaves a verified subject as it is, so `x:manual_cli` never replaces the record of a mail challenge; only an unverified one gets `x:manual_cli`. Print method and time and exit 0 in both cases. With `verified_now` true also print that no mail challenge took place; with false, that the subject was verified already. Do no second comparison and no read of your own.

**`admin bootstrap`.** `--subject` goes through `parseEmail(input)` in `server/src/domain/address.ts`, which throws on a refusal and returns the address in lower case. Store what it returns. All checks come before the first write.

**`backup`.** Create the target with flag `wx` and mode 600, then run `VACUUM INTO` on the read-only connection. `VACUUM INTO` accepts the empty file and keeps its mode. Remove the file if the copy fails. A copy of the main file with `copyFileSync` is no backup: recent changes stand in the `-wal` file.

## Cases

**`commands.test.ts`.** For each row of `COMMANDS`:

- its line stands in `usageText()`;
- an unknown flag, one argument too many, and none where it takes one: exit code 1, nothing on stdout, a dump of all tables unchanged.

An unknown id: exactly `token revoke`, `claim update`, `claim remove`. The test asserts this list.
A path that does not exist, and a file that is not JSON: exactly `claim add`, `claim update`, `claim import`. The test asserts this list. One line on stderr names the file; stdout is empty; the tables are unchanged.
An error of a kind the CLI does not know (drop a table, then list it): one line, exit code 1.
Four database cases in process, `runCli` without `db` and with a `config` whose `dbPath` is a file in the temporary directory: unknown command creates nothing; mistyped flag creates nothing; `token issue` without a database fails in one line and creates nothing; `claim list` starts a database and says so on stderr.

**`entry.test.ts`.** Exactly 8 process starts.

1. to 6. An unknown command through six path forms: absolute; relative; without extension; through a symlink in a directory whose name holds a space; from a checkout behind a symlinked directory; the same with `--preserve-symlinks-main`. Usage text and exit code 1. One of them also carries the junk setting `RATE_LIMIT_MAX=sixty` and still gets the usage text.
7. `claim list` with `RATE_LIMIT_MAX=sixty`: exit code 1, one line that names the setting, no stack.
8. A rejected claim piped into `claim add -`: exit code 1, a line that names the field, no stack.

Every start passes `timeout: 30_000` to `spawnSync`, because `spawnSync` blocks the test thread and only its own option ends a child that hangs. These tests get a test timeout of 40 seconds.

**`tokens.test.ts`, `subject.test.ts`, `claims-format.test.ts`, `backup.test.ts`.** The kept cases of the control files, and these:

- `--days` refused and no token stored: 99999, no value, `abc`, `-1`, `=-1`, `0`, `1.5`, `1e3`, 366. Accepted: 365. Every refusal asserts its message, not only the exit code.
- An import that holds a claim with attestation level `derived` exits 1 and stores nothing.
- A new `value` for an `email_attested` claim exits 1, prints the refusal of `ClaimsRepo.update` (the test takes the words from a direct call) and leaves the claim unchanged.
- `claim update` with `{"disclosure": "..."}` stores the wording of a `permissioned` claim and of an endorsement, whose value and attestation stay as they are. A wording that repeats five words of the claim in a row exits 1 with `repeats the confidential text`. `{"disclosure": null}` removes the wording of the `permissioned` claim, and exits 1 for a confidential one, which must have a wording.
- `GET /admin/api/subject` shows `x:manual_cli` after `subject verify`.
- The cases of `admin bootstrap --subject` set up an existing subject through the repository, not through a first bootstrap. They then still test the subject when a second bootstrap is refused for another reason.
- Four claims with four visibilities (the confidential one with its disclosure) export and import unchanged into an empty database.

**Words of the prototype.** Some kept cases assert words of the prototype for a rule that now has an owner elsewhere: `--days 0` and `--days 366`, another address in `subject verify`, a `--subject` that is no address, a rejected claim (the prototype prints one line per field, the write path throws one line that names claim, field and rule). They assert the words of the owner instead. For `--days` that is `--days`, the refusal of the expiry rule, and that no token was issued.

## Files to run the controls on the old code

The walk and the added cases cannot run before `COMMANDS` exists. Save the prototype as a scratch module beside your CLI and let the two test files take `COMMANDS` and `usageText` from it and `runCli` from your CLI. Repair an import of the scratch module if it no longer loads. Do not commit it.

Red on the planning tree:

| Control file | Red | Of |
| --- | --- | --- |
| `cli-entry-control.test.ts` | 10 | 12 |
| `cli-data-control.test.ts` | 8 | 11 |
| `cli-walk-control.test.ts` with the table of the prototype | 44 | 76 |
| `cli-added-cases.test.ts` with the table of the prototype | 13 | 14 |

In the first file, 4 of the 6 path forms end without output and with exit code 0.

`cli-planted-faults.mjs` is a scratch aid. Its search texts and test file names (`walk.test.ts`, `data-commands.test.ts`) fit the prototype only. Three of its faults (stored spelling, comparison of addresses, method label) are one fault in the list of the brief, because the manual verification owns those lines.

## Test helper `server/test/helpers/cli.ts`

It runs `runCli` with an optional `db`, `config` and `now`, and returns exit code, stdout lines and stderr lines, split at line breaks. It makes one temporary directory whose name starts with `assay-cli-` and removes it. It rethrows whatever `runCli` throws that is not its own exit signal, so an escaped error fails the case.

## Notes to hand over

For the README:

- CLI lines in a form that runs: `npm run -s cli -- <command>` in a checkout; `cairn <command>` in the container, where it runs as the user `node`.
- `subject verify` with the words `no mail challenge`.
- The export file is a JSON list of all claims, private and confidential ones included. It is the backup.
- `cairn claim update <claim_id> <file>` with `{"disclosure": "..."}` sets the wording that the recruiter page may use for a `permissioned` or confidential claim.
- A flag value that starts with a dash is written `--flag=value`.
- The four commands that create a database.
- What exits 1 now and did not before.

For the spec:

- `claim export` is no career object. CAREER adds the command that writes one.
- The export is a list of claims with the server-local visibility `confidential` and the field `disclosure`.
- Section 4.1: a self-hosted operator may assert the subject from the shell, recorded as `x:manual_cli`.

For the operations page:

- The usage line of `backup` as `usageText()` prints it.
- The backup is complete while the server runs, runs no migration step, has mode 600, refuses an existing file and needs room for a second copy.
- Every other command applies pending migration steps, so the backup comes first.
- The check before an upgrade is `claim export` and `claim import` of that file on a copy. An import stops at the first claim it refuses: repair or remove that claim and repeat until it passes.
- Evidence with a `cairn://evidence/` address, left from an earlier version, is refused there: take it out with `claim update`.
- Not tried: whether a command started with `fly ssh console -C` sees `OPERATOR_URL`; `fly ssh console -C 'printenv OPERATOR_URL'` shows it.
- The restore drill goes into a test file of its own.

For the intake skill:

- The `claim add` example needs `DB_PATH`.
- `the CLI rejects a disclosure` becomes `the server rejects`.
- A key outside the list now fails by name.
