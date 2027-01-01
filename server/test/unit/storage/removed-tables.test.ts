// A new database does not get the tables of removed features (docs/decisions, records 0001 and
// 0011). A database that already has them keeps them, with their rows.
// WHY: an upgrade must never delete what a candidate stored with an earlier version.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/storage/db.js";

const REMOVED_TABLES = [
	"handles",
	"claim_drafts",
	"pending_wiki_proposals",
	"corpus_metadata",
	"conflicts",
	"wiki_page_uses",
];

// The statements as they stood before the removal, with one invented row for each table.
const BEFORE_THE_REMOVAL = `
CREATE TABLE handles (id INTEGER PRIMARY KEY CHECK (id = 1), handle TEXT NOT NULL, set_at TEXT NOT NULL);
CREATE TABLE claim_drafts (draft_id TEXT PRIMARY KEY, source TEXT NOT NULL, type TEXT NOT NULL,
	visibility TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE pending_wiki_proposals (proposal_id TEXT PRIMARY KEY,
	kind TEXT NOT NULL CHECK (kind IN ('role', 'skill', 'industry')), slug TEXT NOT NULL,
	markdown TEXT NOT NULL, target TEXT, created_at TEXT NOT NULL);
CREATE INDEX idx_pending_wiki_proposals_slug ON pending_wiki_proposals (slug);
CREATE TABLE corpus_metadata (subject TEXT NOT NULL, path TEXT NOT NULL, version INTEGER NOT NULL,
	source_type TEXT NOT NULL, source_url TEXT, fetched_at TEXT NOT NULL, content_hash TEXT NOT NULL,
	raw_storage_ref TEXT, raw_content_hash TEXT, raw_media_type TEXT, PRIMARY KEY (subject, path, version));
CREATE INDEX idx_corpus_metadata_source_type ON corpus_metadata (subject, source_type);
CREATE TABLE conflicts (conflict_id TEXT PRIMARY KEY, subject TEXT NOT NULL, rationale TEXT NOT NULL,
	contenders_json TEXT NOT NULL, created_at TEXT NOT NULL, resolved_at TEXT, resolution TEXT);
CREATE TABLE wiki_page_uses (slug TEXT NOT NULL, claim_id TEXT NOT NULL, used_at TEXT NOT NULL);
CREATE INDEX idx_wiki_page_uses_slug ON wiki_page_uses (slug);
INSERT INTO handles VALUES (1, 'example', '2026-05-14T00:00:00Z');
INSERT INTO claim_drafts VALUES ('drf_1', 'paste', 'narrative', 'public', '2026-05-14T00:00:00Z', '2026-05-14T00:00:00Z', '{}');
INSERT INTO pending_wiki_proposals VALUES ('wp_1', 'skill', 'example', '# Example', NULL, '2026-05-14T00:00:00Z');
INSERT INTO corpus_metadata VALUES ('a@example.com', 'sources/paste.md', 1, 'paste', NULL, '2026-05-14T00:00:00Z', 'h', NULL, NULL, NULL);
INSERT INTO conflicts VALUES ('cf_1', 'a@example.com', 'example', '[]', '2026-05-14T00:00:00Z', NULL, NULL);
INSERT INTO wiki_page_uses VALUES ('example', 'clm_1', '2026-05-14T00:00:00Z');
`;

function tableNames(db: Database.Database): string[] {
	const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
		name: string;
	}[];
	return rows.map((r) => r.name);
}

describe("tables of removed features", () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "assay-removed-tables-"));
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it("a new database gets none of them", () => {
		const db = openDatabase(":memory:");
		try {
			const names = tableNames(db);
			expect(names).toContain("claims");
			expect(names.filter((n) => REMOVED_TABLES.includes(n))).toEqual([]);
		} finally {
			db.close();
		}
	});

	it("an existing database keeps them and their rows", () => {
		const path = join(dir, "old.db");
		const old = new Database(path);
		old.exec(BEFORE_THE_REMOVAL);
		old.close();

		const db = openDatabase(path);
		try {
			for (const table of REMOVED_TABLES) {
				const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
				expect(row.n, table).toBe(1);
			}
			expect(tableNames(db)).toContain("claims");
		} finally {
			db.close();
		}
	});
});
