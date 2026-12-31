// Control for EDGE1, written against the tree as found (before CUT and COMPOSE) plus a harness that
// exposes `app`, `logLines` and a `corsOrigins` option. Each test names the rule it protects.
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultClaims } from "../fixtures/claims.js";
import { type BuildTestServerOpts, type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

const KIB = 1024;
const CHUNK = 64 * KIB;
const DEFAULT_LIMIT = 128 * KIB;
const UPLOAD_LIMIT = 5 * 1024 * 1024 + 10_000;
const OPEN_ADMIN = new Set([
	"GET /admin/api/subject/verify/complete",
	"POST /admin/api/subject/verify/complete",
	"GET /admin/api/endorsement/complete",
]);

let server: TestServer;
afterEach(() => server?.close());
const start = async (opts: BuildTestServerOpts = {}) => {
	server = await buildTestServer({ claims: defaultClaims, ...opts });
};

// A body without Content-Length, in 64 KiB chunks, that counts what the server pulled from it.
function upload(bytes: number) {
	const pulled = { bytes: 0 };
	const body = new ReadableStream<Uint8Array>(
		{
			pull(ctrl) {
				if (pulled.bytes >= bytes) return ctrl.close();
				pulled.bytes += CHUNK;
				ctrl.enqueue(new Uint8Array(CHUNK).fill(0x20));
			},
		},
		{ highWaterMark: 0 },
	);
	return { body, pulled };
}
const send = (method: string, path: string, body: BodyInit | undefined, headers: Record<string, string> = {}) =>
	server.rawFetch(path, { method, body, headers, duplex: "half" } as RequestInit);

const routes = () => {
	const seen = new Set<string>();
	return server.app.routes.filter((r) => r.method !== "ALL" && !seen.has(`${r.method} ${r.path}`) && seen.add(`${r.method} ${r.path}`));
};

describe("request bodies", () => {
	it("a closed server reads nothing from a caller without a valid token", async () => {
		// WHY: MCP_PUBLIC=false promises that a stranger costs nothing.
		await start({ mcpPublic: false });
		for (const path of ["/mcp", "/mcp/t/not-a-token", "/mcp/t/not-a-token/x", "/mcp?t=not-a-token"]) {
			const { body, pulled } = upload(2 * 1024 * KIB);
			const res = await send("POST", path, body);
			expect([path, res.status, pulled.bytes]).toEqual([path, 401, 0]);
		}
	});

	it("no route reads more than its limit, and the admin API reads nothing without its bearer", async () => {
		// WHY: limits used to be added route by route, and the routes without one were the open ones.
		await start({ llm: new StubLlm([]) });
		const { token, token_id } = server.issueToken();
		const matchId = server.matches.create("a job", { kind: "text" } as any);
		const claimId = defaultClaims[1]!.claim_id;
		await server.adminFetch("/admin/api/endorsement/solicit", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ endorser_email: "endorser@example.invalid", value: { text: "x" } }),
		});
		const listed = (await (await server.adminFetch("/admin/api/endorsement")).json()) as any;
		const solicitationId = listed.solicitations[0].solicitation_id as string;
		// A real value for every path parameter, so that a handler gets as far as its body.
		const fill = (path: string) =>
			path
				.replace(":token_id", token_id)
				.replace(":token", token)
				.replace("/api/match/:id", `/api/match/${matchId}`)
				.replace(":claim_id", claimId)
				.replace(":solicitation_id", solicitationId)
				.replace(/\*$/, "rest");
		// Routes of the features that the cut removes. After the cut this list is empty.
		const cut = /imports|evidence|extract|cv|conflicts|handle|wiki|drafts|oauth|corpus/;
		const writers = routes().filter((r) => !["GET", "HEAD", "OPTIONS"].includes(r.method));
		expect(writers.length).toBeGreaterThanOrEqual(10);
		const aboveDefault: string[] = [];
		for (const r of writers) {
			const key = `${r.method} ${r.path}`;
			const path = fill(r.path);
			// A parameter without a real value would let a handler answer 404 before it reads.
			if (!cut.test(r.path)) expect(path, `${key}: no real value for a path parameter`).not.toMatch(/[:*]/);
			const admin = r.path.startsWith("/admin/api/");

			const anon = upload(20 * 1024 * KIB);
			const res = await send(r.method, path, anon.body);
			await res.text();
			if (admin && !OPEN_ADMIN.has(key)) {
				expect([key, res.status, anon.pulled.bytes]).toEqual([key, 401, 0]);
			} else if (key === "POST /api/match") {
				expect(anon.pulled.bytes, key).toBeLessThanOrEqual(UPLOAD_LIMIT + CHUNK);
				aboveDefault.push(key);
			} else {
				expect(anon.pulled.bytes, key).toBeLessThanOrEqual(DEFAULT_LIMIT + CHUNK);
			}

			if (admin) {
				const held = upload(20 * 1024 * KIB);
				const answer = await send(r.method, path, held.body, { authorization: `Bearer ${server.adminToken}` });
				await answer.text();
				// Routes that the cut removes keep larger limits in this prototype.
				if (cut.test(r.path)) continue;
				expect(held.pulled.bytes, `${key} with bearer`).toBeLessThanOrEqual(DEFAULT_LIMIT + CHUNK);
			}
		}
		expect(aboveDefault).toEqual(["POST /api/match"]);
	});

	it("answers over the limit in the shape of the surface", async () => {
		await start({ llm: new StubLlm([]) });
		const mcp = await send("POST", "/mcp", upload(1024 * KIB).body);
		expect(mcp.status).toBe(413);
		expect(await mcp.json()).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32008, data: { symbol: "malformed_input" } } });
		const form = new FormData();
		form.set("pdf", new File([new Uint8Array(6 * 1024 * KIB)], "job.pdf", { type: "application/pdf" }));
		const file = await send("POST", "/api/match", form);
		expect([file.status, await file.json()]).toEqual([413, { error: "The file is too large. 5 MB is the limit." }]);
	});

	it("refuses on Content-Length alone and counts bytes, not characters", async () => {
		await start();
		const { body, pulled } = upload(20 * 1024 * KIB);
		const res = await send("POST", "/mcp", body, { "content-length": String(20 * 1024 * KIB) });
		expect([res.status, pulled.bytes]).toEqual([413, 0]);
		// 50,000 characters, 150,000 bytes: over the limit in bytes only.
		const wide = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { x: "€".repeat(50_000) } });
		expect((await send("POST", "/mcp", wide)).status).toBe(413);
		const rpc = (pad: number) => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { x: "a".repeat(pad) } });
		const base = Buffer.byteLength(rpc(0));
		expect((await send("POST", "/mcp", rpc(DEFAULT_LIMIT - base))).status).toBe(200);
		expect((await send("POST", "/mcp", rpc(DEFAULT_LIMIT - base + 1))).status).toBe(413);
	});

	it("answers on a real socket before the sender is done", async () => {
		// WHY: the in-process tests cannot show that the server stops listening to an upload.
		const total = 150 * 1024 * KIB;
		const post = (port: number, path: string) =>
			new Promise<{ status: number; sent: number }>((resolve, reject) => {
				let sent = 0;
				const req = httpRequest({ host: "127.0.0.1", port, path, method: "POST" }, (res) => {
					resolve({ status: res.statusCode ?? 0, sent });
					res.resume();
					req.destroy();
				});
				// The server may close the connection once it has answered.
				req.on("error", (err) => (sent < total ? undefined : reject(err)));
				const chunk = Buffer.alloc(1024 * KIB, 0x20);
				const pump = () => {
					while (sent < total && !req.destroyed) {
						sent += chunk.length;
						if (!req.write(chunk)) return req.once("drain", pump);
					}
					if (!req.destroyed) req.end();
				};
				pump();
			});
		for (const [mcpPublic, expected] of [
			[false, 401],
			[true, 413],
		] as const) {
			await start({ mcpPublic });
			const http = serve({ fetch: server.app.fetch, port: 0, hostname: "127.0.0.1" });
			await new Promise((r) => http.once("listening", r));
			try {
				const result = await post((http.address() as AddressInfo).port, "/mcp");
				expect([mcpPublic, result.status]).toEqual([mcpPublic, expected]);
				expect(result.sent, `sent before the ${expected} arrived`).toBeLessThan(total);
			} finally {
				await new Promise((r) => http.close(r));
				server.close();
			}
		}
	});
});

