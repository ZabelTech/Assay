// Helpers for tests of the database schema and of migration steps.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import type { Database as DB } from "better-sqlite3";
import { STEPS, migrate } from "../../src/storage/migrations/index.js";

const FIXTURES = new URL("../fixtures/schemas/", import.meta.url).pathname;

// One SQL text file per layout that an earlier version created, each with invented rows.
export const schemaFixtures: string[] = readdirSync(FIXTURES)
	.filter((f) => f.endsWith(".sql"))
	.sort();

const dirs: string[] = [];

// A path for a database file in a new temporary folder. Call removeTempDatabases in afterEach.
export function tempDatabasePath(): string {
	const dir = mkdtempSync(join(tmpdir(), "cairn-schema-"));
	dirs.push(dir);
	return join(dir, "cairn.db");
}

export function removeTempDatabases(): void {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

// A database file as an earlier version left it: the fixture's schema and rows, no migration table.
export function databaseFromFixture(file: string): string {
	const path = tempDatabasePath();
	const raw = new Database(path);
	raw.pragma("journal_mode = WAL");
	raw.exec(readFileSync(join(FIXTURES, file), "utf8"));
	raw.close();
	return path;
}

function indexOfStep(stepName: string): number {
	const index = STEPS.findIndex((s) => s.name === stepName);
	if (index < 0) throw new Error(`no migration step named ${stepName}`);
	return index;
}

// How to test one step: take databaseBefore(name), insert rows in the old shape, call
// applyThrough(db, name) and assert what the step did to them. Steps that come later in the list
// are not applied, so a step that is added afterwards cannot break the test.

// An in-memory database with every step before `stepName` applied.
export function databaseBefore(stepName: string): DB {
	const db = new Database(":memory:");
	migrate(db, STEPS.slice(0, indexOfStep(stepName)), () => {});
	return db;
}

// Applies the steps up to and including `stepName` that the database does not have yet.
export function applyThrough(db: DB, stepName: string): void {
	migrate(db, STEPS.slice(0, indexOfStep(stepName) + 1), () => {});
}

// Every schema object by name: the table it belongs to and its SQL text without whitespace.
export function schemaOf(db: DB): Map<string, string> {
	const rows = db
		.prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")
		.all() as { name: string; tbl_name: string; sql: string | null }[];
	return new Map(rows.map((r) => [r.name, `${r.tbl_name}|${(r.sql ?? "").replace(/\s+/g, "")}`]));
}

// The plan SQLite chooses for a statement, one string per line of EXPLAIN QUERY PLAN.
export function queryPlan(db: DB, sql: string, params: unknown[] = []): string[] {
	const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[];
	return rows.map((r) => r.detail);
}

export function rowCounts(db: DB): Record<string, number> {
	const tables = db
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
		.all() as { name: string }[];
	return Object.fromEntries(
		tables.map((t) => [
			t.name,
			(db.prepare(`SELECT count(*) AS n FROM "${t.name}"`).get() as { n: number }).n,
		]),
	);
}

// Every row of every table, in rowid order.
export function tableRows(db: DB): Record<string, unknown[]> {
	return Object.fromEntries(
		Object.keys(rowCounts(db)).map((t) => [
			t,
			db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all(),
		]),
	);
}
