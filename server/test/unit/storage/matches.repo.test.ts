// Rules of the match table that no route shows: the id of a conversation cannot be guessed, a
// submission is stored whole or not at all, an unfinished assessment is never public, and a run that
// a restart cut off is closed, not left running for ever.
import { describe, expect, it } from "vitest";
import type { MatchResult } from "../../../src/match/evaluate.js";
import { openDatabase } from "../../../src/storage/db.js";
import { MatchesRepo } from "../../../src/storage/matches.repo.js";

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
		const repo = new MatchesRepo(db);
		const first = repo.create("job text one", { kind: "text" });
		const second = repo.create("job text two", { kind: "text" });

		expect(first).toMatch(/^[0-9a-f]{32,}$/);
		expect(second).not.toBe(first);
		db.close();
	});

	it("keeps no row of a submission whose second insert fails", () => {
		// WHY: half a submission is a stranger's job text that no source row accounts for, left
		// "running" although nobody was given its id.
		const db = openDatabase(":memory:");
		const repo = new MatchesRepo(db);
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
		const repo = new MatchesRepo(db);
		const running = repo.create("job text one", { kind: "text" });
		const failed = repo.create("job text two", { kind: "text" });
		const done = repo.create("job text three", { kind: "text" });
		repo.fail(failed, "invented failure");
		repo.finish(done, result);

		expect(repo.getPublic(publicIdOf(db, running))).toBeUndefined();
		expect(repo.getPublic(publicIdOf(db, failed))).toBeUndefined();
		expect(repo.getPublic(publicIdOf(db, done))?.job_text).toBe("job text three");
		db.close();
	});
});

describe("MatchesRepo.failInterrupted", () => {
	it("closes every running assessment and leaves finished ones alone", () => {
		// WHY: assessments run in the server process. After a restart nobody finishes them, and
		// the page would poll a running entry for ever.
		const db = openDatabase(":memory:");
		const repo = new MatchesRepo(db);
		const running = repo.create("job text one", { kind: "text" });
		const done = repo.create("job text two", { kind: "text" });
		repo.finish(done, result);

		repo.failInterrupted();

		expect(repo.get(running)?.status).toBe("failed");
		expect(repo.get(running)?.error).toMatch(/interrupted/);
		expect(repo.get(done)?.status).toBe("done");
		expect(repo.get(done)?.error).toBeNull();
		db.close();
	});
});
