// Steps for the tables of claims, tokens, subject verification, endorsements and both audit logs.
// Append only. Never edit a step that has been released. Names start with "admin-".
// query_indexes.ts shows the shape of a step.
import type { Step } from "./index.js";

// Reader tokens live at most 365 days. A command could store one that lived for centuries, and
// the rule for new tokens leaves those alive. Each keeps its id and its revocation.
const readerTokenCap: Step = {
	name: "admin-reader-token-cap",
	up(db) {
		const rows = db.prepare("SELECT token_id, created_at, expires_at FROM tokens").all() as {
			token_id: string;
			created_at: string;
			expires_at: string;
		}[];
		const setExpiry = db.prepare("UPDATE tokens SET expires_at = ? WHERE token_id = ?");
		for (const r of rows) {
			const latest = Date.parse(r.created_at) + 365 * 86400_000;
			const expires = Date.parse(r.expires_at);
			if (Number.isNaN(latest) || Number.isNaN(expires)) {
				// A date that cannot be read counts as passed.
				setExpiry.run("1970-01-01T00:00:00.000Z", r.token_id);
			} else if (expires > latest) {
				setExpiry.run(new Date(latest).toISOString(), r.token_id);
			}
		}
	},
};

// The claims table refuses what the code does not know. The write path checks every claim before
// this; the table is for a write that goes around it. Readers filter on the column visibility and
// answer from the JSON body, so the two must agree. IS and coalesce, not = and a bare IN: a CHECK
// that comes out as NULL lets the row pass, and a missing field in the body is NULL.
// The levels are written out here: a released step does not change when a constant does.
const CLAIM_RULES: readonly [name: string, sql: string][] = [
	["visibility", "visibility IN ('public', 'permissioned', 'confidential', 'private')"],
	[
		"attestation level",
		"coalesce(json_extract(body, '$.attestation.level') IN ('self_attested', 'email_attested'), 0)",
	],
	...["claim_id", "subject", "type", "visibility", "created_at", "updated_at"].map(
		(c): [string, string] => [`${c} in the body`, `json_extract(body, '$.${c}') IS ${c}`],
	),
];

// Never repairs a claim: which of two differing visibilities the candidate meant is not for a
// step to guess. A row that breaks a rule stops the step, and the runner rolls it back.
const claimsTableRules: Step = {
	name: "admin-claims-table-rules",
	up(db) {
		const select = CLAIM_RULES.map(
			([name, sql]) => `CASE WHEN ${sql} THEN '' ELSE '${name}, ' END`,
		).join(" || ");
		const broken = (
			db
				.prepare(
					`SELECT claim_id, CASE WHEN json_valid(body) THEN ${select} ELSE 'body is not JSON, ' END AS broken
					 FROM claims ORDER BY claim_id`,
				)
				.all() as { claim_id: string | null; broken: string }[]
		).filter((r) => r.broken !== "");
		if (broken.length > 0) {
			// Ids and rule names only. No value: the message ends up in a log. An id may hold a line break.
			const oneLine = (id: string | null) => String(id).replace(/[\r\n\u2028\u2029]+/g, " ");
			throw new Error(
				`${broken.length} stored claims break a rule of the claims table: ${broken
					.map((r) => `${oneLine(r.claim_id)} (${r.broken.slice(0, -2)})`)
					.join(
						"; ",
					)}. No claim was changed. Correct or remove them with the version that wrote them, then start again.`,
			);
		}
		db.exec(`
			CREATE TABLE claims_new (
				claim_id TEXT PRIMARY KEY,
				subject TEXT NOT NULL,
				type TEXT NOT NULL,
				visibility TEXT NOT NULL,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL,
				body TEXT NOT NULL,
				${CLAIM_RULES.map(([, sql]) => `CHECK (${sql})`).join(",\n\t\t\t\t")}
			);
			INSERT INTO claims_new (claim_id, subject, type, visibility, created_at, updated_at, body)
				SELECT claim_id, subject, type, visibility, created_at, updated_at, body FROM claims ORDER BY rowid;
			DROP TABLE claims;
			ALTER TABLE claims_new RENAME TO claims;
			CREATE INDEX idx_claims_created ON claims (created_at, claim_id);
			CREATE INDEX idx_claims_type_created ON claims (type, created_at, claim_id);
		`);
	},
};

// The shortcut of the command line proves nothing about the address. Its label starts with x:, like
// every method that the specification does not define, and the admin API shows it.
const subjectBootstrapLabel: Step = {
	name: "admin-subject-bootstrap-label",
	up(db) {
		db.prepare(
			"UPDATE subjects SET challenge_method = 'x:manual_cli' WHERE challenge_method = 'manual_cli'",
		).run();
	},
};

// The row of an endorsement request names a person, so it is deleted some time after the request was
// completed. Until this step nothing recorded when that was. A request that was completed earlier
// keeps the column empty and goes by the age of its link.
const endorsementCompletedAt: Step = {
	name: "admin-endorsement-completed-at",
	up(db) {
		db.exec("ALTER TABLE endorsement_challenges ADD COLUMN completed_at TEXT");
	},
};

export const adminSteps: Step[] = [
	readerTokenCap,
	claimsTableRules,
	subjectBootstrapLabel,
	endorsementCompletedAt,
];
