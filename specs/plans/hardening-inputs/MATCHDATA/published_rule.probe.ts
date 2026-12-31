// Probe written during planning. Run from the repository root with: node --import tsx <this file>
// (adjust the import path). It shows four things on SQLite as bundled with better-sqlite3:
//  1. One SQL condition decides whether a finished entry is public: every claim that the assessment
//     was given must still exist and must not be less visible than it was then.
//  2. The step for matches finished before the column existed: they get every claim that is not
//     private now, at the level it has now, so they stay public until one of these changes.
//  3. The list read: the condition is checked once per different list of claims, and title, company
//     and score are taken out of result_json by SQLite. Times for 4,500 entries and 100 claims.
//  4. ALTER TABLE ... DROP COLUMN frees the pages of the stored files, and
//     (page_count - freelist_count) * page_size falls when rows are deleted, without VACUUM.
// used_claims_json holds pairs [claim_id, visibility], ordered by claim_id.
import { openDatabase } from "./server/src/storage/db.js";

const db = openDatabase(":memory:");
const claim = (id: string, visibility: string, body = "{}") =>
	db
		.prepare(
			"INSERT OR REPLACE INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body) VALUES (?, 's', 'narrative', ?, 't', 't', ?)",
		)
		.run(id, visibility, body);
const match = (id: string, status: string, result: string | null, used?: string[][]) => {
	db.prepare(
		`INSERT INTO matches (match_id, created_at, status, job_text, result_json${used ? ", used_claims_json" : ""}) VALUES (?, ?, ?, 'x', ?${used ? ", ?" : ""})`,
	).run(...[id, "2026-12-01T00:00:00.000Z", status, result, ...(used ? [JSON.stringify(used)] : [])]);
	db.prepare("INSERT INTO match_sources (match_id, public_id, kind) VALUES (?, ?, 'text')").run(id, `public_${id}`);
};
claim("a", "public");
claim("b", "permissioned");
claim("c", "confidential");
claim("p", "private");
match("old", "done", '{"title":"T","company":null,"overall":50}');
match("run", "running", null);

// The step.
db.exec(`ALTER TABLE matches ADD COLUMN used_claims_json TEXT;
	UPDATE matches SET used_claims_json = (
		SELECT json_group_array(json_array(claim_id, visibility)) FROM (SELECT claim_id, visibility FROM claims
			WHERE visibility IN ('public', 'permissioned', 'confidential') ORDER BY claim_id))
	WHERE status = 'done'`);
console.log("step:", db.prepare("SELECT match_id, used_claims_json FROM matches").all());

// An unknown visibility ranks like private, so the rule fails closed.
const rank = (x: string) => `CASE ${x} WHEN 'public' THEN 0 WHEN 'permissioned' THEN 1 WHEN 'confidential' THEN 2 ELSE 3 END`;
const covered = (list: string) => `${list} IS NOT NULL AND NOT EXISTS (
	SELECT 1 FROM json_each(${list}) AS used
	LEFT JOIN claims ON claims.claim_id = json_extract(used.value, '$[0]')
	WHERE claims.claim_id IS NULL OR ${rank("claims.visibility")} > ${rank("json_extract(used.value, '$[1]')")})`;
const LIST = `WITH lists AS MATERIALIZED (SELECT DISTINCT used_claims_json AS list FROM matches WHERE status = 'done'),
	open AS MATERIALIZED (SELECT list FROM lists WHERE ${covered("list")})
	SELECT public_id, json_extract(result_json, '$.title') AS title, json_extract(result_json, '$.company') AS company,
		json_extract(result_json, '$.overall') AS overall
	FROM matches LEFT JOIN match_sources USING (match_id)
	WHERE status = 'done' AND used_claims_json IN (SELECT list FROM open)
	ORDER BY created_at DESC, matches.rowid DESC`;
const ONE = `SELECT public_id FROM match_sources JOIN matches USING (match_id)
	WHERE public_id = ? AND status = 'done' AND ${covered("matches.used_claims_json")}`;
const show = (label: string) => {
	const listed = db.prepare(LIST).all().length === 1;
	const opened = db.prepare(ONE).get("public_old") !== undefined;
	console.log(label.padEnd(52), listed ? "published" : "hidden", listed === opened ? "" : "LIST AND ENTRY DISAGREE");
};

show("after the step"); // published
claim("a", "public", '{"text":"edited"}');
show("value of a claim edited (INSERT OR REPLACE)"); // published
claim("d", "public");
show("a claim added"); // published
claim("p", "public");
show("a private claim made public"); // published
claim("b", "public");
show("a claim made more visible"); // published
claim("b", "confidential");
show("permissioned claim made confidential"); // hidden
claim("b", "permissioned");
show("restored"); // published
claim("a", "private");
show("public claim made private"); // hidden
claim("a", "public");
db.prepare("DELETE FROM claims WHERE claim_id = 'c'").run();
show("confidential claim deleted"); // hidden
claim("c", "confidential");
show("imported again with the same id"); // published
db.prepare("UPDATE matches SET used_claims_json = NULL").run();
show("no list of claims stored"); // hidden

db.prepare("UPDATE match_sources SET pdf = ? WHERE match_id = 'old'").run(Buffer.alloc(300_000, 7));
const inUse = () =>
	(Number(db.pragma("page_count", { simple: true })) - Number(db.pragma("freelist_count", { simple: true }))) *
	Number(db.pragma("page_size", { simple: true }));
const before = inUse();
db.exec("ALTER TABLE match_sources DROP COLUMN pdf");
console.log("bytes in use before DROP COLUMN", before, "after", inUse());

// The list read at the most entries the defaults allow: 50 assessments a day for 90 days.
const used: string[][] = [];
db.transaction(() => {
	db.prepare("DELETE FROM claims").run();
	for (let i = 0; i < 100; i++) {
		const [id, level] = [`clm_${String(i).padStart(3, "0")}`, ["public", "permissioned", "confidential"][i % 3]!];
		claim(id, level, JSON.stringify({ text: "x".repeat(600) }));
		used.push([id, level]);
	}
	const requirement = { id: "r1", text: "t".repeat(120), verdict: "met", claim_ids: ["clm_001"], note: "n".repeat(150) };
	const result = { title: "T", company: "C", overall: 50, summary: "s".repeat(1200), requirements: Array(25).fill(requirement) };
	for (let i = 0; i < 4500; i++) match(`m${i}`, "done", JSON.stringify({ ...result, title: `T${i}` }), used);
})();
const median = (run: () => unknown) => {
	const times = Array.from({ length: 5 }, () => {
		const start = performance.now();
		run();
		return performance.now() - start;
	});
	return `${times.sort((a, b) => a - b)[2]!.toFixed(0)} ms`;
};
const PER_ROW = `SELECT public_id, result_json FROM matches LEFT JOIN match_sources USING (match_id)
	WHERE status = 'done' AND ${covered("matches.used_claims_json")} ORDER BY created_at DESC`;
console.log("4,500 entries, 100 claims, rows:", db.prepare(LIST).all().length);
console.log("condition per entry, every result parsed:", median(() => (db.prepare(PER_ROW).all() as { result_json: string }[]).map((r) => JSON.parse(r.result_json))));
console.log("condition per list, three fields:        ", median(() => db.prepare(LIST).all()));
console.log("one entry:                               ", median(() => db.prepare(ONE).get("public_m7")));
