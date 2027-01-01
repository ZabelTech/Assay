import { randomBytes } from "node:crypto";
import type { Database } from "better-sqlite3";
import type { ChatMessage } from "../adapters/llm.js";
import type { MatchResult } from "../match/evaluate.js";

export interface MatchRecord {
	match_id: string;
	status: "running" | "done" | "failed";
	error: string | null;
	job_text: string;
	result: MatchResult | null;
	messages: ChatMessage[];
}

// Pasted text and the text extracted from a PDF both live in the match's job_text.
export type JobSource = { kind: "pdf" } | { kind: "url"; url: string } | { kind: "text" };

export interface PublicMatch {
	result: MatchResult;
	job_text: string;
	kind: JobSource["kind"];
	url: string | null;
	messages: ChatMessage[];
}

interface MatchesOptions {
	retentionDays: number;
	maxDbBytes: number;
	now: () => number;
}

const DAY_MS = 86_400_000;

export class MatchesRepo {
	constructor(
		private db: Database,
		private options: MatchesOptions,
	) {}

	private retentionCutoff(): string {
		const cutoff = this.options.now() - this.options.retentionDays * DAY_MS;
		// A large configured retention period can reach beyond the earliest representable date.
		return new Date(Math.max(cutoff, -8.64e15)).toISOString();
	}

	// Whoever has the id can continue the recruiter's conversation, so it must not be guessable. The
	// highscore links to the separate public_id, which only allows reading.
	create(job_text: string, source: JobSource): string {
		const match_id = randomBytes(16).toString("hex");
		this.db.transaction(() => {
			this.prune();
			this.db
				.prepare(
					`INSERT INTO matches (match_id, created_at, status, job_text) VALUES (?, ?, 'running', ?)`,
				)
				.run(match_id, new Date(this.options.now()).toISOString(), job_text);
			this.db
				.prepare(`INSERT INTO match_sources (match_id, public_id, kind, url) VALUES (?, ?, ?, ?)`)
				.run(
					match_id,
					randomBytes(16).toString("hex"),
					source.kind,
					source.kind === "url" ? source.url : null,
				);
		})();
		return match_id;
	}

	getPublic(public_id: string): PublicMatch | undefined {
		const row = this.db
			.prepare(
				`SELECT result_json, messages_json, job_text, kind, url FROM match_sources JOIN matches USING (match_id)
				 WHERE public_id = ? AND status = 'done' AND created_at > ?`,
			)
			.get(public_id, this.retentionCutoff()) as
			| (Omit<PublicMatch, "result" | "messages"> & { result_json: string; messages_json: string })
			| undefined;
		if (!row) return undefined;
		const { result_json, messages_json, ...rest } = row;
		return { ...rest, result: JSON.parse(result_json), messages: JSON.parse(messages_json) };
	}

	get(match_id: string): MatchRecord | undefined {
		const row = this.db
			.prepare(`SELECT * FROM matches WHERE match_id = ? AND created_at > ?`)
			.get(match_id, this.retentionCutoff()) as
			| (Omit<MatchRecord, "result" | "messages"> & {
					result_json: string | null;
					messages_json: string;
			  })
			| undefined;
		if (!row) return undefined;
		return {
			match_id: row.match_id,
			status: row.status,
			error: row.error,
			job_text: row.job_text,
			result: row.result_json ? JSON.parse(row.result_json) : null,
			messages: JSON.parse(row.messages_json),
		};
	}

	// Newest first.
	results(): { public_id: string | null; result: MatchResult }[] {
		const rows = this.db
			.prepare(
				`SELECT public_id, result_json FROM matches LEFT JOIN match_sources USING (match_id)
				 WHERE status = 'done' AND created_at > ? ORDER BY created_at DESC, matches.rowid DESC`,
			)
			.all(this.retentionCutoff()) as { public_id: string | null; result_json: string }[];
		return rows.map((row) => ({ public_id: row.public_id, result: JSON.parse(row.result_json) }));
	}

	finish(match_id: string, result: MatchResult): void {
		this.db
			.prepare(`UPDATE matches SET status = 'done', result_json = ? WHERE match_id = ?`)
			.run(JSON.stringify(result), match_id);
	}

	fail(match_id: string, error: string): void {
		this.db.transaction(() => {
			this.db.prepare(`DELETE FROM match_sources WHERE match_id = ?`).run(match_id);
			this.db
				.prepare(
					`UPDATE matches SET status = 'failed', error = ?, job_text = '', result_json = NULL, messages_json = '[]' WHERE match_id = ?`,
				)
				.run(error, match_id);
		})();
	}

	// Appends inside SQLite, so two tabs asking at once don't overwrite each other.
	addExchange(match_id: string, question: string, answer: string): void {
		this.db
			.prepare(
				`UPDATE matches SET messages_json = json_insert(messages_json, '$[#]', json(?), '$[#]', json(?)) WHERE match_id = ?`,
			)
			.run(
				JSON.stringify({ role: "user", content: question }),
				JSON.stringify({ role: "assistant", content: answer }),
				match_id,
			);
	}

	countRunning(): number {
		const row = this.db
			.prepare(`SELECT COUNT(*) AS n FROM matches WHERE status = 'running'`)
			.get() as { n: number };
		return row.n;
	}

	// Evaluations run in-process: what still runs when the server stops, or ran before a restart,
	// will never finish. Returns how many were marked.
	failInterrupted(): number {
		return this.db.transaction(() => {
			this.db.exec(
				`DELETE FROM match_sources WHERE match_id IN (SELECT match_id FROM matches WHERE status = 'running')`,
			);
			return this.db
				.prepare(
					`UPDATE matches SET status = 'failed', error = ?, job_text = '', result_json = NULL, messages_json = '[]' WHERE status = 'running'`,
				)
				.run("The assessment was interrupted. Please submit the job description again.").changes;
		})();
	}

	prune(): void {
		this.db.transaction(() => this.deleteMatches("created_at <= ?", this.retentionCutoff()))();
	}

	remove(id: string): void {
		this.db
			.transaction(() => {
				const row = this.db
					.prepare(`SELECT match_id FROM matches WHERE match_id = ?
					UNION ALL SELECT match_id FROM match_sources WHERE public_id = ? LIMIT 1`)
					.get(id, id) as { match_id: string } | undefined;
				if (!row) throw new Error(`match ${id} not found`);
				this.deleteMatches("match_id = ?", row.match_id);
			})
			.immediate();
	}

	private deleteMatches(condition: string, value: string): void {
		this.db
			.prepare(
				`DELETE FROM match_sources WHERE match_id IN (SELECT match_id FROM matches WHERE ${condition})`,
			)
			.run(value);
		this.db.prepare(`DELETE FROM matches WHERE ${condition}`).run(value);
	}

	bytesInUse(): number {
		const pageCount = Number(this.db.pragma("page_count", { simple: true }));
		const freePages = Number(this.db.pragma("freelist_count", { simple: true }));
		const pageSize = Number(this.db.pragma("page_size", { simple: true }));
		return (pageCount - freePages) * pageSize;
	}

	get maxDbBytes(): number {
		return this.options.maxDbBytes;
	}

	hasRoom(): boolean {
		return this.bytesInUse() < this.maxDbBytes;
	}
}
