// Which other sites may use this server through a visitor's browser. Reading an answer needs an
// origin on the list. Posting to the recruiter API acts without a credential, so there the browser
// itself has to show that the post comes from our own page.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type BuildTestServerOpts, type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

let server: TestServer;
afterEach(() => server.close());
const start = async (opts: BuildTestServerOpts = {}) => {
	server = await buildTestServer(opts);
};

describe("CORS", () => {
	const LISTED = "https://client.example";
	const allowed = async (origin: string) =>
		(await server.rawFetch("/api/profile", { headers: { origin } })).headers.get(
			"access-control-allow-origin",
		);

	it("allows a listed origin only, and lets a browser MCP client send its protocol headers", async () => {
		await start({ env: { CORS_ORIGINS: LISTED } });
		expect(await allowed(LISTED)).toBe(LISTED);
		expect(await allowed("https://evil.example")).toBeNull();

		const { headers } = await server.rawFetch("/mcp", {
			method: "OPTIONS",
			headers: {
				origin: LISTED,
				"access-control-request-method": "POST",
				"access-control-request-headers": "mcp-protocol-version",
			},
		});
		expect(headers.get("access-control-allow-origin")).toBe(LISTED);
		expect(headers.get("access-control-allow-headers")).toBe(
			"Authorization,Content-Type,Accept,MCP-Protocol-Version,Mcp-Session-Id",
		);
		expect(headers.get("access-control-allow-methods")).toBe("GET,POST,OPTIONS");
		expect(headers.get("access-control-allow-credentials")).toBeNull();

		// A browser client on a listed origin is another site by design, and has to get through.
		const call = await server.request({
			method: "tools/list",
			extraHeaders: { origin: LISTED, "sec-fetch-site": "cross-site" },
		});
		expect(call.status).toBe(200);
	});

	it("allows no origin when the list is empty", async () => {
		await start();
		expect(await allowed(LISTED)).toBeNull();
	});
});

describe("a post to the recruiter API", () => {
	const OPERATOR_URL = "https://assay.example";
	const submit = (headers: Record<string, string>) => {
		const form = new FormData();
		form.set("text", "Staff Engineer. ".repeat(40));
		return server.rawFetch("/api/match", { method: "POST", body: form, headers });
	};
	const matches = (where = "1 = 1") =>
		(
			server.db.prepare(`SELECT COUNT(*) AS n FROM matches WHERE ${where}`).get() as {
				n: number;
			}
		).n;
	// The assessment runs on after the answer and must not meet a closed database.
	const settled = () => vi.waitFor(() => expect(matches("status = 'running'")).toBe(0));

	it("from another site is refused before it is counted or reaches the model", async () => {
		// WHY: a foreign page could make a visitor's browser start assessments, which cost money
		// and use up the visitor's limit of the day.
		const llm = new StubLlm([]);
		await start({ llm, ipLimits: { matches_per_day: 1 }, env: { OPERATOR_URL } });
		for (const headers of [
			{ origin: "https://evil.example", "sec-fetch-site": "cross-site" },
			{ "sec-fetch-site": "same-site" },
			{ origin: "https://evil.example" },
		] as Record<string, string>[]) {
			const res = await submit(headers);
			expect([headers, res.status]).toEqual([headers, 403]);
			expect(await res.json()).toEqual({ error: "This request came from another site." });
		}
		expect(matches()).toBe(0);
		// The one submission of the day is still there.
		expect((await submit({ origin: OPERATOR_URL })).status).toBe(202);
		await settled();
		expect(llm.prompts.extract).toHaveLength(1);
	});

	it("with an opaque origin and no Sec-Fetch-Site is refused", async () => {
		// WHY: a sandboxed frame on any page sends `Origin: null`.
		await start({ llm: new StubLlm([]), env: { OPERATOR_URL } });
		expect((await submit({ origin: "null" })).status).toBe(403);
		expect(matches()).toBe(0);
	});

	it("from the page itself or from a client that is no browser is served", async () => {
		await start({ llm: new StubLlm([]), env: { OPERATOR_URL } });
		// A second domain in front of the server: OPERATOR_URL names the other one, and the browser
		// knows better.
		const ownDomain = { origin: "https://other-name.example", "sec-fetch-site": "same-origin" };
		expect((await submit(ownDomain)).status).toBe(202);
		expect((await submit({ origin: "http://localhost" })).status).toBe(202);
		expect((await submit({})).status).toBe(202);
		await settled();
	});

	it("from another site is refused on every writing route", async () => {
		await start({ llm: new StubLlm([]) });
		const writers = server.app.routes.filter(
			(r) => r.path.startsWith("/api/") && !["ALL", "GET", "HEAD", "OPTIONS"].includes(r.method),
		);
		// WHY: a walk over no routes would pass.
		expect(writers.length).toBeGreaterThanOrEqual(2);
		for (const r of writers) {
			const res = await server.rawFetch(r.path.replace(/:[A-Za-z_]+/g, "x"), {
				method: r.method,
				headers: { "sec-fetch-site": "cross-site", "content-type": "application/json" },
				body: "{}",
			});
			expect([r.method, r.path, res.status]).toEqual([r.method, r.path, 403]);
		}
	});

	it("from another site is refused before a byte of it is read", async () => {
		await start({ llm: new StubLlm([]) });
		const matchId = server.matches.create("a job", { kind: "text" });
		let pulled = 0;
		const body = new ReadableStream<Uint8Array>(
			{
				pull(ctrl) {
					if (pulled >= 1_048_576) return ctrl.close();
					pulled += 65_536;
					ctrl.enqueue(new Uint8Array(65_536).fill(0x20));
				},
			},
			{ highWaterMark: 0 },
		);
		const res = await server.rawFetch(`/api/match/${matchId}/questions`, {
			method: "POST",
			body,
			headers: { "sec-fetch-site": "cross-site" },
			duplex: "half",
		} as RequestInit);
		expect([res.status, pulled]).toEqual([403, 0]);
	});
});
