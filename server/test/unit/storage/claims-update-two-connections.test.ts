// ClaimsRepo.update against a second connection, which is what the CLI is to a running server.
//
// WHY: the server and the CLI are two processes on one database file. update() reads a claim and
// writes it back. If it does not take the write lock before it reads, the other process can write
// in between, and update() then fails after the caller's change was already computed.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import { ClaimsRepo } from "../../../src/storage/claims.repo.js";
import { openDatabase } from "../../../src/storage/db.js";

const dir = mkdtempSync(join(tmpdir(), "assay-claims-update-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const claim: Claim = {
	claim_id: "clm_shared",
	subject: "alice@example.com",
	type: "skill",
	value: { name: "Go" },
	attestation: { level: "self_attested" },
	visibility: "public",
	created_at: "2026-01-01T00:00:00Z",
	updated_at: "2026-01-01T00:00:00Z",
};

describe("ClaimsRepo.update with a second connection on the same file", () => {
	it("holds the write lock from before its read, so the other writer waits instead of slipping in", () => {
		const path = join(dir, "two.db");
		const server = openDatabase(path);
		const cli = openDatabase(path);
		try {
			cli.pragma("busy_timeout = 0"); // fail at once instead of waiting 5 seconds
			const serverClaims = new ClaimsRepo(server);
			const cliClaims = new ClaimsRepo(cli);
			serverClaims.insert(claim);

			let otherWrite = "not tried";
			const out = serverClaims.update("clm_shared", (existing) => {
				try {
					cliClaims.insert({ ...claim, visibility: "private" });
					otherWrite = "written";
				} catch (err) {
					otherWrite = (err as { code?: string }).code ?? String(err);
				}
				return { ...existing, value: { name: "Go", level: "advanced" } };
			});

			expect(otherWrite).toBe("SQLITE_BUSY");
			expect(out?.value).toEqual({ name: "Go", level: "advanced" });
			expect(cliClaims.get("clm_shared")?.value).toEqual({ name: "Go", level: "advanced" });
		} finally {
			server.close();
			cli.close();
		}
	});
});