describe("request id and log", () => {
	const call = (name: string, args: unknown, extra: { token?: string; id?: string; tokenForm?: any; extraQuery?: any } = {}) =>
		server.request({ method: "tools/call", params: { name, arguments: args }, ...extra });

	it("stores an id the server made, the same one the request line carries", async () => {
		// WHY: section 9.4 of the spec asks for a server-made id. The caller's own id could be 1 MiB long.
		await start();
		const { token } = server.issueToken();
		await call("list_claims", {}, { token, id: "A".repeat(100_000) });
		await call("list_claims", {}, { token, id: "same" });
		await call("list_claims", {}, { token, id: "same" });
		const stored = server.audit.list().map((e) => e.request_id);
		expect(stored).toHaveLength(3);
		for (const id of stored) expect(id).toMatch(/^req_[0-9a-f]{16}$/);
		expect(new Set(stored).size).toBe(3);
		expect(server.logLines.filter((l) => l.event === "request").map((l) => l.request_id)).toEqual(stored);
	});

	it("writes one line per request with the route pattern and never the token", async () => {
		// WHY: the path form and ?t= carry the token. A log line with the URL would store it.
		await start();
		const { token } = server.issueToken();
		await server.request({ method: "tools/list", token, tokenForm: "path" });
		await server.request({ method: "tools/list", token, tokenForm: "query" });
		await server.rawFetch(`/mcp/t/${token}/extra/part`, { method: "POST", body: "{}" });
		await server.rawFetch("/api/profile");
		await server.rawFetch(`/no/such/${token}`);
		await server.rawFetch("/healthz");
		await send("POST", "/mcp", upload(1024 * KIB).body);
		const lines = server.logLines;
		expect(lines.map((l) => [l.method, l.route, l.status])).toEqual([
			["POST", "/mcp/t/:token", 200],
			["POST", "/mcp", 200],
			["POST", "/mcp/t/:token/*", 200],
			["GET", "/api/profile", 200],
			["GET", "(unmatched)", 404],
			["POST", "/mcp", 413],
		]);
		for (const line of lines) {
			expect(Object.keys(line).sort()).toEqual(["duration_ms", "event", "method", "request_id", "route", "status"]);
			expect(JSON.parse(JSON.stringify(line))).toEqual(line);
		}
		expect(JSON.stringify(lines)).not.toContain(token);
	});

	it("writes a fault line with the id of its request, on the admin API and on MCP, and no line holds the token", async () => {
		// WHY: a fault used to leave either nothing or a stack without method, route or id. A fault line
		// that prints the URL would store the token of the path form.
		await start();
		const { token } = server.issueToken();
		const printed = ["log", "info", "warn", "error"].map((m) => vi.spyOn(console, m as "log").mockImplementation(() => {}));
		vi.spyOn(server.claims, "list").mockImplementation(() => {
			throw new Error("planted fault");
		});
		const admin = await server.adminFetch("/admin/api/claims");
		expect(admin.status).toBe(500);
		await call("list_claims", {}, { token, tokenForm: "path" });
		await call("list_claims", {}, { token, tokenForm: "query" });
		const console_output = JSON.stringify(printed.map((p) => p.mock.calls));
		vi.restoreAllMocks();
		const faults = server.logLines.filter((l) => l.event === "fault");
		const requests = server.logLines.filter((l) => l.event === "request");
		expect(server.logLines).toHaveLength(6);
		expect(faults.map((l) => [l.method, l.route, (l.error as any).message])).toEqual([
			["GET", "/admin/api/claims", "planted fault"],
			["POST", "/mcp/t/:token", "planted fault"],
			["POST", "/mcp", "planted fault"],
		]);
		expect(faults.map((l) => l.request_id)).toEqual(requests.map((l) => l.request_id));
		for (const line of faults) {
			expect(Object.keys(line).sort()).toEqual(["error", "event", "method", "request_id", "route"]);
			expect((line.error as any).stack).toContain("planted fault");
		}
		expect(JSON.stringify(server.logLines)).not.toContain(token);
		expect(console_output).not.toContain(token);
	});
});

