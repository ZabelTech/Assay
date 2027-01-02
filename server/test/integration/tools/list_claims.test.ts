// §10.1.2 — list_claims: filters, pagination, no derived claims, visibility enforcement.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import { defaultClaims } from "../../fixtures/claims.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

function callList(server: TestServer, args: unknown = {}, token?: string) {
	return server.request({
		method: "tools/call",
		params: { name: "list_claims", arguments: args },
		token,
	});
}

const claimIds = (claims: Claim[]) => claims.map((claim) => claim.claim_id).sort();
const publicClaims = defaultClaims.filter((claim) => claim.visibility === "public");
const authenticatedClaims = defaultClaims.filter(
	(claim) => claim.visibility === "public" || claim.visibility === "permissioned",
);

describe("§10.1.2 list_claims", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ claims: defaultClaims });
	});
	afterEach(() => server.close());

	it("returns all public claims to anonymous requesters", async () => {
		const res = await callList(server);
		expect(res.status).toBe(200);
		expect(claimIds(res.body.result.claims)).toEqual(claimIds(publicClaims));
	});

	it("returns public + permissioned when authenticated", async () => {
		const { token } = server.issueToken();
		const res = await callList(server, {}, token);
		expect(res.status).toBe(200);
		expect(claimIds(res.body.result.claims)).toEqual(claimIds(authenticatedClaims));
	});

	it("filters by type", async () => {
		const { token } = server.issueToken();
		const res = await callList(server, { type: "project" }, token);
		expect(res.status).toBe(200);
		expect(claimIds(res.body.result.claims)).toEqual(
			claimIds(authenticatedClaims.filter((claim) => claim.type === "project")),
		);
	});

	it("paginates with limit and returns a next_cursor when more remain", async () => {
		const res = await callList(server, { limit: 2 });
		expect(res.status).toBe(200);
		expect(res.body.result.claims).toHaveLength(2);
		expect(res.body.result.next_cursor).toEqual(expect.any(String));
	});

	it("resumes from cursor and yields the rest", async () => {
		const expected = claimIds(publicClaims);
		expect(expected.length).toBeGreaterThan(1);
		const collected: string[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < expected.length; page++) {
			const res = await callList(server, { limit: 1, cursor });
			expect(res.status).toBe(200);
			collected.push(...claimIds(res.body.result.claims));
			cursor = res.body.result.next_cursor;
			if (cursor === undefined) break;
		}
		expect(collected.sort()).toEqual(expected);
		expect(cursor).toBeUndefined();
	});
});
