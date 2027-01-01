import { afterEach, expect, it, vi } from "vitest";
import type { LogLine } from "../../../src/app.js";
import { composeApp } from "../../../src/compose.js";
import { loadConfig } from "../../../src/config.js";
import { JOB, finished, submit } from "../../helpers/match.js";
import { removeTempDatabases, tempDatabasePath } from "../../helpers/schema.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";
import { StubLlm } from "../../helpers/stub_llm.js";

const DAY_MS = 86_400_000;
const START = Date.UTC(2026, 0, 1);
const llmForJob = () =>
	new StubLlm([
		{
			text: "Platform",
			category: "skills",
			priority: "must",
			verdict: "no_evidence",
			claim_ids: [],
		},
	]);

let server: TestServer | undefined;
afterEach(() => {
	server?.close();
	server = undefined;
	removeTempDatabases();
	vi.restoreAllMocks();
});

async function submitted(page: Pick<TestServer, "rawFetch">, fields = { text: JOB }) {
	const response = await submit(page, fields);
	expect(response.status).toBe(202);
	return ((await response.json()) as { id: string }).id;
}

it("erases failed and interrupted submissions while keeping their errors", async () => {
	const llm = llmForJob();
	llm.isJob = false;
	server = await buildTestServer({ llm });
	const failed = await submitted(server);
	const outcome = await finished(server, failed);
	const interrupted = server.matches.create(JOB, { kind: "text" });
	const source = server.db.prepare("SELECT public_id FROM match_sources WHERE match_id = ?");
	expect(source.get(interrupted)).toBeDefined();
	expect(server.matches.failInterrupted()).toBe(1);
	const record = server.db.prepare(
		"SELECT status, job_text, error FROM matches WHERE match_id = ?",
	);
	expect(record.get(failed)).toEqual({ status: "failed", job_text: "", error: outcome.error });
	expect(outcome.error).toEqual(expect.any(String));
	expect(record.get(interrupted)).toEqual({
		status: "failed",
		job_text: "",
		error: expect.stringContaining("interrupted"),
	});
	expect(source.get(failed), "an evaluation failure drops its source").toBeUndefined();
	expect(source.get(interrupted), "an interrupted evaluation drops its source").toBeUndefined();
});

it("publishes the text evaluated from a PDF and retains no copy of the file", async () => {
	server = await buildTestServer({ llm: llmForJob() });
	const response = await submit(server, { pdf: JOB });
	expect(response.status).toBe(202);
	const { id } = (await response.json()) as { id: string };
	expect((await finished(server, id)).status).toBe("done");
	const row = server.db
		.prepare("SELECT public_id FROM match_sources WHERE match_id = ?")
		.get(id) as {
		public_id: string;
	};
	const publicPath = `/api/highscores/${row.public_id}`;
	const entry = await server.rawFetch(publicPath);
	expect(entry.status).toBe(200);
	expect(await entry.json()).toMatchObject({
		source: { kind: "pdf", url: null, text: JOB.trim() },
	});
	expect((await server.rawFetch(`${publicPath}/pdf`)).status).toBe(404);
	expect(server.db.pragma("table_info(match_sources)")).not.toContainEqual(
		expect.objectContaining({ name: "pdf" }),
	);
});

it("hides a 91-day-old submission from every route before pruning it, and keeps a younger one", async () => {
	let now = START;
	const llm = llmForJob();
	server = await buildTestServer({ llm, now: () => now, env: { MATCH_RETENTION_DAYS: "90" } });
	const old = await submitted(server);
	expect((await finished(server, old)).status).toBe("done");
	const [{ id: publicId }] = (await (await server.rawFetch("/api/highscores")).json()) as [
		{
			id: string;
		},
	];
	now += 91 * DAY_MS;
	expect((await server.rawFetch(`/api/highscores/${publicId}`)).status).toBe(404);
	expect((await server.rawFetch(`/api/match/${old}`)).status).toBe(404);
	expect((await server.rawFetch(`/api/match/${old}/questions`, { method: "POST" })).status).toBe(
		404,
	);
	expect(await (await server.rawFetch("/api/highscores")).json()).toEqual([]);

	const record = server.db.prepare("SELECT 1 FROM matches WHERE match_id = ?");
	const source = server.db.prepare("SELECT 1 FROM match_sources WHERE match_id = ?");
	expect(record.get(old)).toBeDefined();
	server.matches.prune();
	expect(record.get(old)).toBeUndefined();
	expect(source.get(old)).toBeUndefined();

	const younger = await submitted(server);
	const laterExpired = await submitted(server);
	server.db
		.prepare("UPDATE matches SET created_at = ? WHERE match_id = ?")
		.run(new Date(now - 3 * DAY_MS).toISOString(), laterExpired);
	now += 89 * DAY_MS;
	await submitted(server);
	expect(record.get(younger)).toBeDefined();
	expect(source.get(younger)).toBeDefined();
	expect(record.get(laterExpired)).toBeUndefined();
	expect(source.get(laterExpired)).toBeUndefined();
	expect(() => loadConfig({ MATCH_RETENTION_DAYS: "0" })).toThrow("MATCH_RETENTION_DAYS");
});

