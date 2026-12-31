// Per-IP daily limits and temporary bans for the open recruiter page. Persisted, because the
// Fly machine stops when idle and an in-memory counter would reset with it.
import type { Database } from "better-sqlite3";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

// Requests beyond a daily limit within 24 hours that lead to a ban, and its length.
export const BAN_AFTER_VIOLATIONS = 10;
export const BAN_HOURS = 24;

export interface IpLimits {
	matches_per_day: number;
	questions_per_day: number;
}

export type LimitedAction = "match" | "question";

export interface IpBan {
	ip: string;
	until: number;
	reason: string;
}

export class IpGuardRepo {
	constructor(
		private db: Database,
		private limits: IpLimits,
	) {}

	activeBan(ip: string, now = Date.now()): IpBan | undefined {
		return this.db.prepare(`SELECT * FROM ip_bans WHERE ip = ? AND until > ?`).get(ip, now) as
			| IpBan
			| undefined;
	}

	// Counts one use. Returns false, and records a violation, once the daily limit is spent.
	take(ip: string, action: LimitedAction, now = Date.now()): boolean {
		const max = action === "match" ? this.limits.matches_per_day : this.limits.questions_per_day;
		if (this.count(ip, action, now) >= max) {
			this.recordViolation(ip, now);
			return false;
		}
		this.record(ip, action, now);
		return true;
	}

	recordViolation(ip: string, now = Date.now()): void {
		this.record(ip, "violation", now);
		const violations = this.count(ip, "violation", now);
		if (violations >= BAN_AFTER_VIOLATIONS) {
			this.ban(ip, BAN_HOURS, `${violations} limit violations in 24h`, now);
		}
	}

	ban(ip: string, hours: number, reason: string, now = Date.now()): void {
		this.db
			.prepare(`INSERT OR REPLACE INTO ip_bans (ip, until, reason) VALUES (?, ?, ?)`)
			.run(ip, now + hours * HOUR_MS, reason);
	}

	// Also clears the counted violations; otherwise the next one would ban the address again.
	unban(ip: string): boolean {
		this.db.prepare(`DELETE FROM ip_events WHERE ip = ? AND kind = 'violation'`).run(ip);
		return this.db.prepare(`DELETE FROM ip_bans WHERE ip = ?`).run(ip).changes > 0;
	}

	listBans(now = Date.now()): IpBan[] {
		return this.db
			.prepare(`SELECT * FROM ip_bans WHERE until > ? ORDER BY until`)
			.all(now) as IpBan[];
	}

	private record(ip: string, kind: string, now: number): void {
		this.db.prepare(`DELETE FROM ip_events WHERE at <= ?`).run(now - DAY_MS);
		this.db.prepare(`INSERT INTO ip_events (ip, kind, at) VALUES (?, ?, ?)`).run(ip, kind, now);
	}

	private count(ip: string, kind: string, now: number): number {
		const row = this.db
			.prepare(`SELECT COUNT(*) AS n FROM ip_events WHERE ip = ? AND kind = ? AND at > ?`)
			.get(ip, kind, now - DAY_MS) as { n: number };
		return row.n;
	}
}
