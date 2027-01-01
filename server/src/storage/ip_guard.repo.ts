// Daily limits for the recruiter page and model career answers, and temporary manual bans.
// Persisted, because the Fly machine stops when idle and an in-memory counter would reset with it.
import type { Database } from "better-sqlite3";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export interface IpLimits {
	matches_per_day: number;
	questions_per_day: number;
	// Over all addresses. Without these limits, assessments and follow-up questions have no total.
	matches_per_day_total?: number;
	questions_per_day_total?: number;
	// Model answers are off unless a positive total is configured.
	answers_per_day_total?: number;
}

export type LimitedAction = "match" | "question";
type TotalledAction = LimitedAction | "answer";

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

	// Model use of the last 24 hours over all addresses.
	totalToday(action: TotalledAction, now = Date.now()): number {
		const row = this.db
			.prepare(`SELECT COUNT(*) AS n FROM ip_events WHERE kind = ? AND at > ?`)
			.get(action === "match" ? "evaluation" : action, now - DAY_MS) as { n: number };
		return row.n;
	}

	// A limit per address does not bound the bill of someone with many addresses. This one does.
	totalReached(action: TotalledAction, now = Date.now()): boolean {
		const { matches_per_day_total, questions_per_day_total } = this.limits;
		const max = {
			match: matches_per_day_total,
			question: questions_per_day_total,
			answer: this.answerLimit(),
		}[action];
		return max !== undefined && this.totalToday(action, now) >= max;
	}

	answerLimit(): number {
		return this.limits.answers_per_day_total ?? 0;
	}

	// Take the write lock before checking the total so every connection shares the same budget.
	takeAnswer(ip: string, now = Date.now()): boolean {
		return this.db
			.transaction(() => {
				if (this.totalReached("answer", now)) return false;
				this.record(ip, "answer", now);
				return true;
			})
			.immediate();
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

	private record(ip: string, kind: TotalledAction | "evaluation", now: number): void {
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
