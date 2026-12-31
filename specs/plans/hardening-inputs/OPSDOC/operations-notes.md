# Upgrade, roll back, move and check: what `docs/operations.md` must say

Part of the brief. Two starting points: "this release" and "the version before it" (the tag `full-scope-2026-12` and everything older).

## The sections of the page

- State: what the volume holds (see the fact "State on the volume"); who deletes each copy and when (submissions after `MATCH_RETENTION_DAYS`, ended mail links: daily and at start, DEC5, DEC38). `/data/evidence`, `/data/candidate-corpus` and `/data/wiki-repo` of an older volume: nothing reads them, the operator may delete them after a look.
- Back up: the command, the copy off the machine, volume snapshots. A backup needs as much room as the database again (at most about 920 MB): it goes to a path outside the 1 GB volume.
- Restore: a fenced block whose first line is `# restore-steps`.
- Upgrade, Roll back, Move to a new address, Open MCP: below.
- Stop and start: the stop lines, how long a stop waits (`SHUTDOWN_GRACE_SECONDS`: the default and the value in `fly.toml`), a running assessment, what the entry point does, what a refused start says.
- Storage: the ceiling for submissions, a full volume, removing a match. An assessment appears in the highscore at once, so removing it is also the way to take it off the page.
- Memory: at most 3 assessments at once, 150 MB per PDF parser, server and parser together under 450 MB of 512 MB, measured with the allocator setting of the image.
- What to watch: the call of `GET /admin/api/stats` and, per number, the value at which to act and the action (DEC33).
- Tokens: reader tokens at most 365 days, the admin token 90; issue, list, rotate, revoke; a new admin token after the old one ended. Versions before 0.1.0 had pages that kept the admin token in the browser under `assay_admin_token`: whoever used them clears the site data and rotates the token.
- Bans and limits: set and lifted by hand (DEC13); a 429 is a limit, not a ban.
- Log lines: a table with line, when, what to do; what the log shows on memory pressure, a full volume, a model error, a mail failure.
- `/healthz` proves that the process answers and which build it is, not that the database can be written (DEC39); the log and `since_start.faults` of the stats show failing writes. On a volume that cannot be written a call with a reader token is refused, because its read cannot be recorded; reads without a token go on (DEC42).

## Two ways to deploy

The page describes both. The first upgrade is done by hand, in the order below. Every later one is prepared by GitHub and starts after one click of the owner, see "Later upgrades".

## Order of the first upgrade, by hand

1. Drill on a scratch app first: create a scratch app with a scratch volume and invented data, start the version before this release on it, then go through steps 2 to 9, a roll back included. The owner does this before the first deployment to the live server. Until then every Fly step on the page is marked "Not tried".
2. Write down the image that runs now. Fly: `fly image show`. Docker: `docker inspect --format '{{.Image}}' <container>`. Without this reference there is no way back.
3. Compare every setting in `fly.toml` and every name that `fly secrets list` prints with `docs/configuration.md`. This release refuses to start on a malformed value, which the version before it accepted silently. `fly secrets list` shows names only: check the values where you keep them.
4. Verify the subject if it is not verified: the recruiter page answers 503 until then.
5. Check the claims, see below, until a whole import passes.
6. Back up, and bring the copy off the machine. Test that the copy opens on your own computer. A volume snapshot (`fly volumes snapshots create <volume id>`) is a second line, not the first.
7. Free space: a backup needs as much room as the database again, so it goes to a path outside the volume (`/tmp`; look with `df -h /tmp`). The copy that the migration runner writes lies beside the database and needs that room on the volume. Compare `df -h /data` with the size of `cairn.db` plus `cairn.db-wal`, and extend the volume first if the copy does not fit. A database at its largest, about 920 MB, does not fit twice on a volume of 1 GB.
8. Deploy the image that CI built and tested, by digest: read the digest of the tag `sha-<commit>` with `docker buildx imagetools inspect <image>:sha-<commit> --format '{{.Manifest.Digest}}'`, then `fly deploy --config fly.toml --image <image>@<digest> --ha=false` in a checkout of that commit.
9. Compare `/healthz` with the commit.
10. Only now store the Fly token at GitHub, see "Later upgrades". Until it is stored, reject every deployment that GitHub offers.

