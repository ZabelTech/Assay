-- Schema layout of commit ca57840: 19 tables. Text copied from server/src/storage/db.ts of that commit.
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

CREATE TABLE IF NOT EXISTS handles (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	handle TEXT NOT NULL,
	set_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS claim_drafts (
	draft_id TEXT PRIMARY KEY,
	source TEXT NOT NULL,
	type TEXT NOT NULL,
	visibility TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	body TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pending_wiki_proposals (
	proposal_id TEXT PRIMARY KEY,
	kind TEXT NOT NULL CHECK (kind IN ('role', 'skill', 'industry')),
	slug TEXT NOT NULL,
	markdown TEXT NOT NULL,
	target TEXT,
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pending_wiki_proposals_slug ON pending_wiki_proposals (slug);

-- #15 corpus metadata. Authoritative record of versions, hashes, and the raw
-- artifact pointer for each on-disk markdown file the structurer reads.
CREATE TABLE IF NOT EXISTS corpus_metadata (
	subject TEXT NOT NULL,
	path TEXT NOT NULL,
	version INTEGER NOT NULL,
	source_type TEXT NOT NULL,
	source_url TEXT,
	fetched_at TEXT NOT NULL,
	content_hash TEXT NOT NULL,
	raw_storage_ref TEXT,
	raw_content_hash TEXT,
	raw_media_type TEXT,
	PRIMARY KEY (subject, path, version)
);

CREATE INDEX IF NOT EXISTS idx_corpus_metadata_source_type ON corpus_metadata (subject, source_type);

-- #15 reconciliation queue. Conflict records produced by the structurer (same-
-- run cross-source) or the pipeline's deterministic re-import contradiction
-- detector. Resolved via merge / keep_both / edit / drop actions on the admin
-- API.
CREATE TABLE IF NOT EXISTS conflicts (
	conflict_id TEXT PRIMARY KEY,
	subject TEXT NOT NULL,
	rationale TEXT NOT NULL,
	contenders_json TEXT NOT NULL,
	created_at TEXT NOT NULL,
	resolved_at TEXT,
	resolution TEXT
);

-- #15 / #16 wiki page usage tracking. Records when a structurer run consumed
-- a wiki page that materially influenced a published claim. Stale-by-use
-- exemption logic is future work; the data hook ships in v0.
CREATE TABLE IF NOT EXISTS wiki_page_uses (
	slug TEXT NOT NULL,
	claim_id TEXT NOT NULL,
	used_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wiki_page_uses_slug ON wiki_page_uses (slug);

-- Admin-mutation audit log. Distinct from audit_log (which is per-§9.4 the
-- MCP-request log: tool, claim_ids_returned, etc.). admin_audit records the
-- candidate's own control-plane actions — token issuance, claim CRUD, handle
-- change, wiki promote — so a compromised admin token can't operate silently.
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

INSERT INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body) VALUES ('clm_fixture_1', 'mailto:candidate@example.test', 'narrative', 'public', '2026-05-12T10:00:00.000Z', '2026-05-12T10:00:00.000Z', '{"claim_id":"clm_fixture_1","subject":"mailto:candidate@example.test","type":"narrative","value":{"text":"invented"},"attestation":{"level":"self_attested"},"visibility":"public","created_at":"2026-05-12T10:00:00.000Z","updated_at":"2026-05-12T10:00:00.000Z"}');
INSERT INTO tokens (token_id, token_hash, expires_at, revoked, created_at) VALUES ('tok_fixture_1', 'hash-fixture-1', '2027-01-01T00:00:00.000Z', 0, '2026-05-12T10:00:00.000Z');
INSERT INTO audit_log (request_id, timestamp, tool, claim_ids_returned) VALUES ('req-fixture-1', '2026-05-12T10:00:00.000Z', 'list_claims', '[]');
INSERT INTO subjects (email, verified, verified_at, challenge_method) VALUES ('candidate@example.test', 1, '2026-05-12T10:00:00.000Z', 'email_link');
INSERT INTO subject_challenges (challenge, email, method, created_at, consumed) VALUES ('chal-fixture-1', 'candidate@example.test', 'email_link', '2026-05-12T10:00:00.000Z', 0);
INSERT INTO endorsement_challenges (challenge, endorser_email, endorser_name, value_json, created_at, consumed) VALUES ('endo-fixture-1', 'endorser@example.test', 'Endorser Example', '{}', '2026-05-12T10:00:00.000Z', 0);
INSERT INTO admin_tokens (token_hash, created_at, revoked) VALUES ('admin-hash-fixture-1', '2026-05-12T10:00:00.000Z', 0);
INSERT INTO current_subject (id, email) VALUES (1, 'candidate@example.test');
INSERT INTO handles (id, handle, set_at) VALUES (1, 'candidate', '2026-05-12T10:00:00.000Z');
INSERT INTO claim_drafts (draft_id, source, type, visibility, created_at, updated_at, body) VALUES ('drf_fixture_1', 'paste', 'narrative', 'private', '2026-05-12T10:00:00.000Z', '2026-05-12T10:00:00.000Z', '{}');
INSERT INTO pending_wiki_proposals (proposal_id, kind, slug, markdown, created_at) VALUES ('prop_fixture_1', 'skill', 'example-skill', '# Example', '2026-05-12T10:00:00.000Z');
INSERT INTO corpus_metadata (subject, path, version, source_type, fetched_at, content_hash) VALUES ('mailto:candidate@example.test', 'paste/one.md', 1, 'paste', '2026-05-12T10:00:00.000Z', 'sha256:00');
INSERT INTO conflicts (conflict_id, subject, rationale, contenders_json, created_at) VALUES ('cnf_fixture_1', 'mailto:candidate@example.test', 'example', '[]', '2026-05-12T10:00:00.000Z');
INSERT INTO wiki_page_uses (slug, claim_id, used_at) VALUES ('example-skill', 'clm_fixture_1', '2026-05-12T10:00:00.000Z');
INSERT INTO admin_audit (timestamp, action) VALUES ('2026-05-12T10:00:00.000Z', 'token.issue');
INSERT INTO matches (match_id, created_at, status, job_text, result_json) VALUES ('match_fixture_1', '2026-05-12T10:00:00.000Z', 'done', 'Example job text', '{}');
INSERT INTO match_sources (match_id, public_id, kind) VALUES ('match_fixture_1', 'pub_fixture_1', 'text');
INSERT INTO ip_events (ip, kind, at) VALUES ('203.0.113.7', 'match', 1767000000000);
INSERT INTO ip_bans (ip, until, reason) VALUES ('203.0.113.9', 1767000000000, 'manual');
