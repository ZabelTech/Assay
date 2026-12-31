// The schema as it stood when migrations were introduced, and the step that brings every older
// database to it. Frozen: a change to a table is a new step in admin.ts or match.ts.
import type { Step } from "./index.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS claims (
	claim_id TEXT PRIMARY KEY,
	subject TEXT NOT NULL,
	type TEXT NOT NULL,
	visibility TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	body TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_claims_created ON claims (created_at, claim_id);
CREATE INDEX IF NOT EXISTS idx_claims_type ON claims (type);
CREATE INDEX IF NOT EXISTS idx_claims_visibility ON claims (visibility);

CREATE TABLE IF NOT EXISTS tokens (
	token_id TEXT PRIMARY KEY,
	token_hash TEXT NOT NULL UNIQUE,
	expires_at TEXT NOT NULL,
	audience_hint TEXT,
	purpose TEXT,
	revoked INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
	rowid INTEGER PRIMARY KEY AUTOINCREMENT,
	request_id TEXT NOT NULL,
	token_id TEXT,
	audience_hint TEXT,
	purpose TEXT,
	timestamp TEXT NOT NULL,
	tool TEXT NOT NULL,
	claim_ids_returned TEXT NOT NULL,
	claim_ids_consulted TEXT
);

CREATE TABLE IF NOT EXISTS subjects (
	email TEXT PRIMARY KEY,
	verified INTEGER NOT NULL DEFAULT 0,
	verified_at TEXT,
	challenge_method TEXT
);

CREATE TABLE IF NOT EXISTS subject_challenges (
	challenge TEXT PRIMARY KEY,
	email TEXT NOT NULL,
	method TEXT NOT NULL,
	code TEXT,
	created_at TEXT NOT NULL,
	consumed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS endorsement_challenges (
	challenge TEXT PRIMARY KEY,
	endorser_email TEXT NOT NULL,
	endorser_name TEXT,
	value_json TEXT NOT NULL,
	created_at TEXT NOT NULL,
	consumed INTEGER NOT NULL DEFAULT 0,
	solicitation_id TEXT,
	solicited_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_endorsement_solicitation ON endorsement_challenges (solicitation_id);

CREATE TABLE IF NOT EXISTS admin_tokens (
	token_hash TEXT PRIMARY KEY,
	created_at TEXT NOT NULL,
	revoked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS current_subject (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	email TEXT NOT NULL
);

-- Admin-mutation audit log. Distinct from audit_log (which is per-§9.4 the
-- MCP-request log: tool, claim_ids_returned, etc.). admin_audit records the
-- candidate's own control-plane actions — token issuance, claim CRUD — so a
-- compromised admin token can't operate silently.
-- Read surface: GET /admin/api/admin_audit.
CREATE TABLE IF NOT EXISTS admin_audit (
	rowid INTEGER PRIMARY KEY AUTOINCREMENT,
	timestamp TEXT NOT NULL,
	action TEXT NOT NULL,
	target TEXT,
	details TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_timestamp ON admin_audit (timestamp);

-- Recruiter match pages: one row per submitted job description.
CREATE TABLE IF NOT EXISTS matches (
	match_id TEXT PRIMARY KEY,
	created_at TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
	error TEXT,
	job_text TEXT NOT NULL,
	result_json TEXT,
	messages_json TEXT NOT NULL DEFAULT '[]'
);

-- What the public highscore entry of a match shows as the original. Matches from before this existed
-- have no row: their submitters were not told that it would be published.
CREATE TABLE IF NOT EXISTS match_sources (
	match_id TEXT PRIMARY KEY REFERENCES matches (match_id),
	public_id TEXT NOT NULL UNIQUE,
	kind TEXT NOT NULL CHECK (kind IN ('pdf', 'url', 'text')),
	url TEXT,
	pdf BLOB
);

-- Per-IP usage in the last 24h. Older rows are pruned on write.
CREATE TABLE IF NOT EXISTS ip_events (
	ip TEXT NOT NULL,
	kind TEXT NOT NULL,
	at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ip_events ON ip_events (ip, kind, at);

CREATE TABLE IF NOT EXISTS ip_bans (
	ip TEXT PRIMARY KEY,
	until INTEGER NOT NULL,
	reason TEXT NOT NULL
);
`;

// The script above only creates what is missing. One earlier version changed a table in place: it
// added two columns to endorsement_challenges by editing CREATE TABLE, and an index on one of
// them. A database from before that version gets the two columns here, before the script runs.
// Nothing is dropped: tables of removed features stay, with their rows.
export const baseline: Step = {
	name: "baseline",
	up(db) {
		const columns = (db.pragma("table_info(endorsement_challenges)") as { name: string }[]).map(
			(c) => c.name,
		);
		const exists = columns.length > 0;
		if (exists && !columns.includes("solicitation_id")) {
			db.exec("ALTER TABLE endorsement_challenges ADD COLUMN solicitation_id TEXT");
		}
		if (exists && !columns.includes("solicited_at")) {
			db.exec("ALTER TABLE endorsement_challenges ADD COLUMN solicited_at TEXT");
		}
		db.exec(SCHEMA);
	},
};