Before a further try after a failed one, move every `<database>.before-*.db` of the earlier try away. Otherwise the new version keeps the old copy and makes no new one.

## Later upgrades: GitHub prepares, the owner approves

The workflow `.github/workflows/deploy.yml` does this. Take names of jobs and steps from the file as it stands.

What happens: a merge to `main` starts CI. When CI is green and has pushed the image, the job `prepare` reads the digest of that image and writes a summary. The job `deploy` then waits for the approval. After it, exactly that digest is deployed, and the job checks that `/healthz` reports the commit. A pull request starts none of this.

What the owner does, each time:

1. Open the run and read the summary: commit and image.
2. Take the backup with the commands of the summary and bring it off the machine. The workflow takes none and cannot know whether there is one.
3. Write down the image that runs now (`fly image show`).
4. Choose `Review deployments` and approve.
5. See the job end green. If its last step is red, the server runs something else than expected: compare `/healthz` by hand and roll back if needed.

Rules the page states:
- One deployment runs at a time. When several wait, reject the older ones and approve the newest. The workflow refuses a run whose commit is no longer the tip of `main`.
- Rejecting a run changes nothing on the server.
- The way back is done by hand, see "Roll back". Reject every waiting run first, or an approval puts the new version back.

Settings, once, in this order. GitHub creates an environment by itself when a workflow names one that is missing, and that one asks nobody. So the environment comes before the token:

1. In the repository settings create the environment `production`. Add the owner as required reviewer. Allow deployments from the branch `main` only.
2. After the first upgrade by hand create a token that can change this one app only: `fly tokens create deploy -a <app>`. Check `fly tokens create deploy --help` for the option that sets an end date, and set one: the default is very long.
3. Store it as the secret `FLY_API_TOKEN` of the environment `production`. Never as a secret of the repository, where every workflow could read it.
4. Write down when the token ends. To replace it, create a new one, store it, and revoke the old one (`fly tokens list -a <app>`, `fly tokens revoke <id>`).

The image has to be readable for Fly. If the package on the registry is private, Fly cannot pull it.

Mark all of this "Not tried": no part of it can run without GitHub and Fly. The unit test of the workflow runs its scripts with stand-in programs only.

## Move the server to a new address

The order keeps every link working. Not tried on Fly.

1. Point the new name at the app and wait for its certificate (`fly certs add <new name> -a <app>`, then `fly certs show <new name> -a <app>`). The old address still serves.
2. In `fly.toml` set `OPERATOR_URL` to the new address and `OLD_HOSTS` to the old host name, in one change, and deploy it. The server refuses to start when `OLD_HOSTS` holds the host of `OPERATOR_URL`.
3. Check: `curl -sI https://<old name>/` answers 308 with the new address, and `/healthz` answers 200 under both names.
4. Tell everyone who holds a token the new address. A browser follows the redirect. Many clients drop the `Authorization` header when a redirect leads to another host, so a client with a token in the header is refused or sees public claims only until its address is changed. A token inside the link survives.
5. Links in mails sent before the move keep working through the redirect. Keep the old name on the app as long as anybody may hold such a link.

## Open MCP to callers without a token

`fly.toml` sets `MCP_PUBLIC = "false"`: every MCP request needs a token. The owner opens it with the final release, when the limits of this version are in place. No task and no workflow changes the value.

1. Before: read `docs/configuration.md` for the daily totals and the rate limit, set a spend limit at the model provider, and look at every claim with the visibility `public`: strangers can then read all of them.
2. Set `MCP_PUBLIC = "true"` in `fly.toml`, merge it and approve the deployment.
3. Check: `tools/list` without a token answers 200, `list_claims` without a token returns `public` claims only.
4. The way back: set the value to `"false"` again and deploy. Tokens stay valid all the time.

## Back up the version before this release

It has no `backup` command, and the new image cannot run beside it on Fly, where a volume belongs to one machine. Its own image holds what is needed. This block goes into the page as it stands; the drill runs it:

```sh
# backup-old-version
cd /app &&
node -e "process.umask(0o77);const f='/tmp/before-upgrade.db';if(require('fs').existsSync(f))throw Error(f+' exists');require('better-sqlite3')(process.env.DB_PATH,{readonly:true,fileMustExist:true}).backup(f).then(()=>console.log('saved '+f))"
```