describe("default headers", () => {
	const DEFAULTS = {
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer",
		"x-frame-options": "DENY",
		"strict-transport-security": "max-age=15552000",
	};
	const NOT_SENT = [
		"cross-origin-resource-policy",
		"cross-origin-opener-policy",
		"cross-origin-embedder-policy",
		"origin-agent-cluster",
		"x-dns-prefetch-control",
		"x-download-options",
		"x-permitted-cross-domain-policies",
		"x-xss-protection",
	];

	it("every answer carries the four headers, and the page keeps its own policy", async () => {
		// WHY: only four static files carried any of them.
		await start({ llm: new StubLlm([]) });
		const answers: [string, Response][] = [];
		for (const r of routes().filter((r) => r.method === "GET")) {
			const path = r.path.replace(/:[A-Za-z_]+/g, "x").replace(/\*$/, "x");
			answers.push([`GET ${r.path}`, await server.rawFetch(path)]);
		}
		expect(answers.length).toBeGreaterThanOrEqual(10);
		answers.push(["POST /mcp", (await server.request({ method: "tools/list" })) as any]);
		answers.push(["GET unknown", await server.rawFetch("/no/such/path")]);
		answers.push(["POST /mcp 413", await send("POST", "/mcp", upload(1024 * KIB).body)]);
		answers.push(["POST /api/match 400", await send("POST", "/api/match", new FormData())]);
		for (const [name, res] of answers) {
			const get = (h: string) => (res.headers instanceof Headers ? res.headers.get(h) : (res.headers as any)[h]) ?? null;
			for (const [h, v] of Object.entries(DEFAULTS)) {
				expect([name, h, get(h)]).toEqual([name, h, v]);
			}
			for (const h of NOT_SENT) expect([name, h, get(h)]).toEqual([name, h, null]);
			if (!["GET /", "GET /app.js", "GET /style.css", "GET /og.png"].includes(name)) {
				expect([name, get("content-security-policy")]).toEqual([name, null]);
			}
		}
		const page = await server.rawFetch("/");
		expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
	});
});

