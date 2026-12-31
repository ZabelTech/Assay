// Restore drill. It does what the operations page tells an operator to do, on real
// files: back up while the server has the database open, put the backup in place of an old
// database with the commands of the page, start on it, and read everything back.
// WHY: the backup is the only way back after a lost volume or a bad upgrade. A copy of
// cairn.db alone opens without an error and silently lacks the newest writes.
//
// The steps delete nothing: the database that is replaced is set aside with both side files,
// because after an unclean stop its newest writes are in the -wal file.
//
// PROTOTYPE. Delete this paragraph. Three stand-ins must be replaced:
//   backup()   -> the real command, runCli(["backup", file]) with its own connection
//   PAGE       -> the text of docs/operations.md
//   openDatabase + repositories -> buildTestServer with DB_PATH set to the restored file in its
//                 environment map, and list_claims through the helper's request function with
//                 the token that was issued before the backup
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaimsRepo } from "../../src/storage/claims.repo.js";
import { openDatabase } from "../../src/storage/db.js";
import { TokensRepo } from "../../src/storage/tokens.repo.js";
import { defaultClaims } from "../fixtures/claims.js";

type Db = ReturnType<typeof openDatabase>;

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/, "");

// Stand-in for docs/operations.md. The drill runs the fenced block that starts with the
// marker line, so the page cannot drift from what is tested.
const PAGE = `
## Restore

Stop the server. Copy the backup file into the data directory as \`restore.db\`. Then:

\`\`\`sh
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
\`\`\`

Start the server.

## Back up the version before this release

\`\`\`sh
# backup-old-version
cd /app &&
node -e "process.umask(0o77);const f='/tmp/before-upgrade.db';if(require('fs').existsSync(f))throw Error(f+' exists');require('better-sqlite3')(process.env.DB_PATH,{readonly:true,fileMustExist:true}).backup(f).then(()=>console.log('saved '+f))"
\`\`\`
`;

function pageBlock(page: string, marker: string): string {
	const block = new RegExp(`\`\`\`sh\\n# ${marker}\\n([\\s\\S]*?)\`\`\``).exec(page);
	if (!block?.[1]) throw new Error(`the page has no block that starts with '# ${marker}'`);
	return block[1];
}

// Runs the page's commands with /data pointing at a temporary directory. They go to a shell on
// standard input and without -e, as when an operator pastes them: the block has to stop by itself.
function restoreAsThePageSays(page: string, dataDir: string) {
	const script = pageBlock(page, "restore-steps").replaceAll("/data", dataDir);
	const said = execFileSync("sh", [], { input: script, encoding: "utf8" });
	if (!/^restored$/m.test(said)) throw new Error(said);
}

// The version before this release has no backup command. The page gives one line of node that
// runs inside its container; here /app is this checkout and the file under /tmp goes to a temporary directory.
function backupOldVersionAsThePageSays(page: string, dbPath: string, dataDir: string) {
	const script = pageBlock(page, "backup-old-version")
		.replaceAll("/app", REPO_ROOT)
		.replaceAll("/tmp/before-upgrade.db", join(dataDir, "before-upgrade.db"));
	execFileSync("sh", ["-e", "-c", script], {
		stdio: "pipe",
		env: { PATH: `${dirname(process.execPath)}:${process.env.PATH}`, DB_PATH: dbPath },
	});
}

// Stand-in for `cairn backup <file>`: a second connection, as the operator's CLI process has.
function backup(dbPath: string, file: string) {
	const cli = openDatabase(dbPath);
	cli.prepare("VACUUM INTO ?").run(file);
	cli.close();
}

