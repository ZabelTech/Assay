import { randomBytes } from "node:crypto";
import type { Database } from "better-sqlite3";
import type { ChatMessage } from "../adapters/llm.js";
import type { Visibility } from "../domain/types.js";
import type { UsedClaim } from "../match/disclosure.js";
import type { MatchResult } from "../match/evaluate.js";

type PublicationState = "published" | "hidden" | null;

export interface MatchRecord {
	match_id: string;
	status: "running" | "done" | "failed";
	error: string | null;
	job_text: string;
	result: MatchResult | null;
	messages: ChatMessage[];
	state: PublicationState;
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

interface MatchSourceFields {
	public_id: string | null;
	created_at: string;
	kind: JobSource["kind"] | null;
	url: string | null;
}

export interface MatchDetails extends MatchRecord, MatchSourceFields {}

export interface MatchListEntry extends MatchSourceFields {
	match_id: string;
	status: MatchRecord["status"];
	state: PublicationState;
	score: number | null;
	title: string | null;
	company: string | null;
	source_stored: boolean;
}

export interface PublishedMatch {
	id: string | null;
	title: string;
	company: string | null;
	score: number;
}

type StoredMatch = Omit<MatchRecord, "result" | "messages"> & {
	result_json: string | null;
	messages_json: string;
};

function decodeMatch({ result_json, messages_json, ...row }: StoredMatch): MatchRecord {
	return {
		...row,
		result: result_json === null ? null : JSON.parse(result_json),
		messages: JSON.parse(messages_json),
	};
}

const VISIBILITY_RANK: Record<Visibility, number> = {
	public: 0,
	permissioned: 1,
	confidential: 2,
	private: 3,
};

function rank(level: Visibility): number {
	return Object.hasOwn(VISIBILITY_RANK, level) ? VISIBILITY_RANK[level] : VISIBILITY_RANK.private;
}

function sqlRank(value: string): string {
	return `CASE ${value} ${Object.entries(VISIBILITY_RANK)
		.map(([visibility, level]) => `WHEN '${visibility}' THEN ${level}`)
		.join(" ")} ELSE ${VISIBILITY_RANK.private} END`;
}

function claimsAvailable(list: string): string {
	const storedRank = sqlRank("json_extract(used.value, '$[1]')");
	return `${list} IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM json_each(${list}) AS used
		LEFT JOIN claims ON claims.claim_id = json_extract(used.value, '$[0]')
		WHERE claims.claim_id IS NULL OR ${storedRank} = ${VISIBILITY_RANK.private} OR ${sqlRank("claims.visibility")} > ${storedRank}
	)`;
}

const WITHIN_RETENTION = "matches.created_at > @cutoff";
const FINISHED = `matches.status = 'done' AND ${WITHIN_RETENTION}`;
const PUBLISHED = `${FINISHED} AND ${claimsAvailable("matches.used_claims_json")}`;
const RESULT_FIELDS = `json_extract(result_json, '$.title') AS title,
	json_extract(result_json, '$.company') AS company, json_extract(result_json, '$.overall') AS score`;
const MATCH_FIELDS =
	"matches.match_id, matches.status, error, job_text, result_json, messages_json";
const MATCH_ID_BY_EITHER_ID = `SELECT match_id FROM matches WHERE match_id = @id
	UNION ALL SELECT match_id FROM match_sources WHERE public_id = @id LIMIT 1`;

// The public list tends to hold many assessments for the same profile. Check each list once.
const AVAILABLE_LISTS = `WITH lists AS MATERIALIZED (
	SELECT DISTINCT used_claims_json FROM matches WHERE ${FINISHED}
), available AS MATERIALIZED (
	SELECT used_claims_json FROM lists WHERE ${claimsAvailable("lists.used_claims_json")}
)`;
const LISTED = `${FINISHED} AND matches.used_claims_json IN (SELECT used_claims_json FROM available)`;

const publicationState = (published: string) =>
	`CASE WHEN ${published} THEN 'published' WHEN matches.status = 'done' THEN 'hidden' END AS state`;

function sortedPairs(used: UsedClaim[]): UsedClaim[] {
	return [...used].sort(([left], [right]) => (left === right ? 0 : left < right ? -1 : 1));
}

function mergeUsedClaims(stored: string | null, added: UsedClaim[]): string | null {
	if (stored === null) return null;
	const merged = new Map(JSON.parse(stored) as UsedClaim[]);
	for (const [id, visibility] of added) {
		const previous = merged.get(id);
		if (previous === undefined || rank(visibility) < rank(previous)) merged.set(id, visibility);
	}
	return JSON.stringify(sortedPairs([...merged]));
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
				 WHERE public_id = @public_id AND ${PUBLISHED}`,
			)
			.get({ public_id, cutoff: this.retentionCutoff() }) as
			| (Omit<PublicMatch, "result" | "messages"> & { result_json: string; messages_json: string })
			| undefined;
		if (!row) return undefined;
		const { result_json, messages_json, ...rest } = row;
		return { ...rest, result: JSON.parse(result_json), messages: JSON.parse(messages_json) };
	}

	get(match_id: string): MatchRecord | undefined {
		const row = this.db
			.prepare(`SELECT ${MATCH_FIELDS}, ${publicationState(PUBLISHED)} FROM matches
				WHERE match_id = @match_id AND ${WITHIN_RETENTION}`)
			.get({ match_id, cutoff: this.retentionCutoff() }) as StoredMatch | undefined;
		return row && decodeMatch(row);
	}

	// Newest first, including older results for which no public link was issued.
	published(): PublishedMatch[] {
		return this.db
			.prepare(`${AVAILABLE_LISTS}
				SELECT public_id AS id, ${RESULT_FIELDS} FROM matches LEFT JOIN match_sources USING (match_id)
				WHERE ${LISTED} ORDER BY created_at DESC, matches.rowid DESC`)
			.all({ cutoff: this.retentionCutoff() }) as PublishedMatch[];
	}

	publishedWith(claim_id: string): number {
		const row = this.db
			.prepare(`${AVAILABLE_LISTS}
			SELECT count(*) AS n FROM matches WHERE ${LISTED} AND used_claims_json IN (
				SELECT available.used_claims_json FROM available, json_each(available.used_claims_json) AS used
				WHERE json_extract(used.value, '$[0]') = @claim_id
			)`)
			.get({ claim_id, cutoff: this.retentionCutoff() }) as { n: number };
		return row.n;
	}

	list(): MatchListEntry[] {
		const rows = this.db
			.prepare(`${AVAILABLE_LISTS}
			SELECT matches.match_id, public_id, created_at, status, kind, url, ${RESULT_FIELDS},
				public_id IS NOT NULL AS source_stored, ${publicationState(LISTED)}
			FROM matches LEFT JOIN match_sources USING (match_id)
			WHERE ${WITHIN_RETENTION} ORDER BY created_at DESC, matches.rowid DESC`)
			.all({ cutoff: this.retentionCutoff() }) as (Omit<MatchListEntry, "source_stored"> & {
			source_stored: number;
		})[];
		return rows.map((row) => ({ ...row, source_stored: Boolean(row.source_stored) }));
	}

	submissionCounts() {
		const counts = { running: 0, failed: 0, published: 0, hidden: 0 };
		for (const { status, state } of this.list()) {
			if (status === "running") counts.running++;
			else if (status === "failed") counts.failed++;
			else if (state === "published") counts.published++;
			else if (state === "hidden") counts.hidden++;
		}
		return counts;
	}

	show(id: string): MatchDetails | undefined {
		const row = this.db
			.prepare(`SELECT ${MATCH_FIELDS}, created_at, public_id, kind, url, ${publicationState(PUBLISHED)}
			FROM matches LEFT JOIN match_sources USING (match_id)
			WHERE matches.match_id = (${MATCH_ID_BY_EITHER_ID}) AND ${WITHIN_RETENTION}`)
			.get({ id, cutoff: this.retentionCutoff() }) as (StoredMatch & MatchSourceFields) | undefined;
		if (!row) return undefined;
		const { created_at, public_id, kind, url, ...match } = row;
		return { ...decodeMatch(match), created_at, public_id, kind, url };
	}

	finish(match_id: string, result: MatchResult, used: UsedClaim[]): boolean {
		return (
			this.db
				.prepare(
					`UPDATE matches SET status = 'done', result_json = ?, used_claims_json = ? WHERE match_id = ?`,
				)
				.run(JSON.stringify(result), JSON.stringify(sortedPairs(used)), match_id).changes > 0
		);
	}

	fail(match_id: string, error: string): void {
		this.db.transaction(() => {
			this.db.prepare(`DELETE FROM match_sources WHERE match_id = ?`).run(match_id);
			this.db
				.prepare(
					`UPDATE matches SET status = 'failed', error = ?, job_text = '', result_json = NULL, messages_json = '[]', used_claims_json = NULL WHERE match_id = ?`,
				)
				.run(error, match_id);
		})();
	}

	// Hold the write lock while merging so concurrent questions preserve both claims and messages.
	addExchange(match_id: string, question: string, answer: string, used: UsedClaim[]): boolean {
		return this.db
			.transaction(() => {
				const row = this.db
					.prepare(`SELECT used_claims_json FROM matches WHERE match_id = ?`)
					.get(match_id) as { used_claims_json: string | null } | undefined;
				if (!row) return false;
				return (
					this.db
						.prepare(`UPDATE matches
				SET messages_json = json_insert(messages_json, '$[#]', json(?), '$[#]', json(?)), used_claims_json = ?
				WHERE match_id = ?`)
						.run(
							JSON.stringify({ role: "user", content: question }),
							JSON.stringify({ role: "assistant", content: answer }),
							mergeUsedClaims(row.used_claims_json, used),
							match_id,
						).changes > 0
				);
			})
			.immediate();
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
					`UPDATE matches SET status = 'failed', error = ?, job_text = '', result_json = NULL, messages_json = '[]', used_claims_json = NULL WHERE status = 'running'`,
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
				const row = this.db.prepare(MATCH_ID_BY_EITHER_ID).get({ id }) as
					| { match_id: string }
					| undefined;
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

	databaseUsage() {
		const pageCount = Number(this.db.pragma("page_count", { simple: true }));
		const pageSize = Number(this.db.pragma("page_size", { simple: true }));
		return {
			used_bytes: this.bytesInUse(),
			file_bytes: pageCount * pageSize,
			limit_bytes: this.maxDbBytes,
		};
	}

	get maxDbBytes(): number {
		return this.options.maxDbBytes;
	}

	get retentionDays(): number {
		return this.options.retentionDays;
	}

	hasRoom(): boolean {
		return this.bytesInUse() < this.maxDbBytes;
	}
}
