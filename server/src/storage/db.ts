// Opens the SQLite database and brings its schema up to date.
// The schema lives in ./migrations: a change to a table is a new step there, never an edit here.
import Database from "better-sqlite3";
import type { Database as DB } from "better-sqlite3";
import { STEPS, migrate } from "./migrations/index.js";

// `log` gets one line for the backup and one for each step applied to a database that already
// existed. The default is standard error, so that a CLI command that prints JSON stays parseable.
export function openDatabase(path: string, log: (line: string) => void = console.error): DB {
	const db = new Database(path);
	db.pragma("journal_mode = WAL");
	db.pragma("foreign_keys = ON");
	// Overwrites the bytes of a deleted row. Off by default and a setting of each connection; set
	// before the steps, because a step may delete personal data.
	db.pragma("secure_delete = ON");
	try {
		migrate(db, STEPS, log);
	} catch (err) {
		db.close();
		throw err;
	}
	return db;
}
