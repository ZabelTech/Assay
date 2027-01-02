// Limits and bans of an address, over HTTP. A limit refuses the one call that exceeds it and never
// bans. A ban is set by hand, and blocks only what a stranger can post.
import { afterEach, describe, expect, it } from "vitest";
import { type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

let server: TestServer;
afterEach(() => server.close());

const IP = "198.51.100.7";
const FREE_IP = "198.51.100.8";
const from = (ip: string) => ({ "fly-client-ip": ip });

// A link that is none: it is counted against the limit and then refused.
function submit(fields: { url: string }, headers: Record<string, string>) {
	const form = new FormData();
	form.set("url", fields.url);
	return server.rawFetch("/api/match", { method: "POST", body: form, headers });
}

describe("a daily limit", () => {
	it("refuses each request beyond it, and bans nobody", async () => {
		// WHY: people share addresses. A ban that a counter sets lets one of them lock out the others.
		server = await buildTestServer({
			llm: new StubLlm(),
			clientIpHeader: "fly-client-ip",
			ipLimits: { matches_per_day: 1 },
		});
		const statuses = [];
		for (let i = 0; i < 30; i++) statuses.push((await submit({ url: "nope" }, from(IP))).status);
		// The first one is counted and refused for its content.
		expect(statuses).toEqual([400, ...Array(29).fill(429)]);
		expect(server.ipGuard.listBans()).toEqual([]);
		// The 29 refusals have left no row behind.
		expect(server.db.prepare("SELECT kind FROM ip_events").all()).toEqual([{ kind: "match" }]);
	});

	it("is counted per address, and a spent one closes nothing else", async () => {
		server = await buildTestServer({
			llm: new StubLlm(),
			clientIpHeader: "fly-client-ip",
			ipLimits: { matches_per_day: 1 },
		});
		for (let i = 0; i < 12; i++) await submit({ url: "nope" }, from(IP));
		expect((await submit({ url: "nope" }, from(IP))).status).toBe(429);

		expect((await submit({ url: "nope" }, from(FREE_IP))).status).toBe(400);
		expect((await server.rawFetch("/", { headers: from(IP) })).status).toBe(200);
		const listed = await server.request({ method: "tools/list", extraHeaders: from(IP) });
		expect(listed.status).toBe(200);
	});
});

// POST routes outside /api/, /mcp and /admin/api/, each with the reason why a ban leaves it open.
// A route may stand here before it exists.
const OPEN_POST_ROUTES: Record<string, string> = {
	"/verify/subject": "the mailed link is the credential",
	"/verify/endorsement":
		"the mailed link is the credential, and a shared address must not lock an endorser out",
};

const isStrangerPost = (method: string, path: string) =>
	method === "POST" && (path.startsWith("/api/") || path === "/mcp" || path.startsWith("/mcp/"));

// Calls every route once from a free address and once from the banned one, without a credential.
async function walkRoutes() {
	const routes = new Map(
		server.app.routes
			.filter((r) => r.method !== "ALL") // a middleware
			.map((r) => [`${r.method} ${r.path}`, r]),
	);
	expect(routes.size).toBeGreaterThan(20);

	const unnamed = [...routes.values()]
		.filter((r) => r.method === "POST" && !isStrangerPost(r.method, r.path))
		.filter((r) => !r.path.startsWith("/admin/api/") && !OPEN_POST_ROUTES[r.path])
		.map((r) => r.path);
	expect(unnamed, "POST routes that need a line with a reason in OPEN_POST_ROUTES").toEqual([]);

	let blocked = 0;
	for (const [name, { method, path }] of routes) {
		const callFrom = (ip: string) =>
			server.rawFetch(path.replace(/:[A-Za-z_]+/g, "x").replace(/\*/g, "x"), {
				method,
				body: method === "GET" ? undefined : "{}",
				headers: { ...from(ip), "content-type": "application/json" },
			});
		const free = await callFrom(FREE_IP);
		const banned = await callFrom(IP);
		if (!isStrangerPost(method, path)) {
			expect(banned.status, name).toBe(free.status);
			continue;
		}
		blocked++;
		expect(free.status, name).not.toBe(403);
		expect(banned.status, name).toBe(403);
		const body = (await banned.json()) as any;
		if (path.startsWith("/mcp")) {
			expect(body, name).toMatchObject({
				jsonrpc: "2.0",
				id: null,
				error: { code: -32009, data: { symbol: "rate_limited" } },
			});
			expect(body.error.data.retry_after_seconds, name).toBeGreaterThan(3_500);
			expect(body.error.data.retry_after_seconds, name).toBeLessThanOrEqual(3_600);
		} else {
			expect(body, name).toEqual({ error: "Your address is temporarily blocked." });
		}
	}
	expect(blocked).toBeGreaterThanOrEqual(5);
}

describe("a ban set by hand", () => {
	it("blocks what a stranger posts and nothing else, in the shape of each surface", async () => {
		// WHY: a ban that covers pages, token holders, the admin API or a mailed link locks out the
		// wrong people, and a client can read only the error shape of the surface it called.
		server = await buildTestServer({ clientIpHeader: "fly-client-ip" });
		server.ipGuard.ban(IP, 1, "invented reason");
		await walkRoutes();

		const { token } = server.issueToken();
		const held = await server.request({ method: "tools/list", token, extraHeaders: from(IP) });
		expect(held.status).toBe(200);
		expect(held.body.result.tools.length).toBeGreaterThan(0);
		expect((await server.rawFetch("/healthz", { headers: from(IP) })).status).toBe(200);
		expect((await server.rawFetch("/", { headers: from(IP) })).status).toBe(200);

		// A token that nobody issued is no way around the ban.
		const made = await server.request({
			method: "tools/list",
			token: "invented",
			extraHeaders: from(IP),
		});
		expect(made.status).toBe(403);
	});

	it("needs a decision for each new POST route outside the three prefixes", async () => {
		// WHY: a ban does not reach such a route. Whoever adds one has to say why that is right.
		server = await buildTestServer({ clientIpHeader: "fly-client-ip" });
		server.ipGuard.ban(IP, 1, "invented reason");
		server.app.post("/zzz", (c) => c.text("ok"));
		await expect(walkRoutes()).rejects.toThrow("/zzz");
	});

	it("ends when it is lifted", async () => {
		server = await buildTestServer({ llm: new StubLlm(), clientIpHeader: "fly-client-ip" });
		server.ipGuard.ban(IP, 1, "invented reason");
		expect((await submit({ url: "nope" }, from(IP))).status).toBe(403);
		server.ipGuard.unban(IP);
		expect((await submit({ url: "nope" }, from(IP))).status).toBe(400);
	});
});
