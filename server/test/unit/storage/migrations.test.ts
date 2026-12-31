// Why this file exists: a database that an earlier version created must open with every later
// version, keep every row, and end with the same schema as a new database. Before migrations
// existed, a database of the first release could not be opened at all.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import type { Database as DB } from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/storage/db.js";
import { adminSteps } from "../../../src/storage/migrations/admin.js";
import { STEPS, type Step, backupPathFor, migrate } from "../../../src/storage/migrations/index.js";
import { matchSteps } from "../../../src/storage/migrations/match.js";
import {
	applyThrough,
	databaseBefore,
	schemaFixtures as fixtureFiles,
	databaseFromFixture as fromFixture,
	queryPlan,
	removeTempDatabases,
	rowCounts,
	schemaOf,
	tableRows,
	tempDatabasePath as tempDb,
} from "../../helpers/schema.js";

// Tables of removed features. An old database keeps them with their rows; a new database never gets them.
const RETIRED_TABLES = [
	"handles",
	"claim_drafts",
	"pending_wiki_proposals",
	"corpus_metadata",
	"conflicts",
	"wiki_page_uses",
];

// The two steps that exist since migrations were introduced. Every database gets them first.
const FROZEN = ["baseline", "query-indexes"];
const frozenSteps = () => STEPS.slice(0, FROZEN.length);

afterEach(removeTempDatabases);
const quiet = () => {};

// A database with the two frozen steps and no other: a layout that never changes. The tests of
// the runner use it, so that a step which is added later cannot break them.
function frozenDatabase(fixture: string): DB {
	const db = new Database(fromFixture(fixture));
	migrate(db, frozenSteps(), quiet);
	return db;
}

describe("databases of every earlier layout", () => {
	it("has a fixture for each layout that an earlier version created", () => {
		// Five commits changed the schema before migrations existed. The sixth file is the layout
		// of the commit that migrations started from.
		expect(fixtureFiles).toEqual(
			expect.arrayContaining([
				"897f972.sql",
				"96bbeb9.sql",
				"e6852c0.sql",
				"ecfd2a8.sql",
				"ca57840.sql",
			]),
		);
		expect(fixtureFiles.length).toBeGreaterThanOrEqual(6);
	});

	it.each(fixtureFiles)(
		"%s opens, keeps every row and ends with the schema of a new database",
		(file) => {
			const path = fromFixture(file);
			const old = new Database(path, { readonly: true });
			const rowsBefore = tableRows(old);
			old.close();

			// 1. The two frozen steps change no row: every old column of every old row is as it was,
			//    and a table that the old database did not have starts empty.
			const raw = new Database(path);
			migrate(raw, frozenSteps(), quiet);
			const rowsFrozen = tableRows(raw);
			raw.close();
			for (const [table, rows] of Object.entries(rowsBefore)) {
				expect(rows.length, `${table} has an invented row in the fixture`).toBeGreaterThan(0);
				expect(rowsFrozen[table], table).toMatchObject(rows);
			}
			for (const [table, rows] of Object.entries(rowsFrozen)) {
				if (!(table in rowsBefore) && table !== "schema_migrations")
					expect(rows, table).toEqual([]);
			}

			// 2. With every step, those after the frozen two included: the same schema and the same
			//    recorded steps as a new database. Each later step proves in its own test what it
			//    does to rows.
			const db = openDatabase(path, quiet);
			const fresh = openDatabase(":memory:");
			const got = schemaOf(db);
			const want = schemaOf(fresh);
			for (const [name, sql] of want) expect(got.get(name), name).toBe(sql);
			const names = (d: DB) =>
				(
					d.prepare("SELECT name FROM schema_migrations ORDER BY name").all() as { name: string }[]
				).map((r) => r.name);
			expect(names(db)).toEqual(names(fresh));
			expect(names(db)).toEqual(STEPS.map((s) => s.name).sort());
			expect(db.pragma("foreign_keys", { simple: true })).toBe(1);

			// 3. What the old database has in addition belongs to a retired table and to nothing
			//    else, and no step, now or later, takes a row from a retired table.
			const extra = [...got.entries()]
				.filter(([name]) => !want.has(name))
				.map(([, v]) => v.split("|")[0]);
			for (const table of extra) expect(RETIRED_TABLES).toContain(table);
			const rowsAfter = tableRows(db);
			for (const table of RETIRED_TABLES) {
				if (table in rowsBefore) expect(rowsAfter[table], table).toEqual(rowsBefore[table]);
			}
			db.close();
			fresh.close();
		},
	);

	it("a new database holds no retired table", () => {
		const fresh = openDatabase(":memory:");
		const tables = Object.keys(rowCounts(fresh));
		for (const t of RETIRED_TABLES) expect(tables).not.toContain(t);
		fresh.close();
	});
});

