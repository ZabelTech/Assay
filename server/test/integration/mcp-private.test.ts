// MCP_PUBLIC=false: the recruiter page stays open while MCP answers token holders only.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Claim } from "../../src/domain/types.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";

const claim: Claim = {
	claim_id: "clm_1",
	subject: "alice@example.com",
	type: "narrative",
	value: { text: "Built the scheduler" },
	attestation: { level: "self_attested" },
	visibility: "public",
	created_at: "2024-01-01T00:00:00Z",
	updated_at: "2024-01-01T00:00:00Z",
};

const list = { method: "tools/call", params: { name: "list_claims", arguments: {} } };
const everyKind = [
	list,
	{ method: "initialize", params: {} },
	{ method: "tools/list" },
	{ method: "resources/read", params: { uri: "cairn://server_info" } },
	{ method: "resources/read", params: { uri: "cairn://identity" } },
];

let server: TestServer;
beforeEach(async () => {
	server = await buildTestServer({ claims: [claim], mcpPublic: false });
});
afterEach(() => server.close());

describe("MCP without public access", () => {
	it("refuses every request without a valid token, discovery included", async () => {
		// WHY: closed means closed. Discovery methods treat bad tokens as anonymous when MCP is public,
		// so they are the ones a per-tool check would leave open.
		const { token: revoked, token_id } = server.issueToken();
		server.tokens.revoke(token_id);
		const expired = server.issueToken({ expires_at: "2020-01-01T00:00:00Z" }).token;
		for (const token of [undefined, "made-up", revoked, expired]) {
			for (const request of everyKind) {
				const res = await server.request({ ...request, token });
				expect(res.status, `${token} ${request.method}`).toBe(401);
				// A 401 has to name the scheme, or a client cannot know what to send.
				expect(res.headers["www-authenticate"], `${token} ${request.method}`).toBe("Bearer");
				expect(res.body.result).toBeUndefined();
				expect(JSON.stringify(res.body)).not.toMatch(/alice|scheduler/);
			}
		}
	});

	it("still answers a valid token in all three transport forms", async () => {
		const { token } = server.issueToken();
		for (const tokenForm of ["header", "query", "path"] as const) {
			const res = await server.request({ ...list, token, tokenForm });
			expect(res.status).toBe(200);
			expect(JSON.stringify(res.body.result)).toContain("Built the scheduler");
		}
	});

	it("leaves the recruiter page open", async () => {
		expect((await server.rawFetch("/")).status).toBe(200);
		expect((await server.rawFetch("/api/profile")).status).toBe(200);
	});

	it("gives link previews an absolute image address that works without a token", async () => {
		// WHY: LinkedIn and others ignore relative addresses, and then show a shared link without a picture.
		const html = await (await server.rawFetch("/")).text();
		const image = /property="og:image" content="([^"]+)"/.exec(html)?.[1];
		expect(image).toBe("https://test.invalid/og.png");
		expect(html).not.toContain("{{");
		const res = await server.rawFetch(new URL(image!).pathname);
		expect(res.headers.get("content-type")).toBe("image/png");
		expect(
			Buffer.from(await res.arrayBuffer())
				.subarray(1, 4)
				.toString(),
		).toBe("PNG");
	});
});
