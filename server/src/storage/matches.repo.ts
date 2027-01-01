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

// What the recruiter submitted. Pasted text is the match's job_text.
export type JobSource =
	| { kind: "pdf"; pdf: Buffer }
	| { kind: "url"; url: string }
	| { kind: "text" };

export interface PublicMatch {
	result: MatchResult;
	job_text: string;
	kind: JobSource["kind"];
	url: string | null;
	pdf: Buffer | null;
	messages: ChatMessage[];
}

export class MatchesRepo {
	constructor(private db: Database) {}

	// Whoever has the id can continue the recruiter's conversation, so it must not be guessable. The
	// highscore links to the separate public_id, which only allows reading.
	create(job_text: string, source: JobSource): string {
		const match_id = randomBytes(16).toString("hex");
		this.db.transaction(() => {
			this.db
				.prepare(
					`INSERT INTO matches (match_id, created_at, status, job_text) VALUES (?, ?, 'running', ?)`,
				)
				.run(match_id, new Date().toISOString(), job_text);
			this.db
				.prepare(
					`INSERT INTO match_sources (match_id, public_id, kind, url, pdf) VALUES (?, ?, ?, ?, ?)`,
				)
				.run(
					match_id,
					randomBytes(16).toString("hex"),
					source.kind,
					source.kind === "url" ? source.url : null,
					source.kind === "pdf" ? source.pdf : null,
				);
		})();
		return match_id;
	}

	getPublic(public_id: string): PublicMatch | undefined {
		const row = this.db
			.prepare(
				`SELECT result_json, messages_json, job_text, kind, url, pdf FROM match_sources JOIN matches USING (match_id)
				 WHERE public_id = ? AND status = 'done'`,
			)
			.get(public_id) as
			| (Omit<PublicMatch, "result" | "messages"> & { result_json: string; messages_json: string })
			| undefined;
		if (!row) return undefined;
		const { result_json, messages_json, ...rest } = row;
		return { ...rest, result: JSON.parse(result_json), messages: JSON.parse(messages_json) };
	}

	get(match_id: string): MatchRecord | undefined {
		const row = this.db.prepare(`SELECT * FROM matches WHERE match_id = ?`).get(match_id) as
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
				 WHERE status = 'done' ORDER BY created_at DESC, matches.rowid DESC`,
			)
			.all() as { public_id: string | null; result_json: string }[];
		return rows.map((row) => ({ public_id: row.public_id, result: JSON.parse(row.result_json) }));
	}

	finish(match_id: string, result: MatchResult): void {
		this.db
			.prepare(`UPDATE matches SET status = 'done', result_json = ? WHERE match_id = ?`)
			.run(JSON.stringify(result), match_id);
	}

	fail(match_id: string, error: string): void {
		this.db
			.prepare(`UPDATE matches SET status = 'failed', error = ? WHERE match_id = ?`)
			.run(error, match_id);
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
		return this.db
			.prepare(`UPDATE matches SET status = 'failed', error = ? WHERE status = 'running'`)
			.run("The assessment was interrupted. Please submit the job description again.").changes;
	}
}
