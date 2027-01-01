import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import BetterSqlite, { type Database } from "better-sqlite3";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { loadConfig } from "../../../src/config.js";
import { ClaimsRepo } from "../../../src/storage/claims.repo.js";
import { openDatabase } from "../../../src/storage/db.js";
import { callCli, cliFiles } from "../../helpers/cli.js";
import { tableRows } from "../../helpers/schema.js";

const { cleanup, dir, file } = cliFiles();
afterAll(cleanup);
let live: string;
let target: string;
let db: Database;
let count = 0;

beforeEach(() => {
	const n = ++count;
	live = join(dir, `live-${n}.db`);
	target = join(dir, `backup-${n}.db`);
	db = openDatabase(live);
	const skill = file({ type: "skill", value: { name: "Go" }, visibility: "private" });
	expect(callCli(["claim", "add", skill], { db }).code).toBe(0);
});
afterEach(() => db.close());

function backup(source = live) {
	return callCli(["backup", target], { config: loadConfig({ DB_PATH: source }) });
}

it("includes the newest WAL data in a standalone backup and leaves the live database unchanged", () => {
	const before = tableRows(db);
	const r = backup();
	expect(r.code).toBe(0);
	expect(r.stderr).toEqual([]);
	expect(r.stdout[0]).toContain(target);
	expect(existsSync(`${target}-wal`)).toBe(false);
	const restored = new BetterSqlite(target, { readonly: true, fileMustExist: true });
	try {
		expect(tableRows(restored)).toEqual(before);
		expect(new ClaimsRepo(restored).list()).toHaveLength(1);
		expect(tableRows(db)).toEqual(before);
	} finally {
		restored.close();
	}
});

it("creates the backup with mode 600 because it includes private claims and token hashes", () => {
	expect(backup().code).toBe(0);
	expect(statSync(target).mode & 0o777).toBe(0o600);
});

it("runs no schema step on a source that has no Cairn schema", () => {
	const plain = join(dir, "plain.db");
	const raw = new BetterSqlite(plain);
	raw.exec("CREATE TABLE t (x); INSERT INTO t VALUES (1)");
	raw.close();
	const before = readFileSync(plain);
	expect(backup(plain).code).toBe(0);
	expect(readFileSync(plain)).toEqual(before);
	const restored = new BetterSqlite(target, { readonly: true, fileMustExist: true });
	try {
		expect(tableRows(restored)).toEqual({ t: [{ x: 1 }] });
	} finally {
		restored.close();
	}
});

it("refuses to replace an existing backup", () => {
	expect(backup().code).toBe(0);
	const first = readFileSync(target);
	const r = backup();
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr[0]).toMatch(/exists already/);
	expect(readFileSync(target)).toEqual(first);
});

it("fails when the source is missing and creates neither file", () => {
	const missing = join(dir, "no-such.db");
	const r = backup(missing);
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr).toEqual([`no database at ${missing}; check DB_PATH`]);
	expect(existsSync(missing)).toBe(false);
	expect(existsSync(target)).toBe(false);
});

it("removes the reserved target when SQLite cannot copy the source", () => {
	const broken = join(dir, "broken.db");
	writeFileSync(broken, "This file is not a database.".repeat(20));
	const r = backup(broken);
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr[0]).toMatch(/not a database/);
	expect(existsSync(target)).toBe(false);
});
