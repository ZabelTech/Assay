// The parameters of the two claim lists (MCP tool list_claims, admin GET /admin/api/claims).
//
// WHY: storage compares timestamps as text. A reader who passes `since` with an offset, or a word that
// is no time at all, must get the claims changed since that moment or an error, never a silently
// wrong list. And a mistake in a parameter is the caller's mistake (400 / malformed_input), not a
// server fault (500).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Claim } from "../../src/domain/types.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";

const at = (claim_id: string, updated_at: string): Claim => ({
	claim_id,
	subject: "alice@example.com",
	type: "skill",
	value: { name: claim_id },
	attestation: { level: "self_attested" },
	visibility: "public",
	created_at: "2026-01-01T00:00:00Z",
	updated_at,
});

// Three moments around 2026-05-09T23:00:00Z, which is 2026-05-10T01:00:00+02:00.
const claims = [
	at("clm_before", "2026-05-10T00:30:00+02:00"), // 22:30 UTC on 9 May: later as text, earlier as a moment
	at("clm_after", "2026-05-09T23:30:00Z"),
	at("clm_next_day", "2026-05-10T08:00:00+02:00"), // 06:00 UTC on 10 May
];

describe("list_claims: since", () => {
	let s: TestServer;
	beforeEach(async () => {
		s = await buildTestServer({ claims });
	});
	afterEach(() => s.close());

	const list = (args: unknown) =>
		s.request({ method: "tools/call", params: { name: "list_claims", arguments: args } });
	const ids = async (args: unknown) =>
		((await list(args)).body.result.claims as Claim[]).map((c) => c.claim_id).sort();

	it("compares moments, not text: a since with an offset finds the claims changed after it", async () => {
		expect(await ids({ since: "2026-05-10T01:00:00+02:00" })).toEqual([
			"clm_after",
			"clm_next_day",
		]);
		expect(await ids({ since: "2026-05-09T23:00:00Z" })).toEqual(["clm_after", "clm_next_day"]);
	});

	it("accepts a date, as the spec types since as ISO 8601", async () => {
		// Guards the documented input: a rule that wants a full datetime would turn this call into an error.
		const all = ["clm_after", "clm_before", "clm_next_day"];
		expect(await ids({ since: "2026-05-09" })).toEqual(all);
		expect(await ids({ since: "2026-05-09T00:00:00Z" })).toEqual(all);
	});

	it("reads a date as midnight UTC of that day", async () => {
		expect(await ids({ since: "2026-05-10" })).toEqual(["clm_next_day"]);
		expect(await ids({ since: "2026-05-10T00:00:00Z" })).toEqual(["clm_next_day"]);
	});

	it.each(["banana", "2026-05-10T00:00:00", "10.05.2026", "2026-13-01", ""])(
		"refuses since=%j as malformed_input instead of answering a wrong list",
		async (since) => {
			const res = await list({ since });
			expect(res.body.error?.data?.symbol).toBe("malformed_input");
			expect(res.body.error?.code).toBe(-32008);
		},
	);

	// The MCP door may report any fault as malformed_input, not only a typed error.
	// So the rows above cannot tell the typed error from a validator error that escaped. These can.
	it.each(["banana", "2026-05-10T00:00:00", ""])(
		"ClaimsRepo.list refuses since=%j with the typed error",
		(since) => {
			expect(() => s.claims.list({ since })).toThrow(
				expect.objectContaining({ symbol: "malformed_input" }),
			);
		},
	);
});

describe("GET /admin/api/claims: limit and cursor", () => {
	let s: TestServer;
	beforeEach(async () => {
		s = await buildTestServer({ claims });
	});
	afterEach(() => s.close());

	const get = (query: string) => s.adminFetch(`/admin/api/claims?${query}`);

	it("returns that many claims for a whole number", async () => {
		const res = await get("limit=2");
		expect(res.status).toBe(200);
		expect(((await res.json()) as { claims: Claim[] }).claims).toHaveLength(2);
	});

	it.each(["limit=1.5", "limit=abc", "limit=0", "limit=-1", "cursor=xx"])(
		"answers 400 malformed_input for %s",
		async (query) => {
			const res = await get(query);
			expect(res.status).toBe(400);
			const body = (await res.json()) as { error: { data?: { symbol?: string } } };
			expect(body.error.data?.symbol).toBe("malformed_input");
		},
	);
});
