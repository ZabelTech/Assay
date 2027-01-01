// A ban of an address, over HTTP: who gets one and what it closes.
import { afterEach, describe, expect, it } from "vitest";
import { type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

let server: TestServer;
afterEach(() => server.close());

// A link that is none: it is counted against the limit and then refused.
function submit(fields: { url: string }, headers: Record<string, string>) {
	const form = new FormData();
	form.set("url", fields.url);
	return server.rawFetch("/api/match", { method: "POST", body: form, headers });
}

describe("IP limits and bans", () => {
	const from = (ip: string) => ({ "fly-client-ip": ip });

	it("limits per address, bans after repeated violations, and blocks every route then", async () => {
		server = await buildTestServer({
			llm: new StubLlm(),
			clientIpHeader: "fly-client-ip",
			ipLimits: { matches_per_day: 1 },
		});
		const statuses = [];
		for (let i = 0; i < 12; i++)
			statuses.push((await submit({ url: "nope" }, from("198.51.100.7"))).status);
		expect(statuses).toEqual([400, ...Array(10).fill(429), 403]);
		expect((await server.rawFetch("/", { headers: from("198.51.100.7") })).status).toBe(403);
		expect(
			(await server.rawFetch("/mcp", { method: "POST", headers: from("198.51.100.7") })).status,
		).toBe(403);

		// Others are unaffected, and Fly's health check must not depend on bans.
		expect((await submit({ url: "nope" }, from("198.51.100.8"))).status).toBe(400);
		expect((await server.rawFetch("/healthz", { headers: from("198.51.100.7") })).status).toBe(200);

		server.ipGuard.unban("198.51.100.7");
		expect((await server.rawFetch("/", { headers: from("198.51.100.7") })).status).toBe(200);
	});
});
