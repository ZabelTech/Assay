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

export class MatchesRepo {
	constructor(private db: Database) {}

	// The id is the only key to a result page, so it must not be guessable.
	create(job_text: string): string {
		const match_id = randomBytes(16).toString("hex");
		this.db
			.prepare(`INSERT INTO matches (match_id, created_at, status, job_text) VALUES (?, ?, 'running', ?)`)
			.run(match_id, new Date().toISOString(), job_text);
		return match_id;
	}

	get(match_id: string): MatchRecord | undefined {
		const row = this.db.prepare(`SELECT * FROM matches WHERE match_id = ?`).get(match_id) as
			| (Omit<MatchRecord, "result" | "messages"> & { result_json: string | null; messages_json: string })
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

	finish(match_id: string, result: MatchResult): void {
		this.db
			.prepare(`UPDATE matches SET status = 'done', result_json = ? WHERE match_id = ?`)
			.run(JSON.stringify(result), match_id);
	}

	fail(match_id: string, error: string): void {
		this.db.prepare(`UPDATE matches SET status = 'failed', error = ? WHERE match_id = ?`).run(error, match_id);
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

	// Evaluations run in-process: whatever was running before a restart will never finish.
	failInterrupted(): void {
		this.db
			.prepare(`UPDATE matches SET status = 'failed', error = ? WHERE status = 'running'`)
			.run("The assessment was interrupted. Please submit the job description again.");
	}
}
