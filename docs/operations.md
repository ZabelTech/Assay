# Operations

“This release” means the version with the `cairn` executable and database migrations. “Previous version” means `full-scope-2026-12` or earlier. In Docker, run a `cairn` command with `docker exec <container>` in front of it. On Fly, start the machine by opening the site or with `fly machine start <machine-id> -a <app>`, then open `fly ssh console -a <app>`. Commands that print or use public links read the running environment in that shell. Check the origin before sharing an issued link. On the previous version, run the same subcommands where available by replacing `cairn` with `node /app/server/dist/cli/index.js` inside the container.

## State

The live state is `/data/cairn.db` and its SQLite side files, `cairn.db-wal` and `cairn.db-shm`. They hold claims of every visibility, token hashes, audit records, mail-link state and submissions. SQLite removes the side files after the last connection closes cleanly. An unclean stop may leave committed writes in the WAL.

This release deletes submissions after `MATCH_RETENTION_DAYS` at startup, daily and on new submissions. The server clears ended mail-link rows at startup, daily even without requests, and when links are issued or used. A Fly machine that slept catches up at its next start. Subject links expire after 24 hours and endorsement links after 30 days. The cleanup keeps ended rows for up to another 30 days, counted from completion for completed endorsement requests. The operator owns all backup copies and any files a restore or migration left behind. Deleting a record in the application leaves any saved copies intact.

Older volumes may hold uploaded evidence in `/data/evidence`, candidate documents in `/data/candidate-corpus`, and a wiki repository in `/data/wiki-repo`. This release does not read them. Review their contents and remove them once the upgrade is accepted and you have decided which originals to keep. Keep them while a return to the previous version might still require them.

- This release — Tried by: the migration, daily cleanup, and submission retention tests.
- Previous version — Not tried: inspecting and deleting old feature directories.

## Back up

### This release

Run inside the running container. Use a destination outside the volume with room for another copy of the database. With the default submission and audit bounds, budget about 920 MB plus the size of your own claims. Check `df -h /tmp` first.

```sh
cairn backup <target>
```

Use a fresh destination such as `/tmp/before-deploy.db`. The command refuses an existing file and writes the backup with mode 600. It takes a consistent SQLite `VACUUM INTO` snapshot from a separate connection and includes committed WAL writes while the server runs. When a second connection held the write lock in a drill, a database request waited about five seconds. A direct copy of a live main file opened successfully but restored no claims on a small database and only 30 of 60 rows on a database of about 6 MB.

Copy the backup off the machine immediately, before it stops. Use `fly ssh sftp get /tmp/before-deploy.db -a <app>` or `docker cp <container>:/tmp/before-deploy.db ./before-deploy.db`. Restrict the off-machine copy to the owner, keep it in private storage, and test it with the restore procedure on a scratch server. Remove the temporary file in the container once the off-machine copy is confirmed, and delete retained copies once their recovery window ends. They contain private claims, token hashes and submissions.

On Fly, use `fly volumes snapshots create <volume-id> -a <app>` as another recovery copy. The off-machine SQLite backup is the primary copy.

- This release — Tried by: `restore-drill.test.ts` and `backup.test.ts` for the live backup, restored content and file handling. Not tried: Docker and Fly transfer or Fly volume snapshots.

### Previous version

Open a shell inside its own running container with `docker exec -it <container> sh` or `fly ssh console -a <app>`. This version has no `backup` subcommand. Its own image contains the SQLite library, and the Fly volume is attached to its running machine.

```sh
# backup-old-version
cd /app &&
node -e "process.umask(0o77);const f='/tmp/before-upgrade.db';if(require('fs').existsSync(f))throw Error(f+' exists');require('better-sqlite3')(process.env.DB_PATH,{readonly:true,fileMustExist:true}).backup(f).then(()=>console.log('saved '+f))"
```

Look for `saved /tmp/before-upgrade.db`. SQLite includes committed WAL data, refuses to replace an existing target through the check in the block, and creates the copy with mode 600. Follow the copy, storage and removal instructions above using the filename `before-upgrade.db`.

- Previous version — Tried by: `restore-drill.test.ts` and a local process rollback of `full-scope-2026-12`. The old process backup was taken with a 4,096-byte main file and pending WAL writes. Not tried: Docker and Fly shell or transfer steps.

## Restore

