// A reader token is a credential. The database must hold only what cannot be used as one.
import { describe, expect, it } from "vitest";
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