it("refuses new writes at the ceiling, keeps serving reads and reuses pages from a removal", async () => {
	const llm = llmForJob();
	server = await buildTestServer({ llm, env: { MATCH_MAX_DB_MB: "1", IP_MATCHES_PER_DAY: "100" } });
	const text = JOB + "Platform operations. ".repeat(3000).slice(0, 59_000 - JOB.length);
	const ids: string[] = [];
	let refused: Response | undefined;
	for (let i = 0; i < 30; i++) {
		const response = await submit(server, { text });
		if (response.status !== 202) {
			refused = response;
			break;
		}
		const { id } = (await response.json()) as { id: string };
		expect((await finished(server, id)).status).toBe("done");
		ids.push(id);
	}
	expect(refused?.status).toBe(503);
	expect(await refused?.json()).toEqual({ error: "Assessments are not available right now." });
	expect((await server.rawFetch("/api/highscores")).status).toBe(200);
	const question = await server.rawFetch(`/api/match/${ids[0]}/questions`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ question: "Can I learn more?" }),
	});
	expect(question.status).toBe(503);
	expect(await question.json()).toEqual({ error: "Questions are not available right now." });
	expect(llm.prompts.chat).toHaveLength(0);
	server.matches.remove(ids[1]!);
	await finished(server, await submitted(server, { text }));
});

it("logs a failed evaluation write and keeps the process available", async () => {
	const llm = llmForJob();
	let release = () => {};
	const waiting = new Promise<void>((resolve) => {
		release = resolve;
	});
	const json = llm.json.bind(llm);
	vi.spyOn(llm, "json").mockImplementationOnce(async (req) => {
		await waiting;
		return json(req);
	});
	const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
	server = await buildTestServer({ llm });
	const id = await submitted(server);
	server.db.pragma("query_only = ON");
	release();
	await vi.waitFor(() =>
		expect(stderr).toHaveBeenCalledWith("match bookkeeping failed", expect.anything()),
	);
	expect(server.matches.get(id)?.status).toBe("running");
});

it("prunes at startup and daily without traffic, recovers after a failure and stops on close", async () => {
	let now = START;
	const config = loadConfig({ DB_PATH: tempDatabasePath(), SUBJECT: "alice@example.com" });
	const logLines: LogLine[] = [];
	const overrides = {
		now: () => now,
		dailyIntervalMs: 20,
		log: (line: LogLine) => logLines.push(line),
		llm: llmForJob(),
	};
	const first = composeApp(config, overrides);
	first.subjects.markVerified(config.subject, { challenge_method: "click_through_link" });
	const startupId = first.matches.create(JOB, { kind: "text" });
	first.close();
	now += 91 * DAY_MS;
	const running = composeApp(config, overrides);
	try {
		const record = running.db.prepare("SELECT 1 FROM matches WHERE match_id = ?");
		const source = running.db.prepare("SELECT 1 FROM match_sources WHERE match_id = ?");
		expect(record.get(startupId)).toBeUndefined();
		expect(source.get(startupId)).toBeUndefined();
		const page = {
			rawFetch: async (path: string, init?: RequestInit) => running.app.request(path, init),
		};
		const id = await submitted(page);
		expect((await finished(page, id)).status).toBe("done");
		expect(record.get(id)).toBeDefined();
		expect(source.get(id)).toBeDefined();
		now += 91 * DAY_MS;
		await vi.waitFor(() => {
			expect(record.get(id)).toBeUndefined();
			expect(source.get(id)).toBeUndefined();
		});

		const retry = await submitted(page);
		expect((await finished(page, retry)).status).toBe("done");
		running.db.pragma("query_only = ON");
		now += 91 * DAY_MS;
		await vi.waitFor(() =>
			expect(logLines).toContainEqual(expect.objectContaining({ event: "daily job failed" })),
		);
		expect(record.get(retry)).toBeDefined();
		running.db.pragma("query_only = OFF");
		await vi.waitFor(() => {
			expect(record.get(retry)).toBeUndefined();
			expect(source.get(retry)).toBeUndefined();
		});
	} finally {
		running.close();
	}
	const count = logLines.length;
	await new Promise((resolve) => setTimeout(resolve, 100));
	expect(logLines).toHaveLength(count);
});
