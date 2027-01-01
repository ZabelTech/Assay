// Steps for the tables of the recruiter page: matches, match_sources, ip_events, ip_bans.
// Append only. Never edit a step that has been released. Names start with "match-".
// query_indexes.ts shows the shape of a step.
import type { Step } from "./index.js";

export const matchSteps: Step[] = [
	{
		// The totals of a day count one kind over all addresses. Both older indexes that hold the kind or
		// the time lead with something else.
		name: "match-ip-events-kind-at",
		up(db) {
			db.exec("CREATE INDEX idx_ip_events_kind_at ON ip_events (kind, at)");
		},
	},
	{
		name: "match-failed-runs-keep-nothing",
		up(db) {
			db.exec(`
				DELETE FROM match_sources WHERE match_id IN (SELECT match_id FROM matches WHERE status = 'failed');
				UPDATE matches SET job_text = '', result_json = NULL, messages_json = '[]' WHERE status = 'failed';
			`);
		},
	},
	{
		name: "match-no-stored-file",
		up(db, log) {
			const { n } = db
				.prepare("SELECT count(*) AS n FROM match_sources WHERE pdf IS NOT NULL")
				.get() as { n: number };
			db.exec("ALTER TABLE match_sources DROP COLUMN pdf");
			log(`migration: removed stored files from ${n} match_sources rows; this step is one-way`);
		},
	},
	{
		name: "match-used-claims",
		up(db) {
			db.exec(`
				ALTER TABLE matches ADD COLUMN used_claims_json TEXT;
				UPDATE matches SET used_claims_json = (
					SELECT json_group_array(json_array(claim_id, visibility))
					FROM (SELECT claim_id, visibility FROM claims
						WHERE visibility IN ('public', 'permissioned', 'confidential') ORDER BY claim_id)
				) WHERE status = 'done';
			`);
		},
	},
];
