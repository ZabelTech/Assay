-- Schema layout of commit 897f972: 6 tables. Text copied from server/src/storage/db.ts of that commit.
-- Never edit: this file stands for databases that exist. The rows below are invented.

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
	consumed INTEGER NOT NULL DEFAULT 0
);

INSERT INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body) VALUES ('clm_fixture_1', 'mailto:candidate@example.test', 'narrative', 'public', '2026-05-12T10:00:00.000Z', '2026-05-12T10:00:00.000Z', '{"claim_id":"clm_fixture_1","subject":"mailto:candidate@example.test","type":"narrative","value":{"text":"invented"},"attestation":{"level":"self_attested"},"visibility":"public","created_at":"2026-05-12T10:00:00.000Z","updated_at":"2026-05-12T10:00:00.000Z"}');
INSERT INTO tokens (token_id, token_hash, expires_at, revoked, created_at) VALUES ('tok_fixture_1', 'hash-fixture-1', '2027-01-01T00:00:00.000Z', 0, '2026-05-12T10:00:00.000Z');
INSERT INTO audit_log (request_id, timestamp, tool, claim_ids_returned) VALUES ('req-fixture-1', '2026-05-12T10:00:00.000Z', 'list_claims', '[]');
INSERT INTO subjects (email, verified, verified_at, challenge_method) VALUES ('candidate@example.test', 1, '2026-05-12T10:00:00.000Z', 'email_link');
INSERT INTO subject_challenges (challenge, email, method, created_at, consumed) VALUES ('chal-fixture-1', 'candidate@example.test', 'email_link', '2026-05-12T10:00:00.000Z', 0);
INSERT INTO endorsement_challenges (challenge, endorser_email, endorser_name, value_json, created_at, consumed) VALUES ('endo-fixture-1', 'endorser@example.test', 'Endorser Example', '{}', '2026-05-12T10:00:00.000Z', 0);
