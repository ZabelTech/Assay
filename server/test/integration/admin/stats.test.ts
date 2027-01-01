import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LogLine } from "../../../src/app.js";
import { composeApp } from "../../../src/compose.js";
import { loadConfig } from "../../../src/config.js";
import type { MatchResult } from "../../../src/match/evaluate.js";
import { publicProjectClaim } from "../../fixtures/claims.js";

const START = Date.parse("2027-01-01T12:00:00Z");
const HOUR = 3_600_000;
const STATS = "/admin/api/stats";
const SUBJECT = publicProjectClaim.subject;
const RESULT: MatchResult = {
	title: "Fixture role",
	company: null,
	overall: 50,
	summary: "A fit.",
	categories: [],
	requirements: [],
};
const ZERO_REQUESTS = { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0 };
const ZERO_MODEL = {
	calls: 0,
	failed: 0,
	input_tokens: 0,
	output_tokens: 0,
	cache_read_tokens: 0,
	cache_write_tokens: 0,
};

type Composed = ReturnType<typeof composeApp>;
type Stats = ReturnType<Composed["counters"]["snapshot"]> & {
	version: string;
	last_24_hours: ReturnType<Composed["ipGuard"]["usageLast24Hours"]> & {
		answers: { used: number; limit: number };
	};
	submissions: ReturnType<Composed["matches"]["submissionCounts"]>;
	database: ReturnType<Composed["matches"]["databaseUsage"]>;
};

let directory: string;
let now: number;
let lines: LogLine[];
let server: Composed | undefined;
let adminToken: string;

beforeEach(() => {
	directory = mkdtempSync(join(tmpdir(), "assay-stats-"));
	now = START;
	lines = [];
});
afterEach(() => {
	server?.close();
	server = undefined;
	rmSync(directory, { recursive: true, force: true });
});

function start(env: Record<string, string> = {}) {
	const composed = composeApp(
		loadConfig({
			DB_PATH: join(directory, "test.db"),
			SUBJECT,
			OPERATOR_URL: "https://test.invalid",
			MATCHES_PER_DAY_TOTAL: "9",
			QUESTIONS_PER_DAY_TOTAL: "15",
			QUERY_ANSWERS_PER_DAY_TOTAL: "11",
			MATCH_MAX_DB_MB: "8",
			...env,
		}),
		{ now: () => now, version: "integration", log: (line) => lines.push(line) },
	);
	server = composed;
	adminToken = composed.adminTokens.issue(now).token;
	return composed;
}

async function stats(composed: Composed) {
	const response = await composed.app.request(STATS, {
		headers: { authorization: `Bearer ${adminToken}` },
	});
	expect(response.status).toBe(200);
	return response.json() as Promise<Stats>;
}

it("counts completed responses and faults even when the tool response is 200", async () => {
	const composed = start();
	const { app, db, tokens } = composed;
	composed.subjects.markVerified(SUBJECT, { challenge_method: "click_through_link" }, now);
	expect((await app.request("/")).status).toBe(200);
	expect((await app.request("/unknown")).status).toBe(404);
	expect((await app.request("/healthz")).status).toBe(200);
	now += 90_500;
	const first = await stats(composed);
	expect(first.uptime_seconds).toBe(90);
	expect(first.since_start.requests).toEqual({ ...ZERO_REQUESTS, "2xx": 1, "4xx": 1 });
	expect(first.since_start.faults).toBe(0);

	const { token } = tokens.issue({
		expires_at: new Date(Math.max(now, Date.now()) + HOUR).toISOString(),
	});
	db.pragma("query_only = ON");
	const response = await app.request("/mcp", {
		method: "POST",
		headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name: "list_claims", arguments: {} },
		}),
	});
	expect(response.status).toBe(200);
	expect(lines.filter((line) => line.event === "fault")).toHaveLength(1);
	const afterFault = await stats(composed);
	expect(afterFault.since_start.faults).toBe(1);
	expect(afterFault.since_start.requests["5xx"]).toBe(0);

	const { counters } = composed;
	counters.count({ event: "request", status: 302 });
	counters.count({ event: "request", status: 500 });
	counters.count({ event: "match bookkeeping failed" });
	counters.count({ event: "daily job failed" });
	const last = await stats(composed);
	expect(last.since_start.requests).toEqual({ "2xx": 4, "3xx": 1, "4xx": 1, "5xx": 1 });
	expect(last.since_start.faults).toBe(3);
	expect(db.prepare("SELECT count(*) AS n FROM admin_audit").get()).toEqual({ n: 0 });
});

