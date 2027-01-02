// Audit log. §9.4 — candidate-private; not exposed through any MCP tool or resource.
import type { Database } from "better-sqlite3";
import type { AuditEntry } from "../domain/types.js";

// Callers decide how many rows are written and how many claims each one names, and the volume has a
// fixed size (1 GB in the README). So the log keeps the newest rows only, and each row the first ids
// of its two lists. Measured with 100,000 rows of 50 ids: 140 MB with one full list per row, 414 MB
// with two. With every id of a long answer the log alone would be larger than the volume.
// This assumes that `audience_hint` and `purpose` of a token stay under about 200 characters each:
// only the admin sets them, and nothing limits them. At 200 the first figure becomes 209 MB, and the
// second stays.
const MAX_ROWS = 100_000;
const MAX_IDS_PER_LIST = 50;

// The number of the ids left out stands in the list itself, as its last entry.
function firstIds(ids: string[]): string[] {
	if (ids.length <= MAX_IDS_PER_LIST) return ids;
	return [...ids.slice(0, MAX_IDS_PER_LIST), `+${ids.length - MAX_IDS_PER_LIST} more`];
}

export class AuditRepo {
	constructor(
		private db: Database,
		private maxRows = MAX_ROWS,
	) {}

	// Returns how many old rows it removed to stay within the bound.
	record(entry: AuditEntry): number {
		this.db
			.prepare(
				`INSERT INTO audit_log (request_id, token_id, audience_hint, purpose, timestamp, tool, claim_ids_returned, claim_ids_consulted)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				entry.request_id,
				entry.token_id,
				entry.audience_hint ?? null,
				entry.purpose ?? null,
				entry.timestamp,
				entry.tool,
				JSON.stringify(firstIds(entry.claim_ids_returned)),
				entry.claim_ids_consulted ? JSON.stringify(firstIds(entry.claim_ids_consulted)) : null,
			);
		// Rows leave only here and from the old end, so the row ids have no gaps and count the rows.
		return this.db
			.prepare(`DELETE FROM audit_log WHERE rowid <= (SELECT MAX(rowid) FROM audit_log) - ?`)
			.run(this.maxRows).changes;
	}

	list(opts: { token_id?: string; since?: string; tool?: string } = {}): AuditEntry[] {
		const { where, params } = this.filter(opts);
		const rows = this.db
			.prepare(
				`SELECT request_id, token_id, audience_hint, purpose, timestamp, tool, claim_ids_returned, claim_ids_consulted
				 FROM audit_log ${where} ORDER BY rowid ASC`,
			)
			.all(...params) as AuditRow[];
		return rows.map(toEntry);
	}

	// One page, oldest first. `cursor` is the `next_cursor` of the page before.
	page(opts: {
		token_id?: string;
		since?: string;
		tool?: string;
		cursor?: number;
		limit: number;
	}): { entries: AuditEntry[]; next_cursor?: string } {
		const { where, params } = this.filter(opts);
		// One row more than asked for tells whether a next page exists.
		const rows = this.db
			.prepare(
				`SELECT rowid, request_id, token_id, audience_hint, purpose, timestamp, tool, claim_ids_returned, claim_ids_consulted
				 FROM audit_log ${where} ORDER BY rowid ASC LIMIT ?`,
			)
			.all(...params, opts.limit + 1) as (AuditRow & { rowid: number })[];
		const shown = rows.slice(0, opts.limit);
		return {
			entries: shown.map(toEntry),
			next_cursor: rows.length > opts.limit ? String(shown[shown.length - 1]?.rowid) : undefined,
		};
	}

	// The one place that turns filters into SQL, for `list` and `page` alike.
	private filter(opts: { token_id?: string; since?: string; tool?: string; cursor?: number }): {
		where: string;
		params: unknown[];
	} {
		const clauses: string[] = [];
		const params: unknown[] = [];
		if (opts.token_id) {
			clauses.push("token_id = ?");
			params.push(opts.token_id);
		}
		if (opts.since) {
			clauses.push("timestamp >= ?");
			params.push(opts.since);
		}
		if (opts.tool) {
			clauses.push("tool = ?");
			params.push(opts.tool);
		}
		if (opts.cursor !== undefined) {
			clauses.push("rowid > ?");
			params.push(opts.cursor);
		}
		return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
	}
}

interface AuditRow {
	request_id: string;
	token_id: string | null;
	audience_hint: string | null;
	purpose: string | null;
	timestamp: string;
	tool: string;
	claim_ids_returned: string;
	claim_ids_consulted: string | null;
}

function toEntry(r: AuditRow): AuditEntry {
	return {
		request_id: r.request_id,
		token_id: r.token_id,
		audience_hint: r.audience_hint ?? undefined,
		purpose: r.purpose ?? undefined,
		timestamp: r.timestamp,
		tool: r.tool,
		claim_ids_returned: JSON.parse(r.claim_ids_returned) as string[],
		claim_ids_consulted: r.claim_ids_consulted
			? (JSON.parse(r.claim_ids_consulted) as string[])
			: undefined,
	};
}
