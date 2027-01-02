// Restoring just the main file can open successfully and silently return stale claims.
import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import type { Claim } from "../../src/domain/types.js";
import {
	defaultClaims,
	identityClaim,
	permissionedEmploymentClaim,
	publicProjectClaim,
} from "../fixtures/claims.js";
import { callCli } from "../helpers/cli.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";

const appDir = fileURLToPath(new URL("../../..", import.meta.url));
const pagePath = join(appDir, "docs/operations.md");
const dbFiles = ["cairn.db", "cairn.db-wal", "cairn.db-shm"];

function pageBlock(marker: string): string {
	const page = readFileSync(pagePath, "utf8");
	const block = new RegExp(`\`\`\`sh\\n# ${marker}\\n([\\s\\S]*?)\`\`\``).exec(page)?.[1];
	if (!block) throw new Error(`operations.md has no shell block starting with '# ${marker}'`);
	return block;
}

function restore(dataDir: string) {
	// Feed the block on stdin without -e, as if pasted into a shell. The block must stop itself.
	return spawnSync("sh", [], {
		input: pageBlock("restore-steps").replace("cd /data", 'cd "$DRILL_DATA"'),
		encoding: "utf8",
		env: { PATH: process.env.PATH, DRILL_DATA: dataDir },
	});
}

function backupOldVersion(dbPath: string, target: string) {
	const script = pageBlock("backup-old-version")
		.replace("cd /app", 'cd "$DRILL_APP"')
		.replace("'/tmp/before-upgrade.db'", "process.env.DRILL_TARGET");
	return spawnSync("sh", [], {
		input: `umask 022\n${script}`,
		encoding: "utf8",
		env: {
			PATH: `${dirname(process.execPath)}:${process.env.PATH}`,
			DB_PATH: dbPath,
			DRILL_APP: appDir,
			DRILL_TARGET: target,
		},
	});
}

function cli(dbPath: string, args: string[]) {
	return callCli(args, {
		config: loadConfig({ DB_PATH: dbPath, SUBJECT: identityClaim.subject }),
	});
}

function listClaims(server: TestServer, token?: string) {
	return server.request({
		method: "tools/call",
		params: { name: "list_claims", arguments: {} },
		token,
	});
}

function fileContents(dir: string) {
	return readdirSync(dir).map((name) => ({ name, bytes: readFileSync(join(dir, name)) }));
}

function expectFilesUnchanged(dir: string, before: ReturnType<typeof fileContents>) {
	expect(readdirSync(dir)).toEqual(before.map(({ name }) => name));
	for (const { name, bytes } of before) {
		expect(readFileSync(join(dir, name)).equals(bytes), name).toBe(true);
	}
}

