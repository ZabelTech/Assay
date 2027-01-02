// A reader token is a credential. The database must hold only what cannot be used as one, and a
// token stops working exactly when it is revoked or runs out.
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../../src/storage/db.js";
import { TokensRepo } from "../../../src/storage/tokens.repo.js";

describe("reader tokens at rest", () => {
	it("stores a SHA-256 hash and the token text in no column", () => {
		// WHY: a copy of the database file, or a backup, must not hand out working share links.
		const db = openDatabase(":memory:");
		const repo = new TokensRepo(db);
		const { token } = repo.issue({ expires_at: new Date(Date.now() + 86_400_000).toISOString() });

		const rows = db.prepare("SELECT * FROM tokens").all() as Record<string, unknown>[];
		expect(rows).toHaveLength(1);
		expect(rows[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/);
		for (const value of Object.values(rows[0] ?? {})) expect(value).not.toBe(token);
		// The stored form still finds the token again.
		expect(repo.check(token).kind).toBe("valid");
		db.close();
	});
});

describe("an unknown reader token", () => {
	it("is invalid although other tokens are stored", () => {
		// WHY: only the very token that was issued opens anything.
		const db = openDatabase(":memory:");
		const repo = new TokensRepo(db);
		repo.issue({ expires_at: new Date(Date.now() + 86_400_000).toISOString() });
		const row = db.prepare("SELECT token_hash FROM tokens").get() as { token_hash: string };
		// One guess whose hash sorts below the stored one and one whose hash sorts above it.
		const guesses = Array.from({ length: 10_000 }, (_, i) => `invented-guess-${i}`);
		const hash = (guess: string) => createHash("sha256").update(guess).digest("hex");
		const below = guesses.find((g) => hash(g) < row.token_hash);
		const above = guesses.find((g) => hash(g) > row.token_hash);

		for (const guess of [below, above]) {
			if (guess !== undefined) expect(repo.check(guess).kind).toBe("invalid");
		}
		db.close();
	});
});

describe("revoking a reader token", () => {
	it("ends that token and no other", () => {
		// WHY: the candidate withdraws one share link. The other readers keep theirs.
		const db = openDatabase(":memory:");
		const repo = new TokensRepo(db);
		const expires_at = new Date(Date.now() + 86_400_000).toISOString();
		// Ids are random. Revoking the one that sorts in the middle leaves a neighbour on each side.
		const [before, target, after] = [1, 2, 3]
			.map(() => repo.issue({ expires_at }))
			.sort((a, b) => (a.token_id < b.token_id ? -1 : 1));

		repo.revoke(target!.token_id);

		expect(repo.check(target!.token).kind).toBe("revoked");
		expect(repo.check(before!.token).kind).toBe("valid");
		expect(repo.check(after!.token).kind).toBe("valid");
		db.close();
	});

	it("is reported as revoked also after the token has run out", () => {
		// WHY: that the candidate withdrew it says more than that its time is over.
		const db = openDatabase(":memory:");
		const repo = new TokensRepo(db);
		const { token, token_id } = repo.issue({ expires_at: "2020-01-01T00:00:00.000Z" });

		repo.revoke(token_id);

		expect(repo.check(token).kind).toBe("revoked");
		db.close();
	});
});

describe("the end of a reader token", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("is expired from the instant of expires_at on, and valid just before it", () => {
		// WHY: expires_at is the first moment without access, not the last one with it.
		const db = openDatabase(":memory:");
		const repo = new TokensRepo(db);
		const end = Date.parse("2030-01-01T00:00:00.000Z");
		const { token } = repo.issue({ expires_at: new Date(end).toISOString() }, end - 86_400_000);
		const clock = vi.spyOn(Date, "now");

		clock.mockReturnValue(end - 1);
		expect(repo.check(token).kind).toBe("valid");
		clock.mockReturnValue(end);
		expect(repo.check(token).kind).toBe("expired");
		db.close();
	});
});
