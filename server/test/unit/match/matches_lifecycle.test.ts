import { afterEach, expect, it, vi } from "vitest";
import type { MatchResult } from "../../../src/match/evaluate.js";
import { openDatabase } from "../../../src/storage/db.js";
import { MatchesRepo } from "../../../src/storage/matches.repo.js";
import { JOB, finished, submit } from "../../helpers/match.js";
import { applyThrough, databaseBefore } from "../../helpers/schema.js";
import { buildTestServer } from "../../helpers/server.js";
import { StubLlm } from "../../helpers/stub_llm.js";

afterEach(() => vi.restoreAllMocks());

const result: MatchResult = {
	title: "Engineer",
	company: null,
	overall: 50,
	summary: "invented",
	categories: [],
	requirements: [],
};

function pause() {
	let release = () => {};
	const waiting = new Promise<void>((resolve) => {
		release = resolve;
	});
	return { waiting, release };
}

it("removes only the named match and its source using either id, including entries without a source", () => {
	const db = openDatabase(":memory:");
	try {
		const repo = new MatchesRepo(db, {
			retentionDays: 90,
			maxDbBytes: 500 * 1024 ** 2,
			now: Date.now,
		});
		const ids = ["first", "second", "old"].map((job) => {
			const id = repo.create(job, { kind: "text" });
			repo.finish(id, result, []);
			return id;
		});
		const [first, second, old] = ids as [string, string, string];
		db.prepare("DELETE FROM match_sources WHERE match_id = ?").run(old);
		const publicMatch = db
			.prepare("SELECT public_id FROM match_sources WHERE match_id = ?")
			.get(second) as { public_id: string };

		repo.remove(first);
		expect(db.prepare("SELECT match_id FROM match_sources").all()).toEqual([{ match_id: second }]);
		expect(repo.getPublic(publicMatch.public_id)?.job_text).toBe("second");
		repo.remove(old);
		expect(db.prepare("SELECT match_id FROM matches").all()).toEqual([{ match_id: second }]);
		repo.remove(publicMatch.public_id);
		expect(db.prepare("SELECT match_id FROM matches").all()).toEqual([]);
		expect(db.prepare("SELECT match_id FROM match_sources").all()).toEqual([]);
		expect(() => repo.remove("missing")).toThrow("match missing not found");
	} finally {
		db.close();
	}
});

it("releases the assessment slot when a removed run finishes", async () => {
	const llm = new StubLlm([
		{
			text: "Platform",
			category: "skills",
			priority: "must",
			verdict: "no_evidence",
			claim_ids: [],
		},
	]);
	const firstRun = pause();
	const json = llm.json.bind(llm);
	vi.spyOn(llm, "json").mockImplementationOnce(async (req) => {
		await firstRun.waiting;
		return json(req);
	});
	const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
	const server = await buildTestServer({ llm });
	try {
		const first = await submit(server, { text: JOB });
		expect(first.status).toBe(202);
		const { id } = (await first.json()) as { id: string };
		server.matches.remove(id);
		firstRun.release();
		await vi.waitFor(() =>
			expect(server.logLines).toContainEqual(
				expect.objectContaining({ event: "assessment", status: "done" }),
			),
		);
		expect(server.db.prepare("SELECT 1 FROM matches WHERE match_id = ?").get(id)).toBeUndefined();
		expect(
			server.db.prepare("SELECT 1 FROM match_sources WHERE match_id = ?").get(id),
		).toBeUndefined();
		expect(stderr).not.toHaveBeenCalled();
		expect(() => server.matches.fail(id, "invented failure")).not.toThrow();

		// Fill every slot to catch a leak even if the next submission alone could still pass.
		const next = pause();
		vi.spyOn(llm, "json").mockImplementation(async (req) => {
			await next.waiting;
			return json(req);
		});
		const responses = await Promise.all(
			Array.from({ length: 3 }, () => submit(server, { text: JOB })),
		);
		next.release();
		for (const response of responses.filter((response) => response.status === 202)) {
			const { id } = (await response.json()) as { id: string };
			await finished(server, id);
		}
		expect(responses.map((response) => response.status)).toEqual([202, 202, 202]);
	} finally {
		firstRun.release();
		server.close();
	}
});

it("upgrades old rows by clearing failed submissions and dropping stored files while preserving finished text", () => {
	const cleanup = "match-failed-runs-keep-nothing";
	const dropPdf = "match-no-stored-file";
	const db = databaseBefore(cleanup);
	try {
		const putMatch = db.prepare(
			"INSERT INTO matches (match_id, created_at, status, job_text, error) VALUES (?, ?, ?, ?, ?)",
		);
		const created = "2026-01-01T00:00:00.000Z";
		putMatch.run("old-done", created, "done", "finished job", null);
		putMatch.run("old-failed", created, "failed", "failed job", "invented failure");
		const putSource = db.prepare(
			"INSERT INTO match_sources (match_id, public_id, kind, pdf) VALUES (?, ?, ?, ?)",
		);
		putSource.run("old-done", "public-done", "pdf", Buffer.alloc(300_000));
		putSource.run("old-failed", "public-failed", "text", null);
		const inUse = () =>
			(Number(db.pragma("page_count", { simple: true })) -
				Number(db.pragma("freelist_count", { simple: true }))) *
			Number(db.pragma("page_size", { simple: true }));
		const before = inUse();

		applyThrough(db, cleanup);
		expect(
			db.prepare("SELECT job_text, error FROM matches WHERE match_id = 'old-failed'").get(),
		).toEqual({ job_text: "", error: "invented failure" });
		expect(db.prepare("SELECT match_id FROM match_sources").all()).toEqual([
			{ match_id: "old-done" },
		]);
		applyThrough(db, dropPdf);
		expect(db.prepare("SELECT job_text FROM matches WHERE match_id = 'old-done'").get()).toEqual({
			job_text: "finished job",
		});
		expect(db.prepare("SELECT * FROM match_sources").all()).toEqual([
			{ match_id: "old-done", public_id: "public-done", kind: "pdf", url: null },
		]);
		expect(inUse()).toBeLessThanOrEqual(before - 295_000);
		expect(
			db
				.prepare("SELECT name FROM schema_migrations WHERE name IN (?, ?) ORDER BY name")
				.all(cleanup, dropPdf),
		).toEqual([{ name: cleanup }, { name: dropPdf }]);
	} finally {
		db.close();
	}
});