describe("the two frozen steps", () => {
	it("are never edited: a schema change is a new step", () => {
		// The fixtures cannot show an edit of a frozen step, because each of them runs the edited
		// step. A database that has already recorded the step would never get the change.
		const db = new Database(":memory:");
		migrate(db, frozenSteps(), quiet);
		const layout = [...schemaOf(db)].sort(([a], [b]) => (a < b ? -1 : 1));
		expect(Object.keys(rowCounts(db)).sort()).toEqual([
			"admin_audit",
			"admin_tokens",
			"audit_log",
			"claims",
			"current_subject",
			"endorsement_challenges",
			"ip_bans",
			"ip_events",
			"match_sources",
			"matches",
			"schema_migrations",
			"subject_challenges",
			"subjects",
			"tokens",
		]);
		// Never change this value. If it no longer fits, a frozen step was edited: undo the edit and
		// add a step to admin.ts or match.ts.
		expect(createHash("sha256").update(JSON.stringify(layout)).digest("hex")).toBe(
			"cd927c3b7be1735ec13ea4fec70b28bc3485e8cfa8c3ce31b5490a91a4c717d1",
		);
		db.close();
	});
});

describe("a database that is opened a second time", () => {
	it("enforces foreign keys although no step is pending", () => {
		// The runner switches enforcement on after the last step. Only an open with nothing pending
		// shows what openDatabase does by itself, and that is every start but the first.
		const path = tempDb();
		openDatabase(path, quiet).close();
		const db = openDatabase(path, quiet);
		expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
		expect(() =>
			db
				.prepare(
					"INSERT INTO match_sources (match_id, public_id, kind) VALUES ('no-such-match', 'pub_x', 'text')",
				)
				.run(),
		).toThrow(/FOREIGN KEY/);
		db.close();
	});
});

describe("a deleted row", () => {
	it("leaves no text in the database file", () => {
		// WHY: a stranger who asks for deletion must not stay readable in the file or in a copy of
		// it. By default SQLite only marks the space as free.
		const path = tempDb();
		const marker = "marker-text-of-a-deleted-row";
		let db = openDatabase(path, quiet);
		db.prepare(
			"INSERT INTO matches (match_id, created_at, status, job_text) VALUES ('m1', '2026-05-12T10:00:00.000Z', 'done', ?)",
		).run(marker);
		db.close();
		expect(readFileSync(path).includes(marker), "the row was in the file").toBe(true);

		db = openDatabase(path, quiet);
		db.prepare("DELETE FROM matches").run();
		db.close();
		expect(readFileSync(path).includes(marker)).toBe(false);
	});
});

