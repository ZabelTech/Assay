// Subject and endorsement challenges prove control of one mailbox, once: only the value that was
// sent is accepted, and a second consume returns undefined. These tests call the repository one
// after the other in one process, so they do not show what happens when two callers race.
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/storage/db.js";
import { SubjectRepo } from "../../../src/storage/subject.repo.js";

describe("SubjectRepo.consumeChallenge — single-use guarantee", () => {
	it("returns undefined on the second consume of the same challenge token", () => {
		// WHY: this is what makes the challenge a credential — the second click on
		// the magic link must not re-verify the subject.
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		const challenge = subjects.createChallenge("alice@example.com");

		const first = subjects.consumeChallenge(challenge);
		const second = subjects.consumeChallenge(challenge);

		expect(first).toEqual({ email: "alice@example.com" });
		expect(second).toBeUndefined();
		db.close();
	});
});

describe("SubjectRepo challenges — only what was sent is accepted", () => {
	it("refuses a challenge token that was never issued", () => {
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		subjects.createChallenge("alice@example.com");

		expect(subjects.consumeChallenge("never-issued")).toBeUndefined();
		db.close();
	});

	it("creates no code for a click-through link", () => {
		// WHY: a code nobody is sent would be a second, unused way to pass the same challenge.
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);

		subjects.createChallenge("alice@example.com");
		expect(db.prepare("SELECT method, code FROM subject_challenges").all()).toEqual([
			{ method: "click_through_link", code: null },
		]);
		db.close();
	});

	it("gives an endorsement link at least 128 random bits", () => {
		// WHY: whoever has the link can publish an endorsement in the endorser's name.
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		const { challenge } = subjects.createEndorsementChallenge({
			endorser_email: "bob@example.org",
			value: { summary: "invented" },
		});

		expect(challenge).toMatch(/^[A-Za-z0-9_-]{22,}$/);
		db.close();
	});
});

describe("SubjectRepo.deleteOldLinkRows", () => {
	it("keeps the row of a link for 24 hours plus 30 days, to the millisecond", () => {
		// WHY: the row holds an address that can belong to somebody else, so it has a last day.
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		const mailed = Date.parse("2030-01-01T00:00:00.000Z");
		const lastDay = mailed + 31 * 86_400_000;
		subjects.createChallenge("alice@example.com", mailed);
		const left = () => db.prepare("SELECT email FROM subject_challenges").all().length;

		subjects.deleteOldLinkRows(lastDay - 1);
		expect(left()).toBe(1);
		subjects.deleteOldLinkRows(lastDay);
		expect(left()).toBe(0);
		db.close();
	});
});

describe("SubjectRepo.isVerified", () => {
	it("answers for the asked address only", () => {
		// WHY: verifying one mailbox says nothing about another.
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		subjects.markVerified("alice@example.com", { challenge_method: "click_through_link" });

		expect(subjects.isVerified("alice@example.com")).toBe(true);
		expect(subjects.isVerified("mallory@example.com")).toBe(false);
		db.close();
	});
});

describe("SubjectRepo.consumeEndorsementChallenge — single-use guarantee", () => {
	it("returns undefined on the second consume of the same challenge", () => {
		// WHY: an endorsement is a per-endorser, per-payload credential. Replaying
		// the link must not produce duplicate email_attested claims.
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		const { challenge } = subjects.createEndorsementChallenge({
			endorser_email: "bob@acme.com",
			value: { summary: "alice shipped it" },
		});

		const first = subjects.consumeEndorsementChallenge(challenge);
		const second = subjects.consumeEndorsementChallenge(challenge);

		expect(first?.endorser_email).toBe("bob@acme.com");
		expect(second).toBeUndefined();
		db.close();
	});
});
