// Three reads had no index they could use. Frozen, like the baseline.
//  - The delete of ip_events rows older than a day scanned the table: the only index leads with ip.
//  - The list of claims is read in the order (created_at, claim_id). With a filter on visibility or
//    type the planner took the index on that one column and sorted the result in a temporary
//    B-tree. Without the index on visibility it walks the keyset index. The index on type now
//    carries the keyset columns.
//  - The read of audit_log for one token scanned the table.
// The statements say exactly what they expect: no IF EXISTS, no IF NOT EXISTS. After the baseline
// every database has the same kept tables and indexes, so a statement that fails means the
// database is not what the code thinks. The step is rolled back and the open is refused.
import type { Step } from "./index.js";

export const queryIndexes: Step = {
	name: "query-indexes",
	up(db) {
		db.exec(`
			CREATE INDEX idx_ip_events_at ON ip_events (at);
			CREATE INDEX idx_audit_log_token ON audit_log (token_id);
			DROP INDEX idx_claims_visibility;
			DROP INDEX idx_claims_type;
			CREATE INDEX idx_claims_type_created ON claims (type, created_at, claim_id);
		`);
	},
};
