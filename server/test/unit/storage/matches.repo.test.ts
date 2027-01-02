// Rules of the match table that no route shows: the id of a conversation cannot be guessed, a
// submission is stored whole or not at all, an unfinished assessment is never public, and a run that
// a restart cut off is closed, not left running for ever.
import { describe, expect, it } from "vitest";
import type { MatchResult } from "../../../src/match/evaluate.js";
import { openDatabase } from "../../../src/storage/db.js";
import { MatchesRepo } from "../../../src/storage/matches.repo.js";

const options = { retentionDays: 90, maxDbBytes: 500 * 1024 ** 2, now: Date.now };

const result: MatchResult = {
	title: "Engineer",
	company: null,
	overall: 50,
	summary: "invented",
	categories: [],
	requirements: [],
};

function publicIdOf(db: ReturnType<typeof openDatabase>, match_id: string): string {
	const row = db.prepare("SELECT public_id FROM match_sources WHERE match_id = ?").get(match_id);
	return (row as { public_id: string }).public_id;
}

describe("MatchesRepo.create", () => {
	it("gives each conversation an id of at least 128 random bits", () => {
		// WHY: the id is the only credential for the recruiter's conversation.
		const db = openDatabase(":memory:");
		const repo = new MatchesRepo(db, options);
		const first = repo.create("job text one", { kind: "text" });
		const second = repo.create("job text two", { kind: "text" });

		expect(first).toMatch(/^[0-9a-f]{32,}$/);
		expect(second).not.toBe(first);
		// The public id is a second random id: it must not lead back to the conversation.
		expect(publicIdOf(db, first)).toMatch(/^[0-9a-f]{32,}$/);
		expect(publicIdOf(db, first)).not.toBe(first);
		db.close();
	});

	it("keeps no row of a submission whose second insert fails", () => {
		// WHY: half a submission is a stranger's job text that no source row accounts for, left
		// "running" although nobody was given its id.
		const db = openDatabase(":memory:");
		const repo = new MatchesRepo(db, options);
		db.exec(
			"CREATE TRIGGER refuse_source BEFORE INSERT ON match_sources BEGIN SELECT RAISE(ABORT, 'invented failure'); END",
		);

		expect(() => repo.create("job text", { kind: "text" })).toThrow("invented failure");
		expect(db.prepare("SELECT COUNT(*) AS n FROM matches").get()).toEqual({ n: 0 });
		db.close();
	});
});

describe("MatchesRepo.getPublic", () => {
	it("opens a finished assessment and nothing else", () => {
		// WHY: the public id is linked from the highscore; a running or failed run has no result
		// the candidate would want shown, and its job text is a stranger's upload.
		const db = openDatabase(":memory:");
		const repo = new MatchesRepo(db, options);
		const running = repo.create("job text one", { kind: "text" });
		const failed = repo.create("job text two", { kind: "text" });
		const done = repo.create("job text three", { kind: "text" });
		const failedPublicId = publicIdOf(db, failed);
		repo.fail(failed, "invented failure");
		repo.finish(done, result, []);

		expect(repo.getPublic(publicIdOf(db, running))).toBeUndefined();
		expect(repo.getPublic(failedPublicId)).toBeUndefined();
		expect(repo.getPublic(publicIdOf(db, done))?.job_text).toBe("job text three");
		db.close();
	});
});

describe("MatchesRepo.failInterrupted", () => {
	it("closes every running assessment and leaves finished ones alone", () => {
		// WHY: assessments run in the server process. After a restart nobody finishes them, and
		// the page would poll a running entry for ever.
		const db = openDatabase(":memory:");
		const repo = new MatchesRepo(db, options);
		const running = repo.create("job text one", { kind: "text" });
		const done = repo.create("job text two", { kind: "text" });
		repo.finish(done, result, []);

		repo.failInterrupted();

		expect(repo.get(running)?.status).toBe("failed");
		expect(repo.get(running)?.error).toMatch(/interrupted/);
		expect(repo.get(done)?.status).toBe("done");
		expect(repo.get(done)?.error).toBeNull();
		db.close();
	});

	it("keeps the reason of a run that had already failed", () => {
		// WHY: a restart must not replace what the recruiter was told before it.
		const db = openDatabase(":memory:");
		const repo = new MatchesRepo(db, options);
		const failed = repo.create("job text", { kind: "text" });
		repo.fail(failed, "invented failure");

		repo.failInterrupted();

		expect(repo.get(failed)?.error).toBe("invented failure");
		db.close();
	});
});

describe("MatchesRepo by id", () => {
	it("reads and changes the named match and no other", () => {
		// WHY: each id is one recruiter's conversation. Nobody else's may change or be shown.
		const db = openDatabase(":memory:");
		const repo = new MatchesRepo(db, options);
		// Ids are random. Acting on the one that sorts in the middle leaves a neighbour on each side.
		const [before, target, after] = ["one", "two", "three"]
			.map((job_text) => repo.create(job_text, { kind: "text" }))
			.sort();
		const others = () => [repo.get(before!), repo.get(after!)];
		const untouched = others();
		// Match ids are hexadecimal, so this one sorts below all of them and belongs to none.
		expect(repo.get("-")).toBeUndefined();

		repo.addExchange(target!, "invented question", "invented answer", []);
		expect(repo.get(target!)?.messages).toHaveLength(2);
		repo.finish(target!, result, []);
		expect(repo.get(target!)?.status).toBe("done");
		repo.fail(target!, "invented failure");
		expect(repo.get(target!)?.status).toBe("failed");

		expect(others()).toEqual(untouched);
		db.close();
	});
});

describe("MatchesRepo.published", () => {
	it("lists the later of two matches of the same instant first", () => {
		// WHY: of a job submitted twice the highscore keeps the first entry it reads, which has to
		// be the newer assessment even when both carry the same time.
		const db = openDatabase(":memory:");
		const repo = new MatchesRepo(db, options);
		const first = repo.create("job text", { kind: "text" });
		const second = repo.create("job text", { kind: "text" });
		repo.finish(first, { ...result, overall: 10 }, []);
		repo.finish(second, { ...result, overall: 20 }, []);
		db.prepare("UPDATE matches SET created_at = ?").run(new Date(options.now()).toISOString());

		expect(repo.published().map((r) => r.score)).toEqual([20, 10]);
		db.close();
	});
});
