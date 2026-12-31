// A tool for the work on schema migrations. Do not commit it. Commit the files it writes.
// It writes one SQL text fixture per earlier schema layout into server/test/fixtures/schemas/.
// Each file is the schema text exactly as that commit held it in server/src/storage/db.ts,
// followed by one invented row for every table of that layout.
// Run once from the repository root, before you change db.ts:
//   node make-schema-fixtures.mjs "$(git rev-parse HEAD)"
// The five commits below are every commit that changed the schema before migrations existed:
// 6, 14, 15, 18 and 19 tables. The argument is the commit you start from: its layout is the sixth.
// It reads git objects only. If a commit is not in the repository, it stops: report that.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const RELEASED = ["897f972", "96bbeb9", "e6852c0", "ecfd2a8", "ca57840"];
const COMMITS = [...RELEASED, ...process.argv.slice(2)];
if (process.argv.length < 3) throw new Error("pass the commit you start from as the argument");
const T = "2026-05-12T10:00:00.000Z";
// Invented rows. Addresses use example.test and the documentation range 203.0.113.0/24.
// The claim has a full body that agrees with its columns, as every stored claim has.
const SEED = {
	claims: `INSERT INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body) VALUES ('clm_fixture_1', 'mailto:candidate@example.test', 'narrative', 'public', '${T}', '${T}', '{"claim_id":"clm_fixture_1","subject":"mailto:candidate@example.test","type":"narrative","value":{"text":"invented"},"attestation":{"level":"self_attested"},"visibility":"public","created_at":"${T}","updated_at":"${T}"}');`,
	tokens: `INSERT INTO tokens (token_id, token_hash, expires_at, revoked, created_at) VALUES ('tok_fixture_1', 'hash-fixture-1', '2027-01-01T00:00:00.000Z', 0, '${T}');`,
	audit_log: `INSERT INTO audit_log (request_id, timestamp, tool, claim_ids_returned) VALUES ('req-fixture-1', '${T}', 'list_claims', '[]');`,
	subjects: `INSERT INTO subjects (email, verified, verified_at, challenge_method) VALUES ('candidate@example.test', 1, '${T}', 'email_link');`,
	subject_challenges: `INSERT INTO subject_challenges (challenge, email, method, created_at, consumed) VALUES ('chal-fixture-1', 'candidate@example.test', 'email_link', '${T}', 0);`,
	endorsement_challenges: `INSERT INTO endorsement_challenges (challenge, endorser_email, endorser_name, value_json, created_at, consumed) VALUES ('endo-fixture-1', 'endorser@example.test', 'Endorser Example', '{}', '${T}', 0);`,
	admin_tokens: `INSERT INTO admin_tokens (token_hash, created_at, revoked) VALUES ('admin-hash-fixture-1', '${T}', 0);`,
	current_subject: `INSERT INTO current_subject (id, email) VALUES (1, 'candidate@example.test');`,
	handles: `INSERT INTO handles (id, handle, set_at) VALUES (1, 'candidate', '${T}');`,
	claim_drafts: `INSERT INTO claim_drafts (draft_id, source, type, visibility, created_at, updated_at, body) VALUES ('drf_fixture_1', 'paste', 'narrative', 'private', '${T}', '${T}', '{}');`,
	pending_wiki_proposals: `INSERT INTO pending_wiki_proposals (proposal_id, kind, slug, markdown, created_at) VALUES ('prop_fixture_1', 'skill', 'example-skill', '# Example', '${T}');`,
	corpus_metadata: `INSERT INTO corpus_metadata (subject, path, version, source_type, fetched_at, content_hash) VALUES ('mailto:candidate@example.test', 'paste/one.md', 1, 'paste', '${T}', 'sha256:00');`,
	conflicts: `INSERT INTO conflicts (conflict_id, subject, rationale, contenders_json, created_at) VALUES ('cnf_fixture_1', 'mailto:candidate@example.test', 'example', '[]', '${T}');`,
	wiki_page_uses: `INSERT INTO wiki_page_uses (slug, claim_id, used_at) VALUES ('example-skill', 'clm_fixture_1', '${T}');`,
	admin_audit: `INSERT INTO admin_audit (timestamp, action) VALUES ('${T}', 'token.issue');`,
	matches: `INSERT INTO matches (match_id, created_at, status, job_text, result_json) VALUES ('match_fixture_1', '${T}', 'done', 'Example job text', '{}');`,
	match_sources: `INSERT INTO match_sources (match_id, public_id, kind) VALUES ('match_fixture_1', 'pub_fixture_1', 'text');`,
	ip_events: `INSERT INTO ip_events (ip, kind, at) VALUES ('203.0.113.7', 'match', 1767000000000);`,
	ip_bans: `INSERT INTO ip_bans (ip, until, reason) VALUES ('203.0.113.9', 1767000000000, 'manual');`,
};

mkdirSync("server/test/fixtures/schemas", { recursive: true });
for (const commit of COMMITS) {
	const source = execFileSync("git", ["show", `${commit}:server/src/storage/db.ts`], { encoding: "utf8" });
	const literal = source.match(/`([\s\S]*?)`/);
	if (!literal) throw new Error(`${commit}: no SQL text found in server/src/storage/db.ts`);
	const schema = literal[1].trim();
	const tables = [...schema.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
	const missing = tables.filter((t) => !SEED[t]);
	if (missing.length > 0) throw new Error(`${commit}: no invented row for table(s) ${missing.join(", ")}`);
	const short = execFileSync("git", ["rev-parse", "--short=7", commit], { encoding: "utf8" }).trim();
	const text = [
		`-- Schema layout of commit ${short}: ${tables.length} tables. Text copied from server/src/storage/db.ts of that commit.`,
		"-- Never edit: this file stands for databases that exist. The rows below are invented.",
		"",
		schema,
		"",
		...tables.map((t) => SEED[t]),
		"",
	].join("\n");
	writeFileSync(`server/test/fixtures/schemas/${short}.sql`, text);
	console.log(`${short}.sql: ${tables.length} tables`);
}