describe("restore drill", () => {
	let dir: string;
	const open: Db[] = [];
	const track = (db: Db) => {
		open.push(db);
		return db;
	};

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "restore-drill-"));
	});
	afterEach(() => {
		for (const db of open.splice(0)) if (db.open) db.close();
		rmSync(dir, { recursive: true, force: true });
	});

	// A running server with a profile and one issued reader token. The connection stays open.
	function runningServer() {
		const path = join(dir, "live.db");
		const db = track(openDatabase(path));
		for (const c of defaultClaims) new ClaimsRepo(db).insert(c);
		const issued = new TokensRepo(db).issue({
			expires_at: new Date(Date.now() + 86_400_000).toISOString(),
		});
		return { path, token: issued.token };
	}

	// A data directory as a killed server leaves it: an older database with its two side files.
	function crashedDataDir() {
		const dataDir = join(dir, "data");
		const src = join(dir, "old.db");
		const old = track(openDatabase(src));
		const [first] = defaultClaims;
		if (!first) throw new Error("the claims fixture is empty");
		new ClaimsRepo(old).insert({ ...first, claim_id: "clm_stale_row" });
		mkdirSync(dataDir);
		for (const ext of ["", "-wal", "-shm"])
			copyFileSync(src + ext, join(dataDir, `cairn.db${ext}`));
		return dataDir;
	}

	it("a backup taken while the server runs restores every claim and keeps issued tokens valid", () => {
		const live = runningServer();
		// Precondition: the newest writes are still in the -wal file. Without it this test could
		// not tell a real backup from a copy of the main file.
		expect(statSync(`${live.path}-wal`).size).toBeGreaterThan(0);

		const dataDir = crashedDataDir();
		backup(live.path, join(dataDir, "restore.db"));
		expect(existsSync(join(dataDir, "restore.db-wal"))).toBe(false);

		restoreAsThePageSays(PAGE, dataDir);

		const restored = track(openDatabase(join(dataDir, "cairn.db")));
		expect(restored.pragma("integrity_check", { simple: true })).toBe("ok");
		const ids = new ClaimsRepo(restored)
			.list()
			.map((c) => c.claim_id)
			.sort();
		expect(ids).toEqual(defaultClaims.map((c) => c.claim_id).sort());
		expect(new TokensRepo(restored).check(live.token).kind).toBe("valid");
		// The replaced database is kept, not deleted.
		const kept = track(openDatabase(join(dataDir, "replaced-cairn.db")));
		expect(new ClaimsRepo(kept).list().map((c) => c.claim_id)).toEqual(["clm_stale_row"]);
	});

	it("the same steps restore into an empty directory", () => {
		const live = runningServer();
		const dataDir = join(dir, "fresh");
		mkdirSync(dataDir);
		backup(live.path, join(dataDir, "restore.db"));
		restoreAsThePageSays(PAGE, dataDir);
		const restored = track(openDatabase(join(dataDir, "cairn.db")));
		expect(new ClaimsRepo(restored).list().length).toBe(defaultClaims.length);
		expect(existsSync(join(dataDir, "replaced-cairn.db"))).toBe(false);
	});

	it("the steps stop before they move anything when the backup file is missing", () => {
		const dataDir = crashedDataDir();
		expect(() => restoreAsThePageSays(PAGE, dataDir)).toThrow();
		expect(existsSync(join(dataDir, "cairn.db"))).toBe(true);
		expect(existsSync(join(dataDir, "cairn.db-wal"))).toBe(true);
	});

	it("a second restore stops while the files of the first one are still set aside", () => {
		// WHY: the files set aside are the only copy of what the old database held. A second run
		// must not write over them.
		const live = runningServer();
		const dataDir = crashedDataDir();
		backup(live.path, join(dataDir, "restore.db"));
		restoreAsThePageSays(PAGE, dataDir);
		backup(live.path, join(dataDir, "restore.db"));
		expect(() => restoreAsThePageSays(PAGE, dataDir)).toThrow();
		const kept = track(openDatabase(join(dataDir, "replaced-cairn.db")));
		expect(new ClaimsRepo(kept).list().map((c) => c.claim_id)).toEqual(["clm_stale_row"]);
		expect(existsSync(join(dataDir, "restore.db"))).toBe(true);
	});

	it("the line of node for the version before this release copies a database that is in use", () => {
		// WHY: that version has no backup command, and its first upgrade is the one that needs a way
		// back most. A copy of cairn.db alone would lack what is still in the -wal file.
		const live = runningServer();
		expect(statSync(`${live.path}-wal`).size).toBeGreaterThan(0);
		const dataDir = crashedDataDir();
		backupOldVersionAsThePageSays(PAGE, live.path, dataDir);
		const saved = join(dataDir, "before-upgrade.db");
		// It holds private claims and token hashes.
		expect(statSync(saved).mode & 0o777).toBe(0o600);
		expect(() => backupOldVersionAsThePageSays(PAGE, live.path, dataDir)).toThrow();

		copyFileSync(saved, join(dataDir, "restore.db"));
		restoreAsThePageSays(PAGE, dataDir);
		const restored = track(openDatabase(join(dataDir, "cairn.db")));
		expect(new ClaimsRepo(restored).list().length).toBe(defaultClaims.length);
		expect(new TokensRepo(restored).check(live.token).kind).toBe("valid");
	});

	it("a second backup to the same file is refused and leaves the first one as it was", () => {
		const live = runningServer();
		const file = join(dir, "backup.db");
		backup(live.path, file);
		const size = statSync(file).size;
		expect(() => backup(live.path, file)).toThrow(/already exists/);
		expect(statSync(file).size).toBe(size);
	});
});