describe("backup before the first pending step", () => {
	it("is named after the database and the step, and ends in .db", () => {
		// The ignore rules cover *.db, and the copy holds private claims. The step name keeps the
		// copy of one upgrade from standing in for the copy of the next.
		expect(backupPathFor("/data/cairn.db", "baseline")).toBe("/data/cairn.db.before-baseline.db");
	});

	it("writes a private copy of the old database next to it, once", () => {
		const path = fromFixture("897f972.sql");
		const lines: string[] = [];
		openDatabase(path, (line) => lines.push(line)).close();
		const backup = backupPathFor(path, "baseline");
		// The start says where the copy is and which steps ran.
		expect(lines.some((l) => l.includes(backup))).toBe(true);
		for (const step of STEPS) expect(lines.some((l) => l.includes(step.name))).toBe(true);
		expect(statSync(backup).mode & 0o777).toBe(0o600);
		const copy = new Database(backup, { readonly: true });
		// The copy is the old layout with its rows: no migration table, no new column.
		expect(
			copy
				.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'schema_migrations'")
				.get(),
		).toEqual({ n: 0 });
		expect(
			(copy.pragma("table_info(endorsement_challenges)") as { name: string }[]).map((c) => c.name),
		).not.toContain("solicitation_id");
		expect(copy.prepare("SELECT claim_id FROM claims").all()).toEqual([
			{ claim_id: "clm_fixture_1" },
		]);
		copy.close();

		// A second start has nothing pending and writes nothing.
		const files = readdirSync(join(path, "..")).sort();
		const again: string[] = [];
		openDatabase(path, (line) => again.push(line)).close();
		expect(readdirSync(join(path, "..")).sort()).toEqual(files);
		expect(again).toEqual([]);
	});

	it("keeps a backup that is already there", () => {
		const path = fromFixture("897f972.sql");
		const backup = backupPathFor(path, "baseline");
		writeFileSync(backup, "the copy of an earlier try");
		const lines: string[] = [];
		openDatabase(path, (line) => lines.push(line)).close();
		expect(readFileSync(backup, "utf8")).toBe("the copy of an earlier try");
		// After a return to the old version the kept copy is older than the data: the line says so.
		const written = statSync(backup).mtime.toISOString();
		expect(lines).toContain(
			`migration: kept the existing backup ${backup}, written ${written}; it does not hold what was stored since`,
		);
	});

	it("writes no backup and no line for a new database", () => {
		const path = tempDb();
		const lines: string[] = [];
		openDatabase(path, (line) => lines.push(line)).close();
		expect(lines).toEqual([]);
		expect(readdirSync(join(path, "..")).filter((f) => f.includes(".before-"))).toEqual([]);
	});

	it("applies nothing when the backup cannot be written", () => {
		const path = fromFixture("897f972.sql");
		const raw = new Database(path);
		const tablesBefore = Object.keys(rowCounts(raw)).sort();
		// A folder where the backup file should go makes the write fail.
		mkdirSync(`${backupPathFor(path, "baseline")}.${process.pid}.tmp.db`);
		expect(() => migrate(raw, STEPS, quiet)).toThrow(/backup/i);
		expect(Object.keys(rowCounts(raw)).sort()).toEqual(tablesBefore);
		raw.close();
	});
});

describe("refusals", () => {
	it("refuses a database that holds a step this version does not know, names it and changes nothing", () => {
		const path = tempDb();
		const db = openDatabase(path);
		db.prepare("INSERT INTO schema_migrations (name) VALUES ('match-from-the-future')").run();
		db.close();
		const filesBefore = readdirSync(join(path, "..")).filter((f) => f.includes(".before-"));
		expect(() => openDatabase(path)).toThrow(/match-from-the-future/);
		expect(readdirSync(join(path, "..")).filter((f) => f.includes(".before-"))).toEqual(
			filesBefore,
		);
	});

	it("a step that throws leaves tables, rows and recorded steps as they were", () => {
		const db = frozenDatabase("ca57840.sql");
		const tables = Object.keys(rowCounts(db)).sort();
		const counts = rowCounts(db);
		const broken: Step[] = [
			...frozenSteps(),
			{
				name: "test-half-done",
				up(d) {
					d.exec("CREATE TABLE half_done (x TEXT)");
					d.exec("DELETE FROM claims");
					throw new Error("boom");
				},
			},
		];
		expect(() => migrate(db, broken, quiet)).toThrow("boom");
		expect(Object.keys(rowCounts(db)).sort()).toEqual(tables);
		expect(rowCounts(db)).toEqual(counts);
		expect(
			db.prepare("SELECT count(*) AS n FROM schema_migrations WHERE name = 'test-half-done'").get(),
		).toEqual({ n: 0 });
		expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
		db.close();
	});

	it("does not run a step twice when another process applied it in the meantime", () => {
		// The server and a CLI command may open the same old database at the same moment. Each one
		// reads the applied names first and waits for the write lock afterwards.
		const db = new Database(":memory:");
		let ran = 0;
		const first: Step = {
			name: "test-first",
			// Stands for the other process: it records the second step while this run is under way.
			up: (d) =>
				void d.prepare("INSERT INTO schema_migrations (name) VALUES ('test-second')").run(),
		};
		const second: Step = { name: "test-second", up: () => void ran++ };
		migrate(db, [first, second], quiet);
		expect(ran).toBe(0);
		db.close();
	});

	it("holds the write lock from the start of a step", () => {
		// Without it the server and a CLI command could both decide that a step is still to do.
		const path = tempDb();
		const db = new Database(path);
		// As in openDatabase. Without WAL a reader alone would keep the other connection out.
		db.pragma("journal_mode = WAL");
		migrate(db, frozenSteps(), quiet);
		const other = new Database(path, { timeout: 0 });
		let refusal = "";
		const step: Step = {
			name: "test-lock",
			up() {
				try {
					other.exec("CREATE TABLE from_another_process (x TEXT)");
				} catch (err) {
					refusal = (err as Error).message;
				}
			},
		};
		migrate(db, [...frozenSteps(), step], quiet);
		expect(refusal).toBe("database is locked");
		other.close();
		db.close();
	});

	it("refuses two steps with one name, and a name that is not a safe file name part", () => {
		const db = new Database(":memory:");
		const noop = () => {};
		expect(() =>
			migrate(
				db,
				[
					{ name: "a", up: noop },
					{ name: "a", up: noop },
				],
				quiet,
			),
		).toThrow(/share a name/);
		expect(() => migrate(db, [{ name: "../x", up: noop }], quiet)).toThrow(/name/);
		db.close();
	});
});