describe("cross-origin rules", () => {
	it("allows the listed origin only, and lets a browser MCP client send its protocol headers", async () => {
		await start({ corsOrigins: ["https://client.example"] });
		const get = (origin: string) => server.rawFetch("/api/profile", { headers: { origin } });
		expect((await get("https://client.example")).headers.get("access-control-allow-origin")).toBe("https://client.example");
		expect((await get("https://evil.example")).headers.get("access-control-allow-origin")).toBeNull();
		const pre = await server.rawFetch("/mcp", {
			method: "OPTIONS",
			headers: { origin: "https://client.example", "access-control-request-method": "POST", "access-control-request-headers": "mcp-protocol-version" },
		});
		expect(pre.headers.get("access-control-allow-origin")).toBe("https://client.example");
		expect(pre.headers.get("access-control-allow-headers")).toBe("Authorization,Content-Type,Accept,MCP-Protocol-Version,Mcp-Session-Id");
		expect(pre.headers.get("access-control-allow-methods")).toBe("GET,POST,OPTIONS");
		expect(pre.headers.get("access-control-allow-credentials")).toBeNull();
		// A browser client on a listed origin is cross-site by design. The cross-site check must not stop it.
		const listed = await server.request({ method: "tools/list", extraHeaders: { origin: "https://client.example", "sec-fetch-site": "cross-site" } });
		expect(listed.status).toBe(200);
	});

	it("allows no origin when the list is empty", async () => {
		await start({ corsOrigins: [] });
		const res = await server.rawFetch("/api/profile", { headers: { origin: "https://client.example" } });
		expect(res.headers.get("access-control-allow-origin")).toBeNull();
	});

	it("refuses a post from another site to the recruiter API before anything is counted or sent to the model", async () => {
		// WHY: a foreign page could make a visitor's browser start an assessment and use up the visitor's daily limit.
		const llm = new StubLlm([]);
		await start({ llm, ipLimits: { matches_per_day: 1 }, operatorUrl: "https://assay.example" });
		const post = (headers: Record<string, string>) => {
			const form = new FormData();
			form.set("text", "Staff Engineer. ".repeat(40));
			return send("POST", "/api/match", form, headers);
		};
		for (const headers of [
			{ origin: "https://evil.example", "sec-fetch-site": "cross-site" },
			{ "sec-fetch-site": "same-site" },
			{ origin: "https://evil.example" },
		]) {
			const res = await post(headers);
			expect([JSON.stringify(headers), res.status]).toEqual([JSON.stringify(headers), 403]);
			expect(Object.keys((await res.json()) as object)).toEqual(["error"]);
		}
		expect(server.db.prepare("SELECT COUNT(*) AS n FROM matches").get()).toEqual({ n: 0 });
		// The one upload of the day is still there: the refused posts were not counted.
		expect((await post({ origin: "https://assay.example" })).status).toBe(202);
		await vi.waitFor(() => expect(llm.prompts.extract.length).toBe(1));
	});

	it("lets the page itself and clients without browser headers post", async () => {
		const llm = new StubLlm([]);
		await start({ llm, operatorUrl: "https://assay.example" });
		const post = (headers: Record<string, string>) => {
			const form = new FormData();
			form.set("text", "Staff Engineer. ".repeat(40));
			return send("POST", "/api/match", form, headers);
		};
		// A custom domain in front of the server: the browser says same-origin, OPERATOR_URL says otherwise.
		expect((await post({ origin: "https://other-name.example", "sec-fetch-site": "same-origin" })).status).toBe(202);
		expect((await post({ origin: "http://localhost" })).status).toBe(202);
		expect((await post({})).status).toBe(202);
	});

	it("refuses a post from another site on every writing route of the recruiter API", async () => {
		await start({ llm: new StubLlm([]) });
		const writers = routes().filter((r) => r.path.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(r.method));
		expect(writers.length).toBeGreaterThanOrEqual(2);
		for (const r of writers) {
			const res = await send(r.method, r.path.replace(/:[A-Za-z_]+/g, "x"), "{}", { "sec-fetch-site": "cross-site", "content-type": "application/json" });
			expect([`${r.method} ${r.path}`, res.status]).toEqual([`${r.method} ${r.path}`, 403]);
		}
	});
});
