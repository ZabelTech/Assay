// Schema migrations. A step has a name and runs once per database, in its own transaction.
// The names of applied steps are kept in the table schema_migrations.
//
// Rules for everyone who adds a step:
//  - Append it to admin.ts or match.ts. Never edit a step that has been released, and never edit
//    baseline.ts, query_indexes.ts, this file or ../db.ts.
//  - Names in admin.ts start with "admin-", names in match.ts with "match-".
//  - A step of admin.ts must not depend on a step of match.ts or the other way round: a database
//    that was upgraded over several releases gets them in another order than a new database.
//  - A step never drops, renames or empties a table of a removed feature, and never creates a
//    table with the name of one. Old databases keep those tables and their rows.
//  - A step runs with foreign keys not enforced, so it may rebuild a table that others point to.
//    It must not leave a row that points to a missing row: the runner checks and rolls back.
//  - Dropping a table drops its indexes: a step that rebuilds a table creates them again.
//  - A step that must refuse a database throws one plain sentence. It is rolled back and the open
//    fails with that sentence.
//  - A step that has something to tell the operator writes it to its second parameter, log. A new
//    database has nothing to tell: there the line goes nowhere.
import { closeSync, existsSync, fsyncSync, openSync, renameSync, rmSync, statSync } from "node:fs";
import type { Database as DB } from "better-sqlite3";
import { adminSteps } from "./admin.js";
import { baseline } from "./baseline.js";
import { matchSteps } from "./match.js";
import { queryIndexes } from "./query_indexes.js";

type Log = (line: string) => void;

export interface Step {
	name: string;
	// A step that writes no line leaves the second parameter out.
	up(db: DB, log: Log): void;
}

// The order in which a new database gets the steps.
export const STEPS: readonly Step[] = [baseline, queryIndexes, ...adminSteps, ...matchSteps];

// A step name becomes part of a file name (the backup) and must stay readable in a log line.
const STEP_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// Ends in .db so that the ignore rules for database files cover it.
export function backupPathFor(dbPath: string, firstPendingStep: string): string {
	return `${dbPath}.before-${firstPendingStep}.db`;
}

function appliedNames(db: DB): string[] {
	const has = db
		.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
		.get();
	if (!has) return [];
	return (db.prepare("SELECT name FROM schema_migrations").all() as { name: string }[]).map(
		(r) => r.name,
	);
}

// Returns what went wrong, or undefined when the copy is complete under its final name.
function tryBackup(db: DB, target: string): string | undefined {
	const tmp = `${target}.${process.pid}.tmp.db`;
	try {
		rmSync(tmp, { force: true });
		// An empty file with mode 0600 first: the copy holds private claims and token hashes.
		closeSync(openSync(tmp, "wx", 0o600));
		db.prepare("VACUUM INTO ?").run(tmp);
		const fd = openSync(tmp, "r+");
		fsyncSync(fd);
		closeSync(fd);
		// Another process may have finished the same copy in the meantime. The first one stays.
		if (existsSync(target)) rmSync(tmp);
		else renameSync(tmp, target);
		return undefined;
	} catch (err) {
		try {
			rmSync(tmp, { force: true });
		} catch {
			// Nothing more to do: the message below names the target.
		}
		return (err as Error).message;
	}
}

export function migrate(db: DB, steps: readonly Step[] = STEPS, log: Log = console.error): void {
	const names = steps.map((s) => s.name);
	for (const n of names) {
		if (!STEP_NAME.test(n)) throw new Error(`migration step name "${n}" is not allowed`);
	}
	if (new Set(names).size !== names.length) throw new Error("two migration steps share a name");

	const applied = appliedNames(db);
	const unknown = applied.filter((n) => !names.includes(n));
	if (unknown.length > 0) {
		throw new Error(
			`This database holds migration steps that this version does not know: ${unknown.join(", ")}. A newer version wrote it. Nothing was changed.`,
		);
	}
	const pending = steps.filter((s) => !applied.includes(s.name));
	const first = pending[0];
	if (!first) return;

	const tables = db
		.prepare(
			"SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
		)
		.get() as { n: number };
	const existing = tables.n > 0;
	if (existing && !db.memory) {
		const target = backupPathFor(db.name, first.name);
		// A copy that is already there is kept. It is from an earlier try, or from a process that
		// started at the same moment. A copy made now could hold steps that the other one applied.
		if (existsSync(target)) {
			const written = statSync(target).mtime.toISOString();
			log(
				`migration: kept the existing backup ${target}, written ${written}; it does not hold what was stored since`,
			);
		} else {
			const failure = tryBackup(db, target);
			const message = `Could not write the backup ${target}: ${failure}. Nothing was changed.`;
			if (failure) throw new Error(message);
			log(`migration: backup written to ${target}`);
		}
	}

	const stepLog: Log = existing ? log : () => {};
	const applyStep = (step: Step): boolean => {
		// applied_at is for the operator. No code decides on it, so the runner takes no clock.
		db.exec(
			"CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))",
		);
		// Another process may have applied the step while this one waited for the write lock.
		if (db.prepare("SELECT 1 FROM schema_migrations WHERE name = ?").get(step.name)) return false;
		// Rows that pointed to a missing row before the step are not its fault. Refusing on them
		// would lock an old database out of every upgrade. Only new ones count.
		const danglingBefore = (db.pragma("foreign_key_check") as unknown[]).length;
		step.up(db, stepLog);
		const dangling = db.pragma("foreign_key_check") as unknown[];
		if (dangling.length > danglingBefore) {
			throw new Error(
				`migration step ${step.name} left rows that point to a missing row: ${JSON.stringify(dangling.slice(0, 5))}`,
			);
		}
		db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(step.name);
		return true;
	};
	const applyInTransaction = db.transaction(applyStep);
	// A step may rebuild a table that other tables point to. That needs enforcement off, and the
	// pragma has no effect inside a transaction. better-sqlite3 turns enforcement on by default.
	db.pragma("foreign_keys = OFF");
	try {
		for (const step of pending) {
			const ran = applyInTransaction.immediate(step);
			if (ran && existing) log(`migration: applied ${step.name}`);
		}
	} finally {
		db.pragma("foreign_keys = ON");
	}
}
