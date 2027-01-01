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
];
