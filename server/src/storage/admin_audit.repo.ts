// Admin-mutation audit log (#7 follow-up). Records the candidate's own
// control-plane actions so a compromised admin token cannot operate silently.
// Read surface lives at GET /admin/api/admin_audit (gated by the admin bearer);
// nothing here is ever surfaced through MCP tools/resources.
import type { Database } from "better-sqlite3";

export interface AdminAuditEntry {
	timestamp: string;
	action: string;
	target?: string;
	details?: Record<string, unknown>;
}

export interface AdminAuditRecord {
	action: string;
	target?: string;
	details?: Record<string, unknown>;
}

export class AdminAuditRepo {
	constructor(private db: Database) {}

	record(entry: AdminAuditRecord): void {
		this.db
			.prepare(`INSERT INTO admin_audit (timestamp, action, target, details) VALUES (?, ?, ?, ?)`)
			.run(
				new Date().toISOString(),
				entry.action,
				entry.target ?? null,
				entry.details ? JSON.stringify(entry.details) : null,
			);
	}

	list(opts: { action?: string; since?: string } = {}): AdminAuditEntry[] {
		const { where, params } = this.filter(opts);
		const rows = this.db
			.prepare(
				`SELECT timestamp, action, target, details FROM admin_audit ${where} ORDER BY rowid ASC`,
			)
			.all(...params) as AdminAuditRow[];
		return rows.map(toEntry);
	}

	// One page, oldest first. `cursor` is the `next_cursor` of the page before.
	page(opts: { action?: string; since?: string; cursor?: number; limit: number }): {
		entries: AdminAuditEntry[];
		next_cursor?: string;
	} {
		const { where, params } = this.filter(opts);
		// One row more than asked for tells whether a next page exists.
		const rows = this.db
			.prepare(
				`SELECT rowid, timestamp, action, target, details FROM admin_audit ${where} ORDER BY rowid ASC LIMIT ?`,
			)
			.all(...params, opts.limit + 1) as (AdminAuditRow & { rowid: number })[];
		const shown = rows.slice(0, opts.limit);
		return {
			entries: shown.map(toEntry),
			next_cursor: rows.length > opts.limit ? String(shown[shown.length - 1]?.rowid) : undefined,
		};
	}

	// The one place that turns filters into SQL, for `list` and `page` alike.
	private filter(opts: { action?: string; since?: string; cursor?: number }): {
		where: string;
		params: unknown[];
	} {
		const clauses: string[] = [];
		const params: unknown[] = [];
		if (opts.action) {
			clauses.push("action = ?");
			params.push(opts.action);
		}
		if (opts.since) {
			clauses.push("timestamp >= ?");
			params.push(opts.since);
		}
		if (opts.cursor !== undefined) {
			clauses.push("rowid > ?");
			params.push(opts.cursor);
		}
		return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
	}
}

interface AdminAuditRow {
	timestamp: string;
	action: string;
	target: string | null;
	details: string | null;
}

function toEntry(r: AdminAuditRow): AdminAuditEntry {
	return {
		timestamp: r.timestamp,
		action: r.action,
		target: r.target ?? undefined,
		details: r.details ? (JSON.parse(r.details) as Record<string, unknown>) : undefined,
	};
}