It runs in a shell inside the running container: `docker exec -it <container> sh`, on Fly `fly ssh console`. It prints `saved /tmp/before-upgrade.db`, reads the database without changing it, includes what is still in the `-wal` file, refuses an existing file and writes with mode 600. Then bring the file off the machine (`fly ssh sftp get /tmp/before-upgrade.db`, or `docker cp`) at once, before the machine or the container stops, and delete it in the container: it holds private claims and token hashes.

Measured in planning on invented data, outside a container: every claim and a valid token after the restore, with the main file at 4,096 bytes and the rest in the `-wal` file. The version before this release then started on the restored file and read every claim.

## Check the claims

Only a break of the table rules (an unknown visibility or attestation level, or a column that disagrees with the stored claim) refuses the start. The refusal names the claim ids. Every other break lets the server start and stay up: a disclosure that repeats the confidential text, an evidence address that is not http or https (also `cairn://evidence/...` from the removed evidence store), an endorsement claim that is not `email_attested`. **A clean start does not mean clean claims.** Only the import check finds these.

1. With the version that runs: `claim export` into a file. The file holds private and confidential claims.
2. In a checkout of the new version, on a copy of the database: `DB_PATH=<copy> npm run -s cli -- claim import <file>`. The first command on the copy applies the migration steps, so a break of the table rules shows here too.
3. The import writes all claims or none and stops at the first claim it refuses. Repair that claim with `claim update` or `claim remove` of the version that wrote it, never by editing the database. Export again, and take a new copy of the database when the table rules refused it.
4. Repeat until the import passes. One run without a refusal is the proof; a run that named one claim says nothing about the others.
5. Delete the export and the copy.

## What the first start changes for good

Uploaded PDF files are deleted from the database, only their text stays. Failed submissions lose their text. Entries of the highscore from before this version stay public. The upgrade notes for each the claims that were not private at that moment, and the entry disappears as soon as one of them is deleted or made less visible. Such an entry can hold reworded text of a `permissioned` claim: read it with `cairn match show` and take it off with `cairn match remove`. Reader tokens that would live longer than 365 days are shortened. Mail links sent earlier no longer work. Submissions older than `MATCH_RETENTION_DAYS` are deleted at the first start, entries of the highscore included: set that value before the first start. Take these from the hand-overs and correct the list if the code differs.

A development server and every `cairn` command are the same in this: the next one on the new code migrates the database it opens. Copy that database first, with both side files.

## Roll back

First reject every deployment that waits for approval at GitHub, so that nobody puts the new version back by a click.

The restore steps need a shell on the volume while no server has the database open. A stopped container or machine has no shell, so each place has its own sequence.

Docker, tried in the control of this brief:

1. `docker stop <container>`.
2. Start a container of the old image on the same volume with a shell instead of the server: `docker run --rm -it -v <volume>:/data --entrypoint sh <old image>`. In a second terminal copy the file in: `docker cp before-upgrade.db <this container>:/data/restore.db`. Run the block `# restore-steps`, see `restored`, and leave the shell.
3. Only then start the old image as a server.

Fly, not tried. Check each command against the help of the tool, and try the whole sequence on the scratch app before the live deployment:

1. Keep visitors from starting the server: `fly.toml` has `auto_start_machines = true`. Give the machine a command that only waits (`fly machine update <machine id> --command "sleep 3600"`), so that whatever starts it starts no server. `fly.toml` also has `auto_stop_machines = "stop"`: switch it off for this machine until the restore is done (`--autostop=off`), or the platform may stop the machine in the middle. Look with `fly machine status <machine id>`.
2. Bring the copy onto the volume as `/data/restore.db` (`fly ssh sftp shell`, then `put`). Run the block `# restore-steps` in `fly ssh console` and see `restored`.
3. Deploy the image you wrote down in step 2 of the upgrade. See that this also puts the command of the server back.

The block prints `restored` as its last line. Without that line nothing was put in place: the line above it says why it stopped. It never overwrites a file it set aside earlier.

Never the other way round. The version before this release does not notice that a database was migrated: it opens it without an error, writes to it and fails later, at the first query that needs something the migration removed. A clean start proves nothing. A version with the migration runner refuses a newer database and names the step.

Everything written after the copy was made is lost: say so on the page.
