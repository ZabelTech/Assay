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

export const adminSteps: Step[] = [readerTokenCap];