describe("database restore drill", () => {
	let dir: string;
	const servers: TestServer[] = [];

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "restore-drill-"));
	});
	afterEach(() => {
		for (const server of servers.splice(0)) server.close();
		rmSync(dir, { recursive: true, force: true });
	});

	async function start(path: string, claims?: Claim[], mcpPublic = false) {
		const server = await buildTestServer({ env: { DB_PATH: path }, claims, mcpPublic });
		servers.push(server);
		return server;
	}

	async function liveDatabase() {
		const path = join(dir, "live.db");
		const staleId = "clm_stale_row";
		const server = await start(path, [{ ...identityClaim, claim_id: staleId }]);
		const { token } = server.issueToken();

		// Stage an earlier snapshot with its side files still present, as after an unclean stop.
		// It accepts the same token, so a stale WAL will return the old claim instead of an auth error.
		const dataDir = join(dir, "data");
		mkdirSync(dataDir);
		for (const name of dbFiles) {
			copyFileSync(path + name.slice("cairn.db".length), join(dataDir, name));
		}
		server.claims.delete(staleId);
		for (const claim of defaultClaims) server.claims.insert(claim);

		const before = await listClaims(server, token);
		expect(before.status).toBe(200);
		expect(before.body.result.claims).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ claim_id: permissionedEmploymentClaim.claim_id }),
			]),
		);
		// The CLI opens its own connection while this server holds the newer writes in the WAL.
		expect(statSync(`${path}-wal`).size).toBeGreaterThan(0);
		return { path, token, before: before.body, dataDir };
	}

	function backUp(source: string, target: string) {
		const result = cli(source, ["backup", target]);
		expect(result.code, result.stderr.join("\n")).toBe(0);
		expect(existsSync(`${target}-wal`)).toBe(false);
	}

	async function expectRestored(dataDir: string, live: Awaited<ReturnType<typeof liveDatabase>>) {
		const restoredPath = join(dataDir, "cairn.db");
		const restored = await start(restoredPath);
		const answer = await listClaims(restored, live.token);
		expect(answer.body).toEqual(live.before);
		expect(answer.status).toBe(200);
		// The public protocol hides private claims even from a reader token.
		const original = cli(live.path, ["claim", "export"]);
		const recovered = cli(restoredPath, ["claim", "export"]);
		expect(original.code).toBe(0);
		expect(recovered).toEqual(original);
	}

	it("replaces a stopped database with both side files and can still read the database set aside", async () => {
		const live = await liveDatabase();
		const { dataDir } = live;
		backUp(live.path, join(dataDir, "restore.db"));
		expect(restore(dataDir)).toMatchObject({ status: 0, stdout: "restored\n" });
		await expectRestored(dataDir, live);

		for (const name of dbFiles) expect(existsSync(join(dataDir, `replaced-${name}`))).toBe(true);
		const kept = await start(join(dataDir, "replaced-cairn.db"), undefined, true);
		const answer = await listClaims(kept);
		expect(answer.status).toBe(200);
		expect(answer.body.result.claims).toMatchObject([{ claim_id: "clm_stale_row" }]);
	});

	it("restores into an empty directory and accepts the reader token issued before the backup", async () => {
		const live = await liveDatabase();
		const dataDir = join(dir, "empty");
		mkdirSync(dataDir);
		backUp(live.path, join(dataDir, "restore.db"));
		expect(restore(dataDir)).toMatchObject({ status: 0, stdout: "restored\n" });
		await expectRestored(dataDir, live);
		expect(readdirSync(dataDir).some((name) => name.startsWith("replaced-"))).toBe(false);
	});

	it("stops before moving any files when the backup is missing", async () => {
		const { dataDir } = await liveDatabase();
		const before = fileContents(dataDir);
		expect(restore(dataDir)).toMatchObject({
			status: 1,
			stdout: expect.stringContaining("no file"),
		});
		expectFilesUnchanged(dataDir, before);
	});

	it("stops before moving any files when a previous restore still holds the old database", async () => {
		const live = await liveDatabase();
		const { dataDir } = live;
		const target = join(dataDir, "restore.db");
		backUp(live.path, target);
		expect(restore(dataDir)).toMatchObject({ status: 0, stdout: "restored\n" });
		backUp(live.path, target);
		const before = fileContents(dataDir);
		expect(restore(dataDir)).toMatchObject({
			status: 1,
			stdout: expect.stringContaining("still here"),
		});
		expectFilesUnchanged(dataDir, before);
	});

	it("uses the older backup line on a live database and protects its private contents", async () => {
		const live = await liveDatabase();
		const target = join(dir, "before-upgrade.db");
		expect(backupOldVersion(live.path, target)).toMatchObject({
			status: 0,
			stdout: `saved ${target}\n`,
		});
		expect(statSync(target).mode & 0o777).toBe(0o600);
		const contents = readFileSync(target);
		expect(backupOldVersion(live.path, target)).toMatchObject({
			status: 1,
			stderr: expect.stringContaining(`Error: ${target} exists`),
		});
		expect(readFileSync(target)).toEqual(contents);

		const { dataDir } = live;
		copyFileSync(target, join(dataDir, "restore.db"));
		expect(restore(dataDir)).toMatchObject({ status: 0, stdout: "restored\n" });
		await expectRestored(dataDir, live);
	});

	it("starts on legacy claims but import names each invalid claim until both are repaired", async () => {
		const path = join(dir, "legacy.db");
		const legacy = await start(path, [permissionedEmploymentClaim, publicProjectClaim]);
		const disclosureId = permissionedEmploymentClaim.claim_id;
		const evidenceId = publicProjectClaim.claim_id;
		legacy.db
			.prepare(
				`UPDATE claims SET visibility = 'confidential',
				body = json_set(body, '$.visibility', 'confidential', '$.disclosure', ?)
				WHERE claim_id = ?`,
			)
			.run("Worked on the financial reporting platform team.", disclosureId);
		legacy.db
			.prepare("UPDATE claims SET body = json_set(body, '$.evidence[0].url', ?) WHERE claim_id = ?")
			.run("javascript:void(0)", evidenceId);
		const running = await start(path);
		expect((await running.rawFetch("/healthz")).status).toBe(200);

		const copy = join(dir, "check.db");
		backUp(path, copy);
		const exported = join(dir, "claims.json");
		function checkImport() {
			const result = cli(path, ["claim", "export"]);
			expect(result.code).toBe(0);
			writeFileSync(exported, result.stdout.join("\n"), { mode: 0o600 });
			return cli(copy, ["claim", "import", exported]);
		}

		const disclosure = checkImport();
		expect(disclosure.code).toBe(1);
		expect(disclosure.stderr.join("\n")).toContain(disclosureId);
		expect(disclosure.stderr.join("\n")).toContain("disclosure repeats");
		expect(disclosure.stderr.join("\n")).not.toContain(evidenceId);

		const patch = join(dir, "patch.json");
		writeFileSync(patch, JSON.stringify({ disclosure: "Backend engineering." }));
		expect(cli(path, ["claim", "update", disclosureId, patch]).code).toBe(0);

		const evidence = checkImport();
		expect(evidence.code).toBe(1);
		expect(evidence.stderr.join("\n")).toContain(evidenceId);

		writeFileSync(patch, JSON.stringify({ evidence: [] }));
		expect(cli(path, ["claim", "update", evidenceId, patch]).code).toBe(0);
		expect(checkImport()).toEqual({ code: 0, stdout: ["imported 2 claims"], stderr: [] });
	});
});
