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
		const { challenge } = subjects.createChallenge("alice@example.com", "click_through_link");

		const first = subjects.consumeChallenge({ challenge });
		const second = subjects.consumeChallenge({ challenge });

		expect(first).toEqual({ email: "alice@example.com", method: "click_through_link" });
		expect(second).toBeUndefined();
		db.close();
	});

	it("returns undefined on the second consume via email+code", () => {
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		const { code } = subjects.createChallenge("alice@example.com", "code_return");
		expect(code).toBeDefined();

		const first = subjects.consumeChallenge({ email: "alice@example.com", code: code! });
		const second = subjects.consumeChallenge({ email: "alice@example.com", code: code! });

		expect(first?.email).toBe("alice@example.com");
		expect(second).toBeUndefined();
		db.close();
	});
});

describe("SubjectRepo.consumeChallenge — a code belongs to one address", () => {
	it("refuses the code of another address and leaves it usable for its own", () => {
		// WHY: a code proves control of the mailbox it was sent to, and of no other. A wrong guess
		// must not use it up either.
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		const { code } = subjects.createChallenge("alice@example.com", "code_return");

		expect(
			subjects.consumeChallenge({ email: "mallory@example.com", code: code! }),
		).toBeUndefined();
		expect(subjects.consumeChallenge({ email: "alice@example.com", code: code! })?.email).toBe(
			"alice@example.com",
		);
		db.close();
	});
});

describe("SubjectRepo challenges — only what was sent is accepted", () => {
	it("refuses a wrong code for the right address", () => {
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		subjects.createChallenge("alice@example.com", "code_return");

		// Codes are hexadecimal, so this one was never issued.
		expect(
			subjects.consumeChallenge({ email: "alice@example.com", code: "NOT-A-CODE" }),
		).toBeUndefined();
		db.close();
	});

	it("refuses a challenge token that was never issued", () => {
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		subjects.createChallenge("alice@example.com", "click_through_link");

		expect(subjects.consumeChallenge({ challenge: "never-issued" })).toBeUndefined();
		db.close();
	});

	it("creates no code for a click-through link", () => {
		// WHY: a code nobody is sent would be a second, unused way to pass the same challenge.
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);

		expect(
			subjects.createChallenge("alice@example.com", "click_through_link").code,
		).toBeUndefined();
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