describe("a line that a step writes", () => {
	const talking: Step = { name: "test-line", up: (_db, log) => log("2 files dropped") };

	it("reaches the log of the caller for an old database", () => {
		const db = frozenDatabase("ca57840.sql");
		const lines: string[] = [];
		migrate(db, [...frozenSteps(), talking], (line) => lines.push(line));
		expect(lines).toContain("2 files dropped");
		db.close();
	});

	it("is not written for a new database", () => {
		const db = new Database(":memory:");
		const lines: string[] = [];
		migrate(db, [...frozenSteps(), talking], (line) => lines.push(line));
		expect(lines).toEqual([]);
		db.close();
	});
});

describe("foreign keys", () => {
	it("a step can rebuild a table that another table points to, and enforcement is on afterwards", () => {
		const db = frozenDatabase("ca57840.sql");
		const rebuild: Step = {
			name: "test-rebuild-matches",
			up(d) {
				d.exec(`CREATE TABLE matches_new (match_id TEXT PRIMARY KEY, created_at TEXT NOT NULL, status TEXT NOT NULL, error TEXT, job_text TEXT NOT NULL, result_json TEXT, messages_json TEXT NOT NULL DEFAULT '[]', note TEXT);
					INSERT INTO matches_new (match_id, created_at, status, error, job_text, result_json, messages_json) SELECT match_id, created_at, status, error, job_text, result_json, messages_json FROM matches;
					DROP TABLE matches;
					ALTER TABLE matches_new RENAME TO matches;`);
			},
		};
		migrate(db, [...frozenSteps(), rebuild], quiet);
		expect(db.prepare("SELECT count(*) AS n FROM match_sources").get()).toEqual({ n: 1 });
		expect(db.pragma("foreign_key_check")).toEqual([]);
		expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
		expect(() =>
			db
				.prepare(
					"INSERT INTO match_sources (match_id, public_id, kind) VALUES ('no-such-match', 'pub_x', 'text')",
				)
				.run(),
		).toThrow(/FOREIGN KEY/);
		db.close();
	});

	it("refuses a step that leaves a row pointing to a missing row", () => {
		const db = frozenDatabase("ca57840.sql");
		const orphan: Step = { name: "test-orphan", up: (d) => void d.exec("DELETE FROM matches") };
		expect(() => migrate(db, [...frozenSteps(), orphan], quiet)).toThrow(/missing row/);
		expect(db.prepare("SELECT count(*) AS n FROM matches").get()).toEqual({ n: 1 });
		db.close();
	});
});

describe("an old database with a fault of its own", () => {
	it("still opens when a row already pointed to a missing row before any step ran", () => {
		// Someone deleted a match by hand, long ago. That must not lock the owner out of the upgrade.
		const db = new Database(fromFixture("ca57840.sql"));
		db.pragma("foreign_keys = OFF");
		db.prepare(
			"INSERT INTO match_sources (match_id, public_id, kind) VALUES ('deleted-by-hand', 'pub_old', 'text')",
		).run();
		migrate(db, frozenSteps(), quiet);
		expect(db.prepare("SELECT count(*) AS n FROM match_sources").get()).toEqual({ n: 2 });
		expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
		db.close();
	});
});

