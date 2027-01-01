// A reader token is a credential. The database must hold only what cannot be used as one, and a
// token stops working exactly when it is revoked or runs out.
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
		const { token } = repo.issue({ expires_at: new Date(end).toISOString() });
		const clock = vi.spyOn(Date, "now");

		clock.mockReturnValue(end - 1);
		expect(repo.check(token).kind).toBe("valid");
		clock.mockReturnValue(end);
		expect(repo.check(token).kind).toBe("expired");
		db.close();
	});
});
