// Daily limits for the open recruiter page, per address and over all of them, and temporary bans,
// which are set by hand only.
// Persisted, because the Fly machine stops when idle and an in-memory counter would reset with it.
import type { Database } from "better-sqlite3";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export interface IpLimits {
	matches_per_day: number;
	questions_per_day: number;
	// Over all addresses. loadConfig always sets both; left out, there is no total.
	matches_per_day_total?: number;
	questions_per_day_total?: number;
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

	// Counts one use. Returns false, and stores nothing, once the daily limit is spent.
	take(ip: string, action: LimitedAction, now = Date.now()): boolean {
		const max = action === "match" ? this.limits.matches_per_day : this.limits.questions_per_day;
		if (this.count(ip, action, now) >= max) return false;
		this.record(ip, action, now);
		return true;
	}

	// An assessment that starts. Apart from take(), which also counts attempts that start none, such as
	// a link that cannot be read.
	recordEvaluation(ip: string, now = Date.now()): void {
		this.record(ip, "evaluation", now);
	}

	// Model use of the last 24 hours over all addresses, in assessments or questions started.
	totalToday(action: LimitedAction, now = Date.now()): number {
		const row = this.db
			.prepare(`SELECT COUNT(*) AS n FROM ip_events WHERE kind = ? AND at > ?`)
			.get(action === "match" ? "evaluation" : "question", now - DAY_MS) as { n: number };
		return row.n;
	}

	// A limit per address does not bound the bill of someone with many addresses. This one does.
	totalReached(action: LimitedAction, now = Date.now()): boolean {
		const { matches_per_day_total, questions_per_day_total } = this.limits;
		const max = action === "match" ? matches_per_day_total : questions_per_day_total;
		return max !== undefined && this.totalToday(action, now) >= max;
	}

	usageLast24Hours(now: number) {
		return {
			assessments: {
				used: this.totalToday("match", now),
				limit: this.limits.matches_per_day_total ?? Number.MAX_SAFE_INTEGER,
			},
			questions: {
				used: this.totalToday("question", now),
				limit: this.limits.questions_per_day_total ?? Number.MAX_SAFE_INTEGER,
			},
		};
	}

	ban(ip: string, hours: number, reason: string, now = Date.now()): void {
		this.db
			.prepare(`INSERT OR REPLACE INTO ip_bans (ip, until, reason) VALUES (?, ?, ?)`)
			.run(ip, now + hours * HOUR_MS, reason);
	}

	unban(ip: string): boolean {
		return this.db.prepare(`DELETE FROM ip_bans WHERE ip = ?`).run(ip).changes > 0;
	}

	listBans(now = Date.now()): IpBan[] {
		return this.db
			.prepare(`SELECT * FROM ip_bans WHERE until > ? ORDER BY until`)
			.all(now) as IpBan[];
	}

	private record(ip: string, kind: LimitedAction | "evaluation", now: number): void {
		this.db.prepare(`DELETE FROM ip_events WHERE at <= ?`).run(now - DAY_MS);
		this.db.prepare(`INSERT INTO ip_events (ip, kind, at) VALUES (?, ?, ?)`).run(ip, kind, now);
	}

	private count(ip: string, kind: LimitedAction, now: number): number {
		const row = this.db
			.prepare(`SELECT COUNT(*) AS n FROM ip_events WHERE ip = ? AND kind = ? AND at > ?`)
			.get(ip, kind, now - DAY_MS) as { n: number };
		return row.n;
	}
}
