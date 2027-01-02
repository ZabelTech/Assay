// What openDatabase promises for a database on disk. An in-memory database cannot show the
// journal mode, so this test uses a file in a temporary directory.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/storage/db.js";

const dir = mkdtempSync(join(tmpdir(), "cairn-db-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("openDatabase on a file", () => {
	it("uses the write-ahead log", () => {
		// WHY: the CLI and the server open the same file at the same time; without the
		// write-ahead log a reader blocks the writer.
		const db = openDatabase(join(dir, "wal.db"));
		expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
		db.close();
	});

	it("enforces foreign keys", () => {
		// WHY: a row of match_sources must not point at a match that does not exist. The check
		// is a setting of each connection; this driver switches it on by default, another build may not.
		const db = openDatabase(join(dir, "fk.db"));
		expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
		db.close();
	});
});