describe("steps of two areas", () => {
	it("carry the name of their file, so the two files cannot pick the same name", () => {
		for (const s of adminSteps) expect(s.name).toMatch(/^admin-[a-z0-9]+(-[a-z0-9]+)*$/);
		for (const s of matchSteps) expect(s.name).toMatch(/^match-[a-z0-9]+(-[a-z0-9]+)*$/);
		// The two frozen steps come first and stay first: a database that has them is never asked
		// to apply an older step after a newer one.
		expect(STEPS.map((s) => s.name)).toEqual([
			...FROZEN,
			...adminSteps.map((s) => s.name),
			...matchSteps.map((s) => s.name),
		]);
	});

	it("as released give the same schema whichever file is applied first", () => {
		const adminFirst = new Database(":memory:");
		const matchFirst = new Database(":memory:");
		const frozen = frozenSteps();
		migrate(adminFirst, [...frozen, ...adminSteps, ...matchSteps], quiet);
		migrate(matchFirst, [...frozen, ...matchSteps], quiet);
		migrate(matchFirst, [...frozen, ...adminSteps, ...matchSteps], quiet);
		expect(schemaOf(matchFirst)).toEqual(schemaOf(adminFirst));
		adminFirst.close();
		matchFirst.close();
	});

	it("the helpers for the test of one step stop in front of it and right behind it", () => {
		expect(() => databaseBefore("no-such-step")).toThrow(/no migration step/);
		const db = databaseBefore("baseline");
		expect(rowCounts(db)).toEqual({});
		applyThrough(db, "baseline");
		expect(db.prepare("SELECT name FROM schema_migrations").all()).toEqual([{ name: "baseline" }]);
		db.close();
	});

	it("give the same schema in either order", () => {
		const a: Step = {
			name: "test-admin-col",
			up: (d) => void d.exec("ALTER TABLE admin_tokens ADD COLUMN note TEXT"),
		};
		const m: Step = {
			name: "test-match-col",
			up: (d) => void d.exec("ALTER TABLE ip_bans ADD COLUMN note TEXT"),
		};
		const one = new Database(":memory:");
		const two = new Database(":memory:");
		migrate(one, [...frozenSteps(), a, m], quiet);
		migrate(two, [...frozenSteps(), m], quiet);
		migrate(two, [...frozenSteps(), a, m], quiet);
		expect(schemaOf(two)).toEqual(schemaOf(one));
		one.close();
		two.close();
	});
});

describe("step query-indexes", () => {
	// The three reads as the repositories ran them when the step was written. A change of
	// one of these statements proves the plan of the new statement in its own test, with queryPlan.
	const DELETE_OLD_EVENTS = "DELETE FROM ip_events WHERE at <= ?";
	const AUDIT_BY_TOKEN = "SELECT request_id FROM audit_log WHERE token_id = ? ORDER BY rowid ASC";
	const claims = (where: string) =>
		`SELECT body FROM claims WHERE ${where} ORDER BY created_at, claim_id LIMIT 51`;
	const T = "2026-05-12T10:00:00.000Z";
	const CLAIM_READS: [string, unknown[]][] = [
		[claims("visibility IN (?)"), ["public"]],
		[claims("visibility IN (?,?)"), ["public", "permissioned"]],
		[
			claims("(created_at > ? OR (created_at = ? AND claim_id > ?)) AND visibility IN (?,?)"),
			[T, T, "clm_fixture_1", "public", "permissioned"],
		],
		[claims("type = ?"), ["identity"]],
		[claims("type = ? AND visibility IN (?,?)"), ["skill", "public", "permissioned"]],
	];
	const plan = (db: DB, sql: string, params: unknown[]) => queryPlan(db, sql, params).join("; ");

	it("before the step each read scans its table or sorts in a temporary B-tree", () => {
		const db = databaseBefore("query-indexes");
		expect(plan(db, DELETE_OLD_EVENTS, [0])).not.toMatch(/INDEX/);
		expect(plan(db, AUDIT_BY_TOKEN, ["tok_fixture_1"])).not.toMatch(/INDEX/);
		for (const [sql, params] of CLAIM_READS) expect(plan(db, sql, params), sql).toMatch(/B-TREE/);
		db.close();
	});

	it("after the step each read uses an index, and the list of claims is read in keyset order without a sort", () => {
		const db = databaseBefore("query-indexes");
		applyThrough(db, "query-indexes");
		expect(plan(db, DELETE_OLD_EVENTS, [0])).toMatch(/INDEX idx_ip_events_at/);
		expect(plan(db, AUDIT_BY_TOKEN, ["tok_fixture_1"])).toMatch(/INDEX idx_audit_log_token/);
		for (const [sql, params] of CLAIM_READS) {
			expect(plan(db, sql, params), sql).toMatch(/INDEX idx_claims_(created|type_created)/);
			expect(plan(db, sql, params), sql).not.toMatch(/B-TREE/);
		}
		db.close();
	});
});
