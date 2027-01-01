// Two changes to one claim that arrive together must both take effect.
//
// WHY: the candidate sets a claim to private while another change to the same claim is on its way.
// If the handler writes back a claim it read before its own body arrived, the later write silently
// undoes the earlier one, and "private" becomes "public" again with two success answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import { emailAttestedEndorsement } from "../../fixtures/claims.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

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

describe("PUT /admin/api/claims/:id under concurrent requests", () => {
	let s: TestServer;
	beforeEach(async () => {
		s = await buildTestServer({ claims: [claim] });
	});
	afterEach(() => {
		vi.restoreAllMocks();
		s.close();
	});

	const put = (body: unknown) =>
		s.adminFetch("/admin/api/claims/clm_shared", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});

	it("keeps both changes", async () => {
		const answers = await Promise.all([
			put({ visibility: "private" }),
			put({ value: { name: "Go", level: "advanced" } }),
		]);
		expect(answers.map((r) => r.status)).toEqual([200, 200]);
		const stored = s.claims.get("clm_shared");
		expect(stored?.visibility).toBe("private");
		expect(stored?.value).toEqual({ name: "Go", level: "advanced" });
	});

	it("keeps both changes in either order of arrival", async () => {
		await Promise.all([
			put({ value: { name: "Go", level: "advanced" } }),
			put({ visibility: "private" }),
		]);
		const stored = s.claims.get("clm_shared");
		expect(stored?.visibility).toBe("private");
		expect(stored?.value).toEqual({ name: "Go", level: "advanced" });
	});

	it("changes a claim through ClaimsRepo.update", async () => {
		// WHY: only update() holds the write lock from its read to its write. A handler that reads the
		// claim after its body and then inserts passes the two cases above, because inside one process
		// nothing can run in between. The CLI is a second process, and against it only update() helps.
		// The spy sits on the repository object the route uses; it replaces no module.
		const update = vi.spyOn(s.claims, "update");
		expect((await put({ visibility: "private" })).status).toBe(200);
		expect(update).toHaveBeenCalledTimes(1);
		expect(s.claims.get("clm_shared")?.visibility).toBe("private");
	});

	it("answers 404 for an unknown id even when the body is not JSON", async () => {
		// Guards the order: the claim is looked up before the body is read, so an unknown id costs no body.
		const res = await s.adminFetch("/admin/api/claims/clm_none", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: "{",
		});
		expect(res.status).toBe(404);
	});
});

describe("ClaimsRepo.update", () => {
	let s: TestServer;
	beforeEach(async () => {
		s = await buildTestServer({ claims: [claim] });
	});
	afterEach(() => s.close());

	it("hands the stored claim to the change and writes the result through the validator", () => {
		const out = s.claims.update("clm_shared", (c) => ({ ...c, visibility: "private" }));
		expect(out?.visibility).toBe("private");
		expect(s.claims.get("clm_shared")?.visibility).toBe("private");
		expect(() =>
			s.claims.update("clm_shared", (c) => ({ ...c, visibility: "Private" as never })),
		).toThrow();
		expect(s.claims.get("clm_shared")?.visibility).toBe("private");
	});

	it("keeps the value an endorser attested, and lets the rest change", () => {
		// WHY: payload_hash covers the value. A changed value under an old hash is a forged endorsement.
		s.claims.insert({
			...emailAttestedEndorsement,
			claim_id: "clm_endorsed",
			subject: "alice@example.com",
		});
		const before = s.claims.get("clm_endorsed");
		expect(() =>
			s.claims.update("clm_endorsed", (c) => ({ ...c, value: { ...c.value, summary: "forged" } })),
		).toThrow(expect.objectContaining({ symbol: "immutable_field" }));
		expect(s.claims.get("clm_endorsed")).toEqual(before);
		expect(
			s.claims.update("clm_endorsed", (c) => ({ ...c, visibility: "public" }))?.visibility,
		).toBe("public");
	});

	it("answers undefined for a claim that does not exist and writes nothing", () => {
		expect(s.claims.update("clm_nope", (c) => c)).toBeUndefined();
		expect(s.claims.list()).toHaveLength(1);
	});

	it("cannot move a claim to another id", () => {
		s.claims.update("clm_shared", (c) => ({ ...c, claim_id: "clm_other" }));
		expect(s.claims.list().map((c) => c.claim_id)).toEqual(["clm_shared"]);
	});
});
