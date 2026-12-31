// The identity resource is a read path for permissioned data like the three tools.
// WHY: spec section 9.4 says that access to permissioned data MUST be logged, and the rate limit exists
// so that nobody can read claim data without bound. The identity resource returned permissioned data
// without a row and without a limit, and answered "your input was wrong" when the claim was hidden.
// The second block pins that a client can build a call from what tools/list advertises.
import { afterEach, describe, expect, it } from "vitest";
import { defaultClaims, identityClaim } from "../fixtures/claims.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";

let server: TestServer;
afterEach(() => server.close());

const readIdentity = (token?: string, id: string | number = 1) =>
	server.request({ method: "resources/read", params: { uri: "cairn://identity" }, token, id });
const hidden = [{ ...identityClaim, visibility: "permissioned" as const }];

describe("section 9.4 and 12: the identity read is recorded and limited", () => {
	it("records a token holder's read of the identity resource", async () => {
		server = await buildTestServer({ claims: hidden });
		const { token, token_id } = server.issueToken({ audience_hint: "Acme", purpose: "Eng role" });
		const res = await readIdentity(token, "client-chosen-id");
		expect(JSON.parse(res.body.result.contents[0].text).claim_id).toBe(identityClaim.claim_id);
		const rows = server.audit.list();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			token_id,
			audience_hint: "Acme",
			purpose: "Eng role",
			tool: "resource:identity",
			claim_ids_returned: [identityClaim.claim_id],
		});
		// The id is made by the server, not taken from the caller.
		expect(rows[0]?.request_id).toBeTruthy();
		expect(rows[0]?.request_id).not.toBe("client-chosen-id");
	});

	it("writes no row for a read without a token", async () => {
		// WHY: rows without a token would let anybody fill the audit log.
		server = await buildTestServer({ claims: defaultClaims });
		expect((await readIdentity()).body.result.contents).toHaveLength(1);
		expect(server.audit.list()).toHaveLength(0);
	});

	it("tells a hidden identity claim from a missing one, and records neither", async () => {
		// WHY: the same pair of answers as get_claim (section 10.4).
		server = await buildTestServer({ claims: hidden });
		expect((await readIdentity()).body.error).toMatchObject({ code: -32005, data: { symbol: "claim_not_visible" } });
		expect(server.audit.list()).toHaveLength(0);
		server.close();
		server = await buildTestServer({ claims: [] });
		const { token } = server.issueToken();
		expect((await readIdentity(token)).body.error).toMatchObject({ code: -32006, data: { symbol: "claim_not_found" } });
		expect(server.audit.list()).toHaveLength(0);
	});

	it("limits the identity read like a tool call", async () => {
		// WHY: a token holder could read the permissioned identity claim without bound, and every read
		// now writes an audit row, so an unlimited read would also be an unlimited write.
		server = await buildTestServer({ claims: hidden, rateLimit: { window_ms: 60_000, max: 3 } });
		const { token } = server.issueToken();
		for (let i = 0; i < 3; i++) expect((await readIdentity(token)).body.error, `read ${i + 1}`).toBeUndefined();
		const fourth = await readIdentity(token);
		expect(fourth.body.error).toMatchObject({ code: -32009, data: { symbol: "rate_limited" } });
		expect(fourth.body.error.data.retry_after_seconds).toBeGreaterThan(0);
		// A refused read returns nothing and is not recorded as a read.
		expect(server.audit.list().filter((row) => row.tool === "resource:identity")).toHaveLength(3);
		// One budget for both kinds of read: a tool call of the same token is refused as well.
		const tool = await server.request({
			method: "tools/call",
			params: { name: "query_career", arguments: { information_needed: "x" } },
			token,
		});
		expect(tool.body.error).toMatchObject({ code: -32009 });
	});

	it("limits the identity read of a caller without a token by its address", async () => {
		server = await buildTestServer({ claims: defaultClaims, rateLimit: { window_ms: 60_000, max: 3 } });
		for (let i = 0; i < 3; i++) expect((await readIdentity()).body.error, `read ${i + 1}`).toBeUndefined();
		expect((await readIdentity()).body.error).toMatchObject({ code: -32009, data: { symbol: "rate_limited" } });
		// Another caller, known by its token, still has its own budget.
		const { token } = server.issueToken();
		expect((await readIdentity(token)).body.error).toBeUndefined();
	});
});

describe("tools/list advertises what the handlers enforce", () => {
	const schemaOf = async (tool: string) => {
		const listed = await server.request({ method: "tools/list" });
		const found = (listed.body.result.tools as { name: string; inputSchema: { properties: Record<string, Record<string, unknown>> } }[]).find(
			(t) => t.name === tool,
		);
		return found?.inputSchema.properties ?? {};
	};
	const call = (name: string, args: unknown) => server.request({ method: "tools/call", params: { name, arguments: args } });

	it("enforces the list_claims limit that tools/list advertises", async () => {
		// WHY: the schema said "number" without bounds while the handler wanted an integer from 1 to 500.
		server = await buildTestServer({ claims: defaultClaims });
		const limit = (await schemaOf("list_claims")).limit as { type: string; minimum: number; maximum: number };
		expect(limit.type).toBe("integer");
		for (const bad of [limit.minimum - 1, limit.maximum + 1, 1.5]) {
			expect((await call("list_claims", { limit: bad })).body.error?.data?.symbol, String(bad)).toBe("malformed_input");
		}
		for (const good of [limit.minimum, limit.maximum]) {
			expect((await call("list_claims", { limit: good })).body.error, String(good)).toBeUndefined();
		}
	});

	it("enforces the get_claim id length that tools/list advertises", async () => {
		// WHY: the handler refuses an empty id; the schema allowed it.
		server = await buildTestServer({ claims: defaultClaims });
		const claimId = (await schemaOf("get_claim")).claim_id as { type: string; minLength: number };
		expect(claimId.type).toBe("string");
		expect(claimId.minLength).toBe(1);
		const tooShort = "x".repeat(claimId.minLength - 1);
		expect((await call("get_claim", { claim_id: tooShort })).body.error?.data?.symbol).toBe("malformed_input");
		// An id of the shortest advertised length passes the input check: the answer is "no such claim".
		expect((await call("get_claim", { claim_id: "x".repeat(claimId.minLength) })).body.error?.data?.symbol).toBe("claim_not_found");
	});
});
