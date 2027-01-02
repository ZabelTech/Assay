# Operations

“This release” means the version with the `cairn` executable and database migrations. “Previous version” means `full-scope-2026-12` or earlier. In Docker, run a `cairn` command with `docker exec <container>` in front of it. On Fly, start the machine by opening the site or with `fly machine start <machine-id> -a <app>`, then open `fly ssh console -a <app>`. On the previous version, run the same subcommands where available by replacing `cairn` with `node /app/server/dist/cli/index.js` inside the container.

## State

The live state is `/data/cairn.db` and its SQLite side files, `cairn.db-wal` and `cairn.db-shm`. They hold claims of every visibility, token hashes, audit records, mail-link state and submissions. SQLite removes the side files after the last connection closes cleanly. An unclean stop may leave committed writes in the WAL.

This release deletes submissions after `MATCH_RETENTION_DAYS` at startup, daily and on new submissions. Expired mail-link rows are cleared at startup and daily. The operator owns all backup copies and any files a restore or migration left behind. Deleting a record in the application leaves any saved copies intact.

Older volumes may hold uploaded evidence in `/data/evidence`, candidate documents in `/data/candidate-corpus`, and a wiki repository in `/data/wiki-repo`. This release does not read them. Review their contents and remove them once the upgrade is accepted and you have decided which originals to keep. Keep them while a return to the previous version might still require them.

- This release — Tried by: the migration, daily cleanup, and submission retention tests.
- Previous version — Not tried: inspecting and deleting old feature directories.

## Back up

### This release

Run inside the running container. Use a destination outside the volume with room for another copy of the database. With the default submission and audit bounds, budget about 920 MB plus the size of your own claims. Check `df -h /tmp` first.

```sh
cairn backup /tmp/before-deploy.db
```

Use a fresh destination. The command refuses an existing file and writes the backup with mode 600. It takes a consistent SQLite `VACUUM INTO` snapshot from a separate connection and includes committed WAL writes while the server runs. When a second connection held the write lock in a drill, a database request waited about five seconds. A direct copy of a live main file opened successfully but restored no claims on a small database and only 30 of 60 rows on a database of about 6 MB.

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

1. Run this sequence on a scratch app first. Create a scratch app and volume, start the previous image, add invented data, upgrade, and roll back before touching the live server.
2. Record the image actually running. On Fly use `fly image show -a <app>`. In Docker use `docker inspect --format '{{.Image}}' <container>`. Keep its configuration too.
3. Compare `fly.toml` and the names from `fly secrets list -a <app>` with [configuration.md](configuration.md). Compare values with your own secret records. Fly lists secret names only. This release refuses malformed values the previous one could accept silently.
4. Verify the subject if needed. The recruiter page answers 503 until the subject is verified. On the current image, run the following, using the previous-version command prefix where appropriate.

   ```sh
   cairn subject verify you@example.com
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

With the version that wrote the claims, export to a fresh file in a private directory. Protect it with a restrictive umask. In a checkout of the new version with dependencies installed, import on a copy of the database. The new CLI applies pending migrations to the copy first, so table rule failures can show up here too.

```sh
umask 077
cairn claim export > claims.json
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

Before the first start, set the retention period you intend to use. The server prunes submissions past that age at startup, including their highscore entries. Reader token expiries more than 365 days away are shortened. Existing mail links stop working after their stored state changes.

The first open by a development server or a `cairn` command that opens the database for writes also runs migrations. Back up before opening the database with new code. The migration runner saves a copy alongside the live database as `<database>.before-<step>.db`. It contains private claims and token hashes, and only the operator deletes it. Remove or archive it privately after validating the upgrade and closing the rollback window. The old feature directories remain on the volume as described under [State](#state).

- This release — Tried by: the migration, publication, token-cap and retention tests.
- Previous version — Not tried: first-start changes apply when it is upgraded to this release.

#### Later upgrades by approval

A merge to `main` starts CI. After CI passes and pushes the image, the Deploy workflow's `prepare` job runs **Confirm CI published the image from main**, **Read the digest of the pushed image**, and **Say what to do before the approval**. The `deploy` job waits for review in `production`, then runs **Stop if main has moved on**, **Deploy the image by its digest**, and **See that the server reports this commit**. A pull request does not start this deployment. Fly must be able to pull the image, so make the registry package readable by Fly.

Set up approval in this order. GitHub can create a missing environment without reviewers when a workflow references it.

1. In repository **Settings → Environments**, create or configure the environment `production`.
2. Under deployment protection rules, add the owner as the required reviewer.
3. Set the deployment branch policy to allow only `main`.
4. After the first manual upgrade, run `fly tokens create deploy -a <app>`. Check `fly tokens create deploy --help` for `--expiry` and set an expiry. Create the environment secret named `FLY_API_TOKEN` in `production`. Keep the token scoped to this app and out of repository-wide secrets. Record its expiry. To rotate it, create a new one, update the environment secret, and use `fly tokens list -a <app>` and `fly tokens revoke <id>` to revoke the old one.

For each run:

1. Open the job summary and check the commit and image.
2. Wake the machine if necessary. Follow the backup commands in the summary and bring the backup off the machine. The workflow does not take or verify a backup.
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

   Run the restore block in the shell. In automation, omit `-t`, keep `-i`, and feed the block on standard input after staging the backup.

3. Exit the shell. Start a server container with the saved image, the same volume and the saved configuration. Check claims using a reader token from before the backup.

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
