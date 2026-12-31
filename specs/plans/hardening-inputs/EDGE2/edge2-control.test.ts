// Control for EDGE2, written against the tree as found (before CUT and COMPOSE). It needs a
// harness that exposes `app`. Each test names the rule it protects.
import { afterEach, describe, expect, it } from "vitest";
import * as transport from "../../src/mcp/transport.js";
import { AuditRepo } from "../../src/storage/audit.repo.js";
import { openDatabase } from "../../src/storage/db.js";
import { buildTestServer, type TestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

let server: TestServer;
afterEach(() => server?.close());

const claim = (id: string, visibility: "public" | "permissioned") => ({
	claim_id: id,
	type: "skill",
	subject: "did:example:subject",
	value: { name: `skill ${id}` },
	visibility,
	asserted_by: "self",
	created_at: "2026-01-01T00:00:00Z",
	updated_at: "2026-01-01T00:00:00Z",
});

const auditRows = () => (server.db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;

describe("every tool call is limited, and a busy reader is not banned", () => {
	it("limits each tool the server lists, per token", async () => {
		// WHY: a tool outside the limit lets one caller write rows and burn work without end.
		server = await buildTestServer({ rateLimit: { window_ms: 60_000, max: 3 } });
		const listed = await server.request({ method: "tools/list" });
		const tools = (listed.body.result.tools as { name: string }[]).map((t) => t.name);
		expect(tools.length).toBeGreaterThanOrEqual(3);
		for (const name of tools) {
			const { token } = server.issueToken();
			const symbols: (string | undefined)[] = [];
			for (let i = 0; i < 5; i++) {
				const res = await server.request({ method: "tools/call", params: { name, arguments: {} }, token });
				symbols.push(res.body.error?.data?.symbol);
			}
			expect(symbols.slice(0, 3), name).not.toContain("rate_limited");
			expect(symbols.slice(3), name).toEqual(["rate_limited", "rate_limited"]);
		}
	});

	it("answers a burst without a token with rate_limited, writes no row and bans nobody", async () => {
		// WHY: a limit that bans turns one busy reader behind a shared address into an outage for all.
		server = await buildTestServer({ claims: [claim("clm_a", "public")] as any });
		let ok = 0;
		let limited = 0;
		let retry: unknown;
		for (let i = 0; i < 75; i++) {
			const res = await server.request({ method: "tools/call", params: { name: "get_claim", arguments: { claim_id: "clm_a" } } });
			if (res.body.error?.data?.symbol === "rate_limited") {
				limited++;
				retry = res.body.error.data.retry_after_seconds;
			} else if (res.body.result) ok++;
		}
		expect({ ok, limited }).toEqual({ ok: 60, limited: 15 });
		expect(Number.isInteger(retry) && (retry as number) >= 1 && (retry as number) <= 60).toBe(true);
		expect(server.ipGuard.listBans()).toEqual([]);
		expect(auditRows()).toBe(0);
	});

	it("writes exactly one row for a call with a token", async () => {
		server = await buildTestServer({ claims: [claim("clm_a", "public")] as any });
		const { token } = server.issueToken();
		await server.request({ method: "tools/call", params: { name: "get_claim", arguments: { claim_id: "clm_a" } }, token });
		expect(auditRows()).toBe(1);
	});
});

describe("the audit log is bounded", () => {
	it("keeps the newest rows only", () => {
		const db = openDatabase(":memory:");
		const repo = new (AuditRepo as any)(db, 5) as AuditRepo;
		const dropped: unknown[] = [];
		for (let i = 1; i <= 10; i++) {
			dropped.push(
				repo.record({ request_id: `r${i}`, token_id: "tok", timestamp: new Date(i).toISOString(), tool: "get_claim", claim_ids_returned: [] }),
			);
		}
		const ids = (db.prepare("SELECT request_id FROM audit_log ORDER BY rowid").all() as { request_id: string }[]).map((r) => r.request_id);
		expect(ids).toEqual(["r6", "r7", "r8", "r9", "r10"]);
		expect(dropped).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
		db.close();
	});
});

describe("the limiter", () => {
	const Limiter = (transport as any).RateLimiter as new (window_ms: number, max: number) => {
		check(key: string, now: number): { ok: boolean; retry_after_seconds: number };
		size: number;
	};

	it("serves again exactly one window later and reports whole seconds", () => {
		const l = new Limiter(60_000, 2);
		expect(l.check("a", 0).ok).toBe(true);
		expect(l.check("a", 1).ok).toBe(true);
		expect(l.check("a", 1_500)).toEqual({ ok: false, retry_after_seconds: 59 });
		expect(l.check("a", 59_999).ok).toBe(false);
		expect(l.check("a", 60_000).ok).toBe(true);
	});

	it("serves a key again at the exact end of its own window, also when no sweep is due", () => {
		// WHY: the sweep removes expired keys and so hides a wrong comparison in the reset check.
		// Key b starts 30 s after key a, so its window ends between two sweeps.
		const l = new Limiter(60_000, 1);
		l.check("a", 0);
		expect(l.check("b", 30_000).ok).toBe(true);
		l.check("a", 60_000);
		expect(l.check("b", 89_999).ok).toBe(false);
		expect(l.check("b", 90_000).ok).toBe(true);
	});

	it("gives each key its own budget", () => {
		const l = new Limiter(60_000, 1);
		expect(l.check("a", 0).ok).toBe(true);
		expect(l.check("a", 1).ok).toBe(false);
		expect(l.check("b", 2).ok).toBe(true);
	});

	it("forgets keys whose window is over", () => {
		// WHY: one bucket per address for ever is memory a stranger can grow.
		const l = new Limiter(60_000, 1);
		for (let i = 0; i < 1_000; i++) l.check(`k${i}`, i);
		expect(l.size).toBe(1_000);
		l.check("late", 61_000);
		expect(l.size).toBe(1);
	});

	it("refuses settings that would switch the limit off", () => {
		// Without these two lines the test passes when the class is missing: `new undefined` throws too.
		expect(typeof Limiter).toBe("function");
		expect(() => new Limiter(60_000, 60)).not.toThrow();
		for (const [w, m] of [[Number.NaN, 60], [60_000, Number.NaN], [0, 60], [60_000, 0], [-1, 60], [60_000, 1.5], [Number.POSITIVE_INFINITY, 60]]) {
			expect(() => new Limiter(w as number, m as number), `${w}/${m}`).toThrow();
		}
	});
});

describe("bans", () => {
	const ip = "198.51.100.7";
	const from = { "fly-client-ip": ip };

	it("never bans by itself, however often a limit is hit", async () => {
		server = await buildTestServer({ clientIpHeader: "fly-client-ip", ipLimits: { matches_per_day: 1 }, llm: new StubLlm() });
		const statuses: number[] = [];
		for (let i = 0; i < 30; i++) {
			const form = new FormData();
			form.set("url", "nope");
			statuses.push((await server.rawFetch("/api/match", { method: "POST", body: form, headers: from })).status);
		}
		// The first post is counted and refused for its content, the other 29 hit the daily limit.
		expect(statuses).toEqual([400, ...Array(29).fill(429)]);
		expect(server.ipGuard.listBans()).toEqual([]);
		expect((server.db.prepare("SELECT COUNT(*) AS n FROM ip_events WHERE kind = 'violation'").get() as { n: number }).n).toBe(0);
	});

	it("a ban set by hand blocks what a stranger posts and nothing else, in the shape of each surface", async () => {
		// WHY: a ban that covers pages, token holders, the admin API or a mail link locks out the wrong people.
		server = await buildTestServer({ clientIpHeader: "fly-client-ip" });
		server.ipGuard.ban(ip, 1, "manual");
		const { token } = server.issueToken();
		const routes = server.app.routes.filter((r) => r.method !== "ALL");
		expect(routes.length).toBeGreaterThan(20);
		const seen = new Set<string>();
		let blocked = 0;
		for (const r of routes) {
			const key = `${r.method} ${r.path}`;
			if (seen.has(key)) continue;
			seen.add(key);
			const path = r.path.replace(/:[A-Za-z_]+/g, "x").replace(/\*/g, "x");
			const body = r.method === "GET" || r.method === "HEAD" ? undefined : "{}";
			const res = await server.rawFetch(path, { method: r.method, body, headers: { ...from, "content-type": "application/json" } });
			const text = await res.text();
			const strangerPost = r.method === "POST" && (r.path.startsWith("/api/") || r.path.startsWith("/mcp"));
			if (!strangerPost) {
				expect(text, key).not.toMatch(/blocked/i);
				continue;
			}
			blocked++;
			expect(res.status, key).toBe(403);
			const json = JSON.parse(text);
			if (r.path.startsWith("/mcp")) {
				expect(json, key).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32009, data: { symbol: "rate_limited" } } });
				expect(json.error.data.retry_after_seconds, key).toBeGreaterThan(0);
			} else {
				expect(Object.keys(json), key).toEqual(["error"]);
				expect(typeof json.error, key).toBe("string");
			}
		}
		expect(blocked).toBeGreaterThanOrEqual(5);
		// A token holder behind the banned address is served, and the health check answers.
		const held = await server.request({ method: "tools/list", token, extraHeaders: from });
		expect(held.status).toBe(200);
		expect(held.body.result.tools.length).toBeGreaterThan(0);
		expect((await server.rawFetch("/healthz", { headers: from })).status).toBe(200);
		expect((await server.rawFetch("/", { headers: from })).status).toBe(200);
	});
});
