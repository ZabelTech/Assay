// §10 — tools/list and resources/list MUST return the complete set regardless of auth state.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultClaims } from "../fixtures/claims.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";

describe("§10 tools/list and resources/list discovery", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({});
	});
	afterEach(() => server.close());

	it("tools/list returns all three required tools to an anonymous client", async () => {
		const res = await server.request({ method: "tools/list" });
		const names = (res.body.result?.tools ?? []).map((t: any) => t.name).sort();
		expect(names).toEqual(["get_claim", "list_claims", "query_career"]);
	});

	it("tools/list returns the same list to an authenticated client", async () => {
		// WHY: §10 — "The presence of permissioned tools is not hidden information; their contents are."
		// Permissions are enforced at call time, not at discovery time.
		const { token } = server.issueToken();
		const anon = await server.request({ method: "tools/list" });
		const authed = await server.request({ method: "tools/list", token });
		expect(authed.body.result?.tools).toEqual(anon.body.result?.tools);
	});

	it("resources/list returns all three required resources to anonymous clients", async () => {
		const res = await server.request({ method: "resources/list" });
		const uris = (res.body.result?.resources ?? []).map((r: any) => r.name).sort();
		expect(uris).toEqual(["identity", "schema", "server_info"]);
	});

	it("resources/list returns the same list authenticated", async () => {
		const { token } = server.issueToken();
		const anon = await server.request({ method: "resources/list" });
		const authed = await server.request({ method: "resources/list", token });
		expect(authed.body.result?.resources).toEqual(anon.body.result?.resources);
	});
});

// WHY: a client builds its call from what tools/list advertises. The bounds are read from there, so a
// case fails when either side changes alone.
describe("tools/list advertises what the handlers enforce", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ claims: defaultClaims });
	});
	afterEach(() => server.close());

	const schemaOf = async (tool: string) => {
		const listed = await server.request({ method: "tools/list" });
		const found = (
			listed.body.result.tools as {
				name: string;
				inputSchema: { properties: Record<string, Record<string, unknown>> };
			}[]
		).find((t) => t.name === tool);
		return found?.inputSchema.properties ?? {};
	};
	const call = (name: string, args: unknown) =>
		server.request({ method: "tools/call", params: { name, arguments: args } });

	it("enforces the list_claims limit that tools/list advertises", async () => {
		// WHY: the schema said "number" without bounds while the handler wanted an integer from 1 to 500.
		const limit = (await schemaOf("list_claims")).limit as {
			type: string;
			minimum: number;
			maximum: number;
		};
		expect(limit.type).toBe("integer");
		for (const bad of [limit.minimum - 1, limit.maximum + 1, 1.5]) {
			expect(
				(await call("list_claims", { limit: bad })).body.error?.data?.symbol,
				String(bad),
			).toBe("malformed_input");
		}
		for (const good of [limit.minimum, limit.maximum]) {
			expect((await call("list_claims", { limit: good })).body.error, String(good)).toBeUndefined();
		}
		// A missing bound would pass the loops above.
		expect(limit).toMatchObject({ minimum: 1, maximum: 500 });
	});

	it("enforces the get_claim id length that tools/list advertises", async () => {
		// WHY: the handler refuses an empty id; the schema allowed it.
		const claimId = (await schemaOf("get_claim")).claim_id as { type: string; minLength: number };
		expect(claimId.type).toBe("string");
		expect(claimId.minLength).toBe(1);
		const tooShort = "x".repeat(claimId.minLength - 1);
		expect((await call("get_claim", { claim_id: tooShort })).body.error?.data?.symbol).toBe(
			"malformed_input",
		);
		// An id of the shortest advertised length passes the input check: the answer is "no such claim".
		expect(
			(await call("get_claim", { claim_id: "x".repeat(claimId.minLength) })).body.error?.data
				?.symbol,
		).toBe("claim_not_found");
	});
});
