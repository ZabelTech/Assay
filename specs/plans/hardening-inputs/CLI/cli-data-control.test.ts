// PROTOTYPE control of the planning session (2026-12-30): backup and the export format.
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BetterSqlite, { type Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../../src/cli/index.js";
import { loadConfig } from "../../../src/config.js";
import { ClaimsRepo } from "../../../src/storage/claims.repo.js";
import { openDatabase } from "../../../src/storage/db.js";

const dir = mkdtempSync(join(tmpdir(), "cli-data-"));
const NOW = Date.parse("2026-06-01T00:00:00Z");

function run(argv: string[], opts: { db?: Database; env?: Record<string, string> } = {}) {
	const result = { code: 0, stdout: [] as string[], stderr: [] as string[] };
	try {
		runCli(argv, {
			db: opts.db,
			config: loadConfig({ DB_PATH: ":memory:", ...opts.env }),
			now: () => NOW,
			io: {
				stdout: (l) => result.stdout.push(l),
				stderr: (l) => result.stderr.push(l),
				exit: (code) => {
					result.code = code;
					throw new Error("__exit__");
				},
			},
		});
	} catch (err) {
		if ((err as Error).message !== "__exit__") throw err;
	}
	return result;
}

const file = (content: unknown) => {
	const path = join(dir, `${Math.random()}.json`);
	writeFileSync(path, JSON.stringify(content));
	return path;
};

describe("cairn backup", () => {
	// WHY: the server keeps the database open in WAL mode. Its newest rows are in the side file, so a
	// copy of the main file alone restores an empty or a stale database without any error.
	let live: string;
	let server: Database;
	beforeEach(() => {
		live = join(dir, `live-${Math.random()}.db`);
		server = openDatabase(live);
		run(["claim", "add", file({ type: "skill", value: { name: "Go" }, visibility: "private" })], {
			db: server,
			env: { SUBJECT: "alice@example.com" },
		});
	});
	afterEach(() => server.close());

	it("writes a file that opens on its own with every claim, while the server holds the database", () => {
		const out = join(dir, `backup-${Math.random()}.db`);
		const r = run(["backup", out], { env: { DB_PATH: live } });
		expect(r.code).toBe(0);
		expect(r.stdout[0]).toContain(out);
		expect(existsSync(`${out}-wal`)).toBe(false);
		const restored = openDatabase(out);
		expect(new ClaimsRepo(restored).list()).toEqual(new ClaimsRepo(server).list());
		expect(new ClaimsRepo(restored).list()).toHaveLength(1);
		restored.close();
	});

	it("can be read by the owner only: the copy holds private claims and token hashes", () => {
		const out = join(dir, `backup-${Math.random()}.db`);
		run(["backup", out], { env: { DB_PATH: live } });
		expect(statSync(out).mode & 0o777).toBe(0o600);
	});

	it("copies the database as it is: no schema step runs on the source", () => {
		// WHY: "take a backup, then upgrade" only protects when the backup command of the new
		// version does not itself upgrade the file first. A file that is no cairn database at
		// all shows it: anything that prepares the schema would add tables to it.
		const plain = join(dir, `plain-${Math.random()}.db`);
		const raw = new BetterSqlite(plain);
		raw.exec("CREATE TABLE t (x); INSERT INTO t VALUES (1)");
		raw.close();
		const out = join(dir, `backup-${Math.random()}.db`);
		expect(run(["backup", out], { env: { DB_PATH: plain } }).code).toBe(0);
		for (const path of [plain, out]) {
			const db = new BetterSqlite(path, { readonly: true });
			expect(db.prepare("SELECT name FROM sqlite_master").all()).toEqual([{ name: "t" }]);
			db.close();
		}
	});

	it("never overwrites a file", () => {
		const out = join(dir, `backup-${Math.random()}.db`);
		expect(run(["backup", out], { env: { DB_PATH: live } }).code).toBe(0);
		const first = readFileSync(out);
		const r = run(["backup", out], { env: { DB_PATH: live } });
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toMatch(/exists already/);
		expect(readFileSync(out).equals(first)).toBe(true);
	});

	it("fails when there is no database to back up, and creates neither file", () => {
		const missing = join(dir, "no-such.db");
		const out = join(dir, "never.db");
		const r = run(["backup", out], { env: { DB_PATH: missing } });
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toContain(`no database at ${missing}`);
		expect(existsSync(missing)).toBe(false);
		expect(existsSync(out)).toBe(false);
	});
});

describe("cairn claim export and import", () => {
	// WHY: export then import is how a profile moves from the candidate's machine to the server, and the
	// only copy of the claims outside the database. The file is a JSON list of claims.
	const env = { SUBJECT: "alice@example.com" };
	const fixtures = [
		{ type: "skill", value: { name: "Go" }, visibility: "public" },
		{ type: "skill", value: { name: "Rust" }, visibility: "permissioned" },
		{ type: "skill", value: { name: "Cobol" }, visibility: "private" },
		{
			type: "narrative",
			value: { text: "Built the risk reporting platform for Globex from scratch" },
			visibility: "confidential",
			disclosure: "Has set up a critical internal system from the ground up",
		},
	];
	function filled(): Database {
		const db = openDatabase(":memory:");
		for (const f of fixtures) run(["claim", "add", file(f)], { db, env });
		return db;
	}

	it("moves every claim to another server unchanged: all four visibilities, with the disclosure", () => {
		const a = filled();
		const exported = run(["claim", "export"], { db: a, env }).stdout.join("\n");
		expect(Array.isArray(JSON.parse(exported))).toBe(true);
		const b = openDatabase(":memory:");
		const r = run(["claim", "import", file(JSON.parse(exported))], { db: b, env });
		expect(r.stdout[0]).toBe("imported 4 claims");
		expect(new ClaimsRepo(b).list()).toEqual(new ClaimsRepo(a).list());
		expect(
			new ClaimsRepo(b)
				.list()
				.map((c) => c.visibility)
				.sort(),
		).toEqual(["confidential", "permissioned", "private", "public"]);
		// A second import of the same file changes nothing.
		run(["claim", "import", file(JSON.parse(exported))], { db: b, env });
		expect(new ClaimsRepo(b).list()).toEqual(new ClaimsRepo(a).list());
	});

	it("exports an empty profile as an empty list", () => {
		const r = run(["claim", "export"], { db: openDatabase(":memory:"), env });
		expect(JSON.parse(r.stdout.join("\n"))).toEqual([]);
	});

	it("refuses another person's claims and writes nothing", () => {
		const exported = JSON.parse(run(["claim", "export"], { db: filled(), env }).stdout.join("\n"));
		const b = openDatabase(":memory:");
		const r = run(["claim", "import", file(exported)], {
			db: b,
			env: { SUBJECT: "bob@example.org" },
		});
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toMatch(
			/belongs to alice@example.com; this server's subject is bob@example.org/,
		);
		expect(new ClaimsRepo(b).list()).toEqual([]);
	});

	it("says what it reads when the file is not a list", () => {
		const b = openDatabase(":memory:");
		const r = run(["claim", "import", file({ claims: [] })], { db: b, env });
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toMatch(/reads the JSON list that claim export writes/);
	});

	it("imports all or nothing", () => {
		const exported = JSON.parse(run(["claim", "export"], { db: filled(), env }).stdout.join("\n"));
		exported.push({ ...exported[0], claim_id: "x", visibility: "secret" });
		const b = openDatabase(":memory:");
		expect(run(["claim", "import", file(exported)], { db: b, env }).code).toBe(1);
		expect(new ClaimsRepo(b).list()).toEqual([]);
	});

	it("lists what the server holds beyond the file", () => {
		const a = filled();
		const exported = JSON.parse(run(["claim", "export"], { db: a, env }).stdout.join("\n"));
		const r = run(["claim", "import", file(exported.slice(1))], { db: a, env });
		expect(r.stdout[0]).toBe("imported 3 claims");
		expect(r.stdout[1]).toMatch(
			new RegExp(`^not in this file, still here: ${exported[0].claim_id} `),
		);
	});
});