Stop all processes that have the database open before touching the volume. Use a shell with the volume mounted, as described under [Roll back](#roll-back). Copy the intended backup onto the volume as `/data/restore.db` and paste this entire block. It checks for the backup and for leftovers from an earlier restore before it moves anything.

```sh
# restore-steps
( set -e
cd /data
test -s restore.db || { echo "stopped: no file /data/restore.db"; exit 1; }
for f in cairn.db cairn.db-wal cairn.db-shm; do
  test ! -e "replaced-$f" || { echo "stopped: replaced-$f is still here"; exit 1; }; done
for f in cairn.db cairn.db-wal cairn.db-shm; do
  if [ -e "$f" ]; then mv "$f" "replaced-$f"; fi
done
mv restore.db cairn.db
echo restored )
```

Wait for `restored` before starting the matching server version. If the block stops, read its error and inspect the files before retrying. Leaving side files under their original names can make SQLite open the old WAL and silently return stale data. In a drill this returned one older claim in place of six.

Check `/healthz` and compare claims using a pre-backup reader token. This release can also export all claims for comparison, including private ones. Once the restore is accepted and you no longer need the displaced database, delete or archive `replaced-cairn.db` and any `replaced-cairn.db-wal` and `replaced-cairn.db-shm` together. They contain private state. Clear those paths before a second restore.

- This release — Tried by: `restore-drill.test.ts` with a stopped database and an empty directory.
- Previous version — Tried by: local process rollback using a pre-upgrade backup and the same restore block. Not tried: Docker and Fly volume access.

## Upgrade

### First upgrade by hand

1. Run this sequence on a scratch app first. Set the app name and region in a scratch configuration, create the app with `fly apps create <app>` and its volume with `fly volumes create data --region <region> --size 1 -a <app>`. Start the previous image there with its configuration, add invented data, upgrade, and roll back before touching the live server.
2. Record the image actually running. On Fly use `fly image show -a <app>`. In Docker use `docker inspect --format '{{.Image}}' <container>`. Keep its configuration too.
3. Compare `fly.toml` and the names from `fly secrets list -a <app>` with [configuration.md](configuration.md). Compare values with your own secret records. Fly lists secret names only. This release refuses malformed values the previous one could accept silently.
4. Verify the subject if needed. The recruiter page answers 503 until the subject is verified. On the current image, run the following with the subject's email address, such as `you@example.com`. Use the previous-version command prefix where appropriate. Manual verification sends no mail. This release records it as `x:manual_cli` and updates the old label during migration.

   ```sh
   cairn subject verify <email>
   ```

5. Run the claim check below and repeat until a whole import passes.
6. Back up the running server and transfer the copy off machine. Test it on your computer. You can also take a Fly volume snapshot.
7. Check `df -h /tmp` for the off-volume backup and `df -h /data` for the migration copy. Compare the latter with the size of the main file plus the WAL. With the defaults a database of about 920 MB cannot fit twice on a 1 GB volume. Extend the Fly volume first if needed with `fly volumes extend <volume-id> --size <size-in-GB> -a <app>`.
8. Find the digest of the image CI built and tested with the first command below. From a checkout of that commit, deploy by digest with the second.

   ```sh
   docker buildx imagetools inspect <image>:sha-<commit> --format '{{.Manifest.Digest}}'
   fly deploy --config fly.toml --image <image>@<digest> --ha=false
   ```

9. Compare `/healthz` with the commit and check the claims and recruiter page before accepting the upgrade.
10. Set up later deployments in the order below. Reject deployments offered by GitHub until the first upgrade is complete and the scoped token is in place.

On a retry after a failed start, move each `<database>.before-*.db` from the earlier try into private storage first. A pre-existing migration copy is kept and excludes writes since it was taken.

- Previous version to this release — Tried by: local process upgrade and rollback, including backup, migration and claim reads. Not tried: the scratch Fly deployment, volume extension, CI digest deployment, or Docker image operations.
- This release — Not tried: using the manual image deployment commands for a later release.

#### Check the claims

A break of the claims table rules stops startup. That includes an unknown visibility or attestation level, or an indexed column that disagrees with the stored JSON. The refusal names the affected claim IDs. Other invalid claims can survive startup. The import checks for these, including a disclosure that repeats confidential text, a non-HTTP(S) evidence address (including an old `cairn://evidence/…` address), or an endorsement without `email_attested` attestation.

On the running server, take a temporary backup for this check and export the claims with the version that wrote them. Use a fresh destination and a restrictive umask.

```sh
umask 077
cairn claim export > /tmp/claims.json
```

Copy the export into a private directory on your computer with `fly ssh sftp get /tmp/claims.json -a <app>` or `docker cp <container>:/tmp/claims.json ./claims.json`. Copy the check backup off the server as in [Back up](#back-up). In a checkout of the new version with dependencies installed, run the import on the check backup. Pending migrations apply to the copy first, so table rule failures can show up here too.

```sh
DB_PATH=<copy> npm run -s cli -- claim import <claims.json>
```

The import writes all claims or none and reports the first one it refuses. Repair that claim with the version that wrote it, using a patch with corrected fields or removing the claim if it should no longer be stored. Keep the export private, as it holds confidential and private claims.

```sh
cairn claim update <claim_id> <patch.json>
cairn claim remove <claim_id>
```

Export again after each repair. Take a fresh database copy after fixing a table-rule refusal. Repeat until the entire import succeeds. Delete the export, the check database and any backup it generated when finished.

- This release — Tried by: `restore-drill.test.ts` for startup, export, import refusal, repair and recheck.
- Previous version — Tried by: local process rehearsal for exporting a legacy database and importing on a copy. Not tried: repairing claims with the previous-version CLI.

#### What the first start changes

The migration removes uploaded PDFs from the database and keeps the extracted job text. Failed submissions lose their text. Previous highscore entries stay public. Each receives a list of the claims that were non-private at migration time. Deleting or reducing the visibility of one of these claims hides the entry. An older entry can contain reworded material from a `permissioned` claim. Inspect it with `cairn match show` and remove it with `cairn match remove` if needed.

Before the first start, set the retention period you intend to use. The server prunes submissions past that age at startup, including their highscore entries. Reader token expiries more than 365 days away are shortened. Existing verification mail links point to routes this release removed. Issue fresh links.

The first open by a development server or a `cairn` command that opens the database for writes also runs migrations. Back up before opening the database with new code. The migration runner saves a copy alongside the live database as `<database>.before-<step>.db`. It contains private claims and token hashes, and only the operator deletes it. Remove or archive it privately after validating the upgrade and closing the rollback window. The old feature directories remain on the volume as described under [State](#state).

- This release — Tried by: the migration, publication, token-cap and retention tests.
- Previous version — Not tried: first-start changes apply when it is upgraded to this release.

#### Later upgrades by approval

A merge to `main` starts CI. After CI passes and pushes the image, the Deploy workflow's `prepare` job runs **Confirm CI published the image from main**, **Read the digest of the pushed image**, and **Say what to do before the approval**. The `deploy` job waits for review in `production`, then runs **Stop if main has moved on**, **Deploy the image by its digest**, and **See that the server reports this commit**. A pull request does not start this deployment. Fly must be able to pull the image, so make the registry package readable by Fly.

Set up approval in this order. GitHub can create a missing environment without reviewers when a workflow references it.

1. Before the first merge that can trigger Deploy, open **Settings → Environments** and create or configure the environment `production`.
2. Under deployment protection rules, add the owner as the required reviewer.
3. Set the deployment branch policy to allow only `main`.
4. After the first manual upgrade, run `fly tokens create deploy -a <app>`. Check `fly tokens create deploy --help` for `--expiry` and set an expiry. Create the environment secret named `FLY_API_TOKEN` in `production`. Keep the token scoped to this app and out of repository-wide secrets. Record its expiry. To rotate it, create a new one, update the environment secret, and use `fly tokens list -a <app>` and `fly tokens revoke <id>` to revoke the old one.

For each run:

1. Open the job summary and check the commit and image.
2. Wake the machine if necessary. Follow the backup commands in the summary, bring the backup off the machine, and remove the temporary machine copy. The workflow does not take or verify a backup.
3. Record the running image with `fly image show -a <app>`.
4. Choose **Review deployments** and approve only the latest run, rejecting older ones. Rejection leaves the server as it was. Deployments run one at a time and the job refuses a commit that is no longer the tip of `main`.
5. Confirm that the job ends green. If **See that the server reports this commit** is red, check `/healthz` yourself and roll back if needed.

- This release — Not tried: GitHub environment setup, approval, token rotation and live deployment. `deploy-workflow.test.ts` checks workflow scripts with stand-ins.
- Previous version — Not tried: perform the first upgrade by hand before using the approval workflow.

## Roll back

First reject every deployment still waiting at GitHub. Use the saved image and database from before the upgrade. Restoring that backup discards writes made since it was taken. Keep the displaced database together with its side files while investigating any lost writes.

Restore before starting the older server. The previous version has no migration runner and can open a migrated database, write to it, and later fail on a missing column such as `pdf`. A successful start provides no guarantee. Versions with the migration runner refuse a database with a newer step and name that step.

### Docker

1. Stop the running container with `docker stop -t <seconds> <container>`. Use a timeout above the application shutdown grace period.
2. Start a shell with the same volume and the saved image. In a second terminal, copy in the saved database. Keep this shell open until the block prints `restored`.

   ```sh
   docker run --rm -it --name <restore-container> -v <volume>:/data --entrypoint sh <old-image>
   docker cp before-upgrade.db <restore-container>:/data/restore.db
   ```

   Run the restore block in the shell. For a noninteractive rehearsal, open the volume with a waiting container, stage the backup, then use `docker exec -i <restore-container> sh` and feed the block on standard input. Stop the waiting container afterward.

3. Exit the shell. Start the retained old container, or run a new container with the saved image, the same volume and the saved configuration. For example, if the saved settings are in an environment file:

   ```sh
   docker run -d --name <container> --env-file <saved-env-file> -p 3000:3000 -v <volume>:/data <old-image>
   ```

   Check claims using a reader token from before the backup.

### Fly

1. In the checkout for this app, change the running machine to a command that only waits. This prevents proxy autostart from starting the server during restore. Disable autostop for the restore and skip the server health check while the machine only runs `sleep`.

   ```sh
   fly machine update <machine-id> -a <app> --command "sleep 3600" --autostop=off --skip-health-checks
   fly machine status <machine-id> -a <app>
   ```

   Verify the command and status. If the machine is stopped, start it with `fly machine start <machine-id> -a <app>` only after the waiting command is configured.
2. Copy the backup with `fly ssh sftp put before-upgrade.db /data/restore.db -a <app>`. Open `fly ssh console -a <app>`, run the restore block, and wait for `restored`.
3. Deploy the saved image with `fly deploy --config fly.toml --image <old-image> --ha=false` using the saved configuration. Verify that the server command and autostop are restored, then check the health response and the old claims.

- This release — Tried by: local process rollback away from this release. Not tried: Docker or Fly rollback, including GitHub rejection and the Fly machine override.
- Previous version — Tried by: local process restart on the pre-upgrade backup with authenticated claim comparison. Not tried: Docker or Fly rollback.

## Move to a new address

1. Point the new name at the Fly app and request its certificate with `fly certs add <new-name> -a <app>`. Check readiness with `fly certs show <new-name> -a <app>`. Keep the old name connected.
2. Change `OPERATOR_URL` to the new HTTPS origin. In the same `fly.toml` change, set `OLD_HOSTS` to the old bare hostname. For multiple old names, use a comma-separated list of lowercase bare hostnames without ports. Leave the new hostname out of that list so the server can start. Deploy the change.
3. Check the redirect with `curl -sI https://<old-name>/`. Expect 308 and a `Location` on the new origin. Check `/healthz` for 200 on both names. The redirect preserves the path and query.
4. Give token holders the new address. Browsers can follow a link, including a token embedded in its path or query. Clients can drop the `Authorization` header on a cross-host redirect. Change their configured MCP URL to the new origin so they continue to send the token. Otherwise the request may be refused or see only public claims.
5. Keep the old name and certificate as long as an issued link may still be in use. Verification links issued by this release before the move continue through the redirect. Reissue links from before the upgrade.

- This release — Tried by: `old-hosts.test.ts` for redirects, path and query preservation, and health checks. Not tried: the Fly DNS, certificate and deployment sequence.
- Previous version — Not tried: it has no old-host redirect. Upgrade before moving so the previous address can forward requests.

## Open MCP

The shipped Fly configuration has `MCP_PUBLIC` set to `"false"`. The owner opens MCP after deploying the release with its limits in place.

1. Check the daily totals and rate limit in [configuration.md](configuration.md), set a spend limit at the model provider, and review all claims with `public` visibility.
2. Set `MCP_PUBLIC` to `"true"` in `fly.toml`, merge, and approve the deployment.
3. Check the public MCP endpoint with requests that carry no token. `tools/list` should return HTTP 200 with a JSON-RPC result. `list_claims` should return only public claims.

   ```sh
   curl -fsS https://<new-name>/mcp -H 'Content-Type: application/json' \
     --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   curl -fsS https://<new-name>/mcp -H 'Content-Type: application/json' \
     --data '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_claims","arguments":{}}}'
   ```

4. To close it again, set the value to `"false"` and deploy. Issued tokens remain valid.

- This release — Tried by: `mcp-private.test.ts` and `list_claims.test.ts` for the gate and anonymous visibility. Not tried: the live change and HTTP checks on Fly.
- Previous version — Not tried: leave its public MCP gate closed and open MCP after the upgrade.

## Stop and start

In Docker, use `docker stop -t <seconds> <container>` and `docker start <container>`. In Fly, use `fly machine stop <machine-id> -a <app>` and `fly machine start <machine-id> -a <app>`. The Fly proxy may restart a stopped machine as soon as a request arrives. Use the waiting command in [Roll back](#roll-back) when the server must stay off during maintenance.

This release handles SIGTERM and SIGINT. It stops accepting connections and waits up to `SHUTDOWN_GRACE_SECONDS`: 8 seconds by default and 120 seconds in `fly.toml`, with a 130-second kill timeout. Set the platform stop timeout above the shutdown grace. A running assessment may finish within the grace period, otherwise it is marked interrupted. The server closes its database after checkpointing the WAL. In the previous version there is no graceful stop handler, so keep the WAL with the main file and use a live backup before maintenance.

On Docker startup, the entry point gives the `node` user ownership of the volume when starting as root, then drops privileges before starting the server. An in-container `cairn` command also runs as `node` and leaves ownership alone. If the ownership fix fails, the container stops before starting the server. A plain `docker exec` and the Docker health check still run as root. A refused start prints `Configuration error:` followed by one line per problem. A database refusal identifies the path and reason. Correct the settings or the named database issue before trying again.

- This release — Tried by: `shutdown.test.ts` process and unit tests, `docker-entrypoint.test.ts`, and `start.test.ts`. Not tried: Docker and Fly stop and start commands.
- Previous version — Tried by: local process stop and restart in the rollback rehearsal. Not tried: Docker and Fly stop and start commands.

## Storage

The database ceiling used for admitting submissions and questions is `MATCH_MAX_DB_MB` (500 MB by default). It counts SQLite pages in use. Audit rows, writes in progress and operator claim writes can take the database beyond the submission ceiling. The actual volume also holds the WAL and backup copies. Check `df -h /data` if space is tight. On a physically full volume, remove an obsolete backup only after checking that it is expendable, or extend the volume to make writes possible again.

```sh
cairn match list
cairn match show <match_id>
cairn match remove <match_id>
```

List shows all retained submissions and their state, including failed, hidden and running entries. Show reads the job text and conversation. Show and remove accept either the match ID or public ID. A completed assessment appears on the highscore immediately. Remove takes it off the highscore and frees SQLite pages for reuse, even if the main file stays the same size. An update to a claim can hide entries or report that public entries used older wording. Use the list and show commands to locate and review those entries.

- This release — Tried by: `matches.test.ts`, `publication.test.ts`, and `stats.test.ts`. Not tried: recovering a physically full Fly volume or extending it.
- Previous version — Not tried: the submission management commands and configured retention ceiling are part of this release. Back up and upgrade to use them.

## Memory

This release admits at most three assessments in flight and parses PDFs one at a time in a separate process. The parser stops above 150 MB RSS. With `MALLOC_MMAP_THRESHOLD_` set to 131072 by the image, the allocator returns large freed buffers to the system. With three assessments and mixed 5 MB uploads, the server and PDF parser together peaked at 380–415 MB with that setting, within the 450 MB budget on a 512 MB machine. Without it the measured peak was 498 MB. The image also sets `NODE_OPTIONS` to enable source maps. Parser memory refusals and a machine-level kill show up differently in the logs below.

- This release — Tried by: the memory measurement recorded in `Dockerfile`, plus `admission.test.ts` and `pdf_parser.test.ts`.
- Previous version — Not tried: the memory figures apply to this release's image and parser limits.

## What to watch

Fetch `GET /admin/api/stats` with a current admin bearer token. Keep the token out of command history and logs. The endpoint returns 401 without a valid admin bearer and a successful read adds no admin audit row. Compare successive samples. Counters under `since_start` reset when the process restarts. `last_24_hours` is a rolling database-backed window and survives restarts. Request buckets count completed responses, excluding health checks and the current stats request. Faults include failed background jobs and MCP faults returned with HTTP 200. The model counters follow the structured request log. Retries within the provider client count once and failed requests add no tokens, so actual billed usage can be higher. Database used bytes exclude free pages, file bytes include them, and both exclude the WAL.

| Field | When to act |
| --- | --- |
| `version` | If it differs from the intended build, check the running image and deployment. |
| `uptime_seconds` | If it falls without a planned stop, deploy or idle restart, inspect platform and server logs. |
| `since_start.requests.2xx` | No action follows from the count alone. Inspect faults separately, as an MCP error can be sent with HTTP 200. |
| `since_start.requests.3xx` | After a move, sustained increases tell you clients still use the old address. Give those clients the new URL before retiring the old hostname. |
| `since_start.requests.4xx` | If three or more unexpected 4xx responses appear between samples, check route and status for expired tokens, bad requests or exceeded quotas. |
| `since_start.requests.5xx` | On a new 5xx, inspect the request and fault lines and check the database, mailer or model as appropriate. |
| `since_start.faults` | On any increase, find the fault or daily job error in the log and check whether the database can be written. |
| `since_start.model.calls` | When calls repeatedly exceed three per assessment or one per question, compare the model request steps and look for retries. |
| `since_start.model.failed` | If it increases, inspect provider errors and check key, limits and provider status. |
| `since_start.model.input_tokens` | When the per-call increase raises projected spend past your budget, review prompt sizes and lower the daily totals. |
| `since_start.model.output_tokens` | When the per-call increase raises projected spend past your budget, review response sizes and lower the daily totals. |
| `since_start.model.cache_read_tokens` | If it stays at zero across repeated calls with an unchanged prompt, check cache behavior at the provider before relying on cached pricing. |
| `since_start.model.cache_write_tokens` | If continued cache writes raise projected spend past your budget, review prompt reuse and the daily totals. |
| `last_24_hours.assessments.used` | At the limit, retry new assessments after older usage ages out. Check expected traffic and cost before changing the total. |
| `last_24_hours.assessments.limit` | At 0, assessments are disabled. If unintended, check `MATCHES_PER_DAY_TOTAL`. |
| `last_24_hours.questions.used` | At the limit, retry new questions after older usage ages out. Check expected traffic and cost before changing the total. |
| `last_24_hours.questions.limit` | At 0, questions are disabled. If unintended, check `QUESTIONS_PER_DAY_TOTAL`. |
| `submissions.running` | At 3, new assessments can be refused with 503. If the count stays at 3 beyond the five-minute assessment deadline, check for interruption or bookkeeping errors. |
| `submissions.failed` | If it rises in normal use, inspect the assessment, parser and model errors. |
| `submissions.published` | If there is a public entry that should come down, remove it with the match CLI. No action follows from the count alone. |
| `submissions.hidden` | No action follows from the count alone. This counter shows how many entries were taken off the public page after claim changes. Check claim edits and CLI notices if entries disappear unexpectedly. |
| `database.used_bytes` | When it reaches `database.limit_bytes`, remove unneeded submissions to admit new work. |
| `database.file_bytes` | If the file plus its WAL and backups leaves too little free space for the next migration copy, archive copies or extend the volume before upgrading. |
| `database.limit_bytes` | If the budgeted ceiling does not fit the volume alongside its WAL and copies, lower `MATCH_MAX_DB_MB` or extend the volume. |

- This release — Tried by: `stats.test.ts` for all fields, counter resets, limits and released pages. Not tried: acting on these readings on Fly.
- Previous version — Not tried: it has no stats endpoint. Use the process log, volume usage and provider usage until you upgrade.

## Tokens

A reader token lasts at most 365 days in this release. Issue it with the intended lifetime, share the URL privately, and keep the token ID for revocation. The list shows metadata without the token. To rotate a reader token, issue and deliver a replacement, verify the replacement, then revoke the old ID.

```sh
cairn token issue [--days N] [--audience HINT] [--purpose TEXT]
cairn token list
cairn token revoke <token_id>
```

An admin token lasts 90 days. It is printed once, at issuance. Store it privately and use it in the `Authorization: Bearer <admin-token>` header for admin routes. Bootstrap issues a token when no active one exists. Rotate invalidates all old admin tokens and issues one replacement, including when the previous one has expired. Revoke invalidates all admin tokens without issuing a replacement, and list shows metadata without secrets. Run these commands from a trusted shell on the database.

```sh
cairn admin bootstrap [--subject <email>]
cairn admin list
cairn admin rotate
cairn admin revoke
```

If you used an admin page before 0.1.0 that stored the token as `assay_admin_token`, clear that site's browser data and rotate the admin token after upgrading.

- This release — Tried by: the reader and admin token CLI and HTTP tests. Not tried: rotation in a live Docker or Fly instance.
- Previous version — Tried by: local process rollback, for issuing a reader token and using it before and after restore. Not tried: previous reader revocation and admin bootstrap. The previous CLI has no reader list or admin list, rotate or revoke commands. Upgrade to rotate an admin token that the previous version issued.

## Bans and limits

The operator sets bans by hand. Lift them with the CLI or let them expire. The default manual ban lasts 24 hours. Daily intake and question limits apply per client address and across all visitors. MCP tool calls use a per-token rate limit, or a per-address rate limit for anonymous callers. The audit log keeps the most recent 100,000 rows, with up to 50 claim IDs per list and a count of any omitted IDs. It includes authenticated MCP reads and completed assessments and questions. Bans affect stranger POST requests to the recruiter API and MCP without a valid token. Pages, verification links, the admin API and valid MCP token holders continue to work. IPv6 bans use the address's /64 network. On a request refused by a limit, including HTTP 429 or an MCP `rate_limited` error in HTTP 200, check the relevant quota and retry when it resets. A ban refusal is HTTP 403. When public MCP is closed, a caller without a valid token is refused at the credential check first with HTTP 401. Lifting a ban leaves the usage already counted against that address in place.

```sh
cairn ban list
cairn ban add <ip> [--hours N]
cairn ban remove <ip>
```

- This release — Tried by: `claims-and-bans.test.ts`, `bans.test.ts`, and the rate limit tests.
- Previous version — Not tried: use the previous-version shell prefix for the same ban subcommands. Its limits follow the older code.

## Log lines

On Fly read `fly logs -a <app>`. In Docker use `docker logs <container>`. The request log uses a route pattern, so a path-form reader token is kept out of that field. Use `request_id` to match a request and its fault. Use `ref` to match model and assessment lines. Keep the process log private because some errors contain stack traces or details from libraries.

| Line or event | When it appears | What to do |
| --- | --- | --- |
| `Cairn server listening on http://localhost:<port>, version <version>` | A process starts listening. | Check the reported build against the expected image. |
| `Configuration error: <problem>` | A setting is invalid, the subject is missing, or the database cannot be opened. | Correct the named setting or inspect the reported database issue and start again. |
| `MCP answers callers without a token` | MCP is open. | Ensure this matches the intended public gate. |
| `MCP refuses callers without a token` | MCP requires a token. | Use a valid token or follow [Open MCP](#open-mcp) for intended public access. |
| `Mail is off: set MAILER=smtp and SMTP_HOST to turn it on` | No SMTP transport is configured. | Configure mail if verification or invitations need to send a message. |
| `Assessments are off: set ANTHROPIC_API_KEY and LLM_MODEL to turn them on` | No model client is configured. | Configure the provider if assessments should be available. |
| `SUBJECT differs from the subject in the database, and the database counts` | The configured and saved subjects differ. | Confirm the mounted database is the intended one. Use the subject change procedure for an intentional address change. |
| `OPERATOR_URL is plain http: links and the tokens in them travel unencrypted` | The nonlocal public origin is HTTP. | Configure HTTPS before issuing links. |
| `request` | A request finishes. The line includes method, route, status, request ID and duration. | Use the status and route to investigate HTTP errors. Health checks are omitted. |
| `fault` with an error stack or message | A request handler or tool encounters an unexpected error. | Match the request ID, then inspect the error. SQLite write failures and SMTP transport failures can appear here. An MCP failure may still have HTTP status 200. |
| `audit_rows_removed` | The first time in a process that an MCP audit write evicts old rows at the cap. | Review retention needs and export audit history if needed before rows age out. |
| `match database ceiling reached` | New work meets the configured database ceiling. The line shows used MB and the ceiling. | Check used pages and actual free space, then remove unneeded submissions or make room. |
| `assessment` | An assessment finishes or fails. The line includes the reference, outcome and duration. | Look up matching model and fault lines for a failed assessment. |
| `match bookkeeping failed` | A background assessment could not record its final state. | Check storage or the database error. A restart marks abandoned assessments interrupted. |
| `fault` with `error: "match bookkeeping failed"` | The structured companion to the line above. | Use the reference and request ID to find the assessment. |
| `match failed:` | An assessment or follow-up fails, for example after a model error or deadline. | Check the accompanying error and any matching model lines. |
| `PDF parsing failed: <reason>` | The PDF parser rejects a document, times out, or hits its memory limit. | Ask the submitter for a smaller or simpler PDF, or use text input. |
| `job link failed: <reason>` | The server cannot retrieve or read a job description URL. | Check the link or use text input. |
| `model answer did not fit the schema, sending the request again` | The model adapter retries an unusable structured answer. | Check repeated occurrences and the model setting if assessment failures increase. |
| `model_request` with `error` | The model client fails to complete a request. | Check model and provider status, credentials, quotas and deadline. |
| `model_request` with token counts and `stop_reason` | A model response arrives. | Use its step, duration and token counts to investigate incomplete answers or rising spend. |
| `migration` with `text: "migration: backup written to <path>"` | The migration runner makes the pre-upgrade copy. | Keep it private through the rollback window. |
| `migration` with `text: "migration: kept the existing backup <path>, written <time>; it does not hold what was stored since"` | An earlier copy prevented another migration backup. | Confirm you have a current off-machine backup. Follow the retry instructions before the next attempt. |
| `migration` with `text: "migration: applied <step>"` | A step finishes on an existing database. | Follow startup and health logs to confirm the rest of the upgrade. |
| `migration` with `text: "migration: removed stored files from <count> match_sources rows; this step is one-way"` | The stored-PDF migration removes uploaded files. | Use the pre-upgrade copy if rolling back. |
| `daily job failed` | A scheduled cleanup throws. | Check the named job and its error. Investigate write access and free space. |
| `<signal> received: no new connections, waiting up to <ms> ms for work in flight` | A graceful stop begins. | Allow the grace period to finish. |
| `stopped after <ms> ms, <count> assessment(s) marked as interrupted` | The database is closed and the graceful stop is complete. | If the count is positive, an assessment must be resubmitted. |

If the host kills the machine for memory pressure, the process may stop without a final line. Check the platform for an out-of-memory event. The parser's own memory refusal appears as `PDF parsing failed: PDF needed more than 150 MB`. A full writable volume can make SQLite return its SQLITE_FULL error in a fault or migration error, even when `/healthz` answers 200. When mail sending is disabled, the admin send route returns 503 with `mail_unavailable`; when SMTP fails during a send, use the matching fault and request status to trace the failure. Verification links already sent can still be used if they are valid.

- This release — Tried by: the source log call inventory, `request-log.test.ts`, `stats.test.ts`, and the shutdown and PDF parser tests. Not tried: diagnosing an actual Fly out-of-memory eviction, a physically full volume or a live mail/provider outage.
- Previous version — Not tried: the log table is for this release. Use the previous image's startup and error output for that process.

## `/healthz`

```sh
curl -fsS https://<host>/healthz
```

This release returns HTTP 200 and `ok <version>`. For CI images the version ends with `+` and the first 12 characters of the build commit. The listening line and MCP resource `cairn://server_info` report the same version. For a local image build, supply the commit using `--build-arg GIT_SHA=<commit>`. A local build without a supplied commit can end in `+unknown`. The previous version answers `ok`.

This check proves that the process responds. A full, read-only or unwritable database can still produce 200 here. Check the fault log and `since_start.faults`. If the database cannot record a reader-token access, the read is refused. Anonymous reads still work wherever public MCP is enabled, because they need no access row.

- This release — Tried by: `version.test.ts`, `stats.test.ts`, and the local upgrade rehearsal.
- Previous version — Tried by: the local rollback rehearsal. Not tried on Fly.