it("counts model requests and all four token sums even when the provider refuses a request", async () => {
	let calls = 0;
	const api = createServer((request, response) => {
		request.resume();
		request.on("end", () => {
			calls++;
			response.setHeader("content-type", "application/json");
			if (calls > 1) {
				response.statusCode = 400;
				response.end(JSON.stringify({ error: { message: "Fixture refusal" } }));
				return;
			}
			response.end(
				JSON.stringify({
					id: "msg_fixture",
					type: "message",
					role: "assistant",
					model: "model-fixture",
					content: [{ type: "text", text: "A fixture answer." }],
					stop_reason: "end_turn",
					usage: {
						input_tokens: 11,
						output_tokens: 7,
						cache_read_input_tokens: 23,
						cache_creation_input_tokens: 5,
					},
				}),
			);
		});
	});
	await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
	vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(api.address() as AddressInfo).port}`);
	try {
		const composed = start({ ANTHROPIC_API_KEY: "fixture", LLM_MODEL: "model-fixture" });
		composed.subjects.markVerified(SUBJECT, { challenge_method: "click_through_link" }, now);
		const id = composed.matches.create("Fixture job.", { kind: "text" });
		composed.matches.finish(id, RESULT, []);
		const ask = () =>
			composed.app.request(`/api/match/${id}/questions`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ question: "How would you start?" }),
			});
		expect((await ask()).status).toBe(200);
		expect((await ask()).status).toBe(502);
		expect(calls).toBe(2);
		expect((await stats(composed)).since_start.model).toEqual({
			calls,
			failed: 1,
			input_tokens: 11,
			output_tokens: 7,
			cache_read_tokens: 23,
			cache_write_tokens: 5,
		});
	} finally {
		vi.unstubAllEnvs();
		api.closeAllConnections();
		await new Promise<void>((resolve) => api.close(() => resolve()));
	}
});

it("preserves the sliding usage window across restart while process counters reset", async () => {
	const composed = start();
	composed.ipGuard.recordEvaluation("192.0.2.1", now);
	composed.ipGuard.recordEvaluation("192.0.2.2", now);
	composed.ipGuard.take("192.0.2.1", "question", now);
	composed.ipGuard.takeAnswer("192.0.2.2", now);
	composed.ipGuard.takeAnswer("192.0.2.3", now);
	// Insert the old row last so the normal write-time cleanup leaves the read a row to exclude.
	composed.ipGuard.takeAnswer("192.0.2.4", now - 25 * HOUR);
	await composed.app.request("/");
	const before = await stats(composed);
	const window = {
		answers: { used: 2, limit: 11 },
		assessments: { used: 2, limit: 9 },
		questions: { used: 1, limit: 15 },
	};
	expect(before.last_24_hours).toEqual(window);
	expect(before.since_start.requests["2xx"]).toBe(1);

	composed.close();
	server = undefined;
	now += HOUR;
	const after = await stats(start());
	expect(after.last_24_hours).toEqual(window);
	expect(after.uptime_seconds).toBe(0);
	expect(after.since_start).toEqual({ requests: ZERO_REQUESTS, faults: 0, model: ZERO_MODEL });
});

it("counts the four submission states and reports freed database pages after removal", async () => {
	const composed = start();
	const { matches, claims } = composed;
	matches.create("An in-progress job.", { kind: "text" });
	matches.fail(matches.create("A failed job.", { kind: "text" }), "Fixture failure.");
	const published = matches.create("A published fixture job. ".repeat(5_000), { kind: "text" });
	matches.finish(published, RESULT, []);
	claims.insert(publicProjectClaim);
	const hidden = matches.create("A job hidden after a profile change.", { kind: "text" });
	matches.finish(hidden, RESULT, [[publicProjectClaim.claim_id, "public"]]);
	claims.insert({ ...publicProjectClaim, visibility: "private" });
	const before = await stats(composed);
	expect(before.submissions).toEqual({ running: 1, failed: 1, published: 1, hidden: 1 });
	expect(before.database.limit_bytes).toBe(8 * 1024 ** 2);

	matches.remove(published);
	const after = await stats(composed);
	expect(after.submissions).toEqual({ running: 1, failed: 1, published: 0, hidden: 1 });
	expect(after.database.used_bytes).toBeLessThan(before.database.used_bytes);
	expect(after.database.file_bytes).toBe(before.database.file_bytes);
});

it("returns only the listed fields and only numbers apart from the build version", async () => {
	const composed = start();
	composed.ipGuard.ban("192.0.2.17", 1, "Fixture ban.", now);
	composed.claims.insert(publicProjectClaim);
	composed.matches.create("Unlisted fixture job text.", { kind: "text" });
	const answer = await stats(composed);
	expect((await composed.app.request(STATS)).status).toBe(401);

	function leaves(value: unknown, path = ""): string[] {
		if (value !== null && typeof value === "object" && !Array.isArray(value)) {
			const fields = Object.entries(value);
			if (fields.length > 0) {
				return fields.flatMap(([name, child]) => leaves(child, path ? `${path}.${name}` : name));
			}
		}
		if (path === "version") expect(value).toBe("integration");
		else expect(Number.isInteger(value), path).toBe(true);
		return [path];
	}

	expect(leaves(answer).sort()).toEqual([
		"database.file_bytes",
		"database.limit_bytes",
		"database.used_bytes",
		"last_24_hours.answers.limit",
		"last_24_hours.answers.used",
		"last_24_hours.assessments.limit",
		"last_24_hours.assessments.used",
		"last_24_hours.questions.limit",
		"last_24_hours.questions.used",
		"since_start.faults",
		"since_start.model.cache_read_tokens",
		"since_start.model.cache_write_tokens",
		"since_start.model.calls",
		"since_start.model.failed",
		"since_start.model.input_tokens",
		"since_start.model.output_tokens",
		"since_start.requests.2xx",
		"since_start.requests.3xx",
		"since_start.requests.4xx",
		"since_start.requests.5xx",
		"submissions.failed",
		"submissions.hidden",
		"submissions.published",
		"submissions.running",
		"uptime_seconds",
		"version",
	]);
});
