import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createPublicFetch, isPublicAddress } from "../../src/adapters/public_fetch.js";
import type { Claim } from "../../src/domain/types.js";
import {
	defaultClaims,
	emailAttestedEndorsement,
	identityClaim,
	publicProjectClaim,
	secondPublicProjectClaim,
} from "../fixtures/claims.js";
import { SEED, failures, generator } from "../helpers/generate.js";
import { type BuildTestServerOpts, type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

const LIMIT = 1_000_000;
const JSON_TYPE = "application/json";

async function start(options: BuildTestServerOpts = {}) {
	const server = await buildTestServer({
		claims: defaultClaims,
		llm: new StubLlm(),
		rateLimit: { window_ms: 60_000, max: LIMIT },
		ipLimits: { matches_per_day: LIMIT, questions_per_day: LIMIT },
		env: {
			MATCHES_PER_DAY_TOTAL: String(LIMIT),
			QUESTIONS_PER_DAY_TOTAL: String(LIMIT),
			QUERY_ANSWERS_PER_DAY_TOTAL: String(LIMIT),
		},
		...options,
	});
	onTestFinished(() => server.close());
	return server;
}

type Body = { type?: string; body?: string };
const json = (body: unknown): Body => ({ type: JSON_TYPE, body: JSON.stringify(body) });
const brokenMultipart = { type: "multipart/form-data; boundary=x", body: "--x\r\nbroken" };
const junkBodies: Body[] = [
	{},
	{ type: JSON_TYPE, body: "" },
	{ type: JSON_TYPE, body: "{" },
	json(null),
	json([]),
	json(1),
	json("x"),
	json({ a: { b: { c: [1, 2, { d: null }] } } }),
	json({
		email: 5,
		claim: null,
		type: "constructor",
		value: [],
		question: {},
		limit: "x",
		cursor: 7,
		name: [],
		challenge: {},
		code: 1.5,
		ip: {},
		expires_at: "nope",
		audience_hint: 9,
		visibility: "nope",
	}),
	{ type: "text/plain", body: "hello" },
	{ type: "application/x-www-form-urlencoded", body: "a=1&b=%zz&url=javascript:alert(1)" },
	brokenMultipart,
];

const junkIds = [
	"x",
	"%00",
	"..%2F..",
	"0",
	"a".repeat(300),
	"%F0%9F%98%80",
	"constructor",
	"null",
	"-1",
	"1e9",
];
const pathParameter = /:([\w]+)\??|\*/g;
const endorsement = {
	endorser_email: "reviewer@example.test",
	endorser_name: "Bob Müller",
	value: emailAttestedEndorsement.value,
};
const claimBody = {
	value: { text: "Built a reporting service." },
	visibility: "public",
	disclosure: "Built software.",
};

function adminBodies(server: TestServer) {
	return new Map<string, { body: Record<string, unknown>; status: number }>([
		["POST /admin/api/claims", { body: { type: "narrative", ...claimBody }, status: 201 }],
		[
			"PUT /admin/api/claims/:claim_id",
			{
				body: { ...claimBody, value: publicProjectClaim.value },
				status: 200,
			},
		],
		[
			"POST /admin/api/subject/verify/start",
			{
				body: { email: server.subject, method: "click_through_link" },
				status: 202,
			},
		],
		[
			"POST /admin/api/subject/change-email",
			{
				body: { new_email: "candidate@example.test" },
				status: 202,
			},
		],
		["POST /admin/api/endorsement/solicit", { body: endorsement, status: 202 }],
		[
			"POST /admin/api/tokens",
			{
				body: {
					expires_at: new Date(Date.now() + 86_400_000).toISOString(),
					audience_hint: "Hiring team",
					purpose: "Review experience",
				},
				status: 201,
			},
		],
		["POST /admin/api/cv/compose", { body: { job_description: "React Native" }, status: 200 }],
	]);
}

const routesWithoutBodies = new Set([
	"POST /admin/api/subject/verify/resend",
	"POST /admin/api/endorsement/:solicitation_id/resolicit",
	"DELETE /admin/api/claims/:claim_id",
	"DELETE /admin/api/tokens/:token_id",
]);

// A route with a prerequisite can document why the walk cannot get beyond it here.
const bodyRouteExceptions = new Map<string, string>();
const BEFORE_BODY = new Set([401, 403, 404, 429, 503]);

function realPathValues(server: TestServer) {
	const matchId = server.matches.create("An invented job description.", { kind: "text" });
	expect(
		server.matches.finish(
			matchId,
			{
				title: "Engineer",
				company: null,
				overall: 50,
				summary: "A fit.",
				categories: [],
				requirements: [],
			},
			[],
		),
	).toBe(true);
	const publicId = server.matches.published()[0]?.id;
	expect(publicId).toEqual(expect.any(String));
	const token = server.issueToken().token;
	const solicitation = server.subjects.createEndorsementChallenge(endorsement);
	return new Map<string, (path: string) => string | undefined | null>([
		["token", () => token],
		["id", (path) => (path.startsWith("/api/highscores/") ? publicId : matchId)],
		[
			"claim_id",
			() => {
				// Recreate the real claim after a DELETE so every request reaches the same handler.
				if (!server.claims.get(publicProjectClaim.claim_id))
					server.claims.insert(publicProjectClaim);
				return publicProjectClaim.claim_id;
			},
		],
		["token_id", () => server.issueToken().token_id],
		["solicitation_id", () => solicitation.solicitation_id],
	]);
}

describe("generated inputs: every route", () => {
	it("answers junk without status 500 and reaches every body reader", async () => {
		const llm = new StubLlm();
		const server = await start({ llm });
		const routes = new Map(
			server.app.routes
				.filter((route) => route.method !== "ALL")
				.map((route) => [`${route.method} ${route.path}`, route]),
		);
		const samples = adminBodies(server);
		const realValues = realPathValues(server);
		const statuses = new Map<string, Set<number>>();
		const bad = failures();
		let sent = 0;
		expect(routes.size).toBeGreaterThan(20);
		expect([...samples.keys()].filter((route) => !routes.has(route))).toEqual([]);
		const question = await server.request({
			method: "tools/call",
			params: { name: "query_career", arguments: { information_needed: "React Native" } },
		});
		expect(question.status).toBe(200);
		expect(question.body.result?.claims?.map((claim: Claim) => claim.claim_id).sort()).toEqual(
			[publicProjectClaim.claim_id, secondPublicProjectClaim.claim_id].sort(),
		);
		expect(llm.calls.filter((call) => call.kind === "answer")).toHaveLength(1);

		for (const [label, route] of routes) {
			const adminRoute = route.path.startsWith("/admin/api/");
			const canHaveBody = !["GET", "HEAD"].includes(route.method);
			const readsBody =
				["POST", "PUT", "PATCH"].includes(route.method) &&
				!routesWithoutBodies.has(label) &&
				(!route.path.startsWith("/mcp") || route.method === "POST");
			const sampledStatuses = new Set<number>();
			statuses.set(label, sampledStatuses);

			async function send(path: string, body: Body, authorized: boolean, expected?: number) {
				const headers = new Headers();
				if (body.type) headers.set("content-type", body.type);
				if (authorized) headers.set("authorization", `Bearer ${server.adminToken}`);
				const res = await server.rawFetch(path, { method: route.method, headers, body: body.body });
				await res.arrayBuffer();
				sent++;
				sampledStatuses.add(res.status);
				if (
					(res.status >= 500 && res.status !== 503) ||
					res.status === 429 ||
					(expected !== undefined && res.status !== expected)
				) {
					bad.add(
						`${label}, ${authorized ? "with" : "without"} admin authorization, body ${JSON.stringify(body.body?.slice(0, 120))}: ${res.status}${expected === undefined ? "" : `, expected ${expected}`}`,
					);
				}
			}

			const names = [...route.path.matchAll(pathParameter)].flatMap((match) =>
				match[1] ? [match[1]] : [],
			);
			for (const name of names) {
				if (!realValues.has(name)) throw new Error(`${label} needs a real :${name} value`);
			}
			const realPath = () =>
				route.path.replace(pathParameter, (_match, name?: string) => {
					if (!name) return "route-tail";
					const value = realValues.get(name)?.(route.path);
					if (!value) throw new Error(`${label} needs a real :${name} value`);
					return encodeURIComponent(value);
				});
			const args = "?limit=x&cursor=%00&since=nope";
			const paths = names.length
				? junkIds.map((id) => route.path.replace(pathParameter, id))
				: [route.path];
			for (const path of paths) {
				for (const body of canHaveBody ? junkBodies : [{}]) {
					await send(path + args, body, false);
					if (adminRoute) await send(path + args, body, true);
				}
			}
			if (names.length) {
				for (const body of canHaveBody ? junkBodies : [{}]) {
					await send(realPath(), body, adminRoute);
				}
			}

			const sample = samples.get(label);
			if (adminRoute && readsBody && !sample) throw new Error(`${label} needs a valid body`);
			if (sample) {
				await send(realPath(), json(sample.body), true, sample.status);
				await send(realPath(), json(null), true, 400);
				for (const field of Object.keys(sample.body)) {
					for (const value of [1, {}, "unexpected\nline"]) {
						await send(realPath(), json({ ...sample.body, [field]: value }), true);
					}
				}
			}
			if (label === "POST /api/match") await send(realPath(), brokenMultipart, false, 400);
			if (readsBody && [...sampledStatuses].every((status) => BEFORE_BODY.has(status))) {
				const reason = bodyRouteExceptions.get(label);
				if (!reason)
					bad.add(
						`${label} never reached its body reader (statuses: ${[...sampledStatuses].sort()})`,
					);
			}
		}

		expect([...statuses].filter(([, observed]) => observed.size === 0)).toEqual([]);
		expect(sent).toBeGreaterThan(500);
		expect(bad.shown()).toEqual([]);
	}, 60_000);
});

describe("generated inputs: the MCP route", () => {
	const confidential: Claim = {
		...publicProjectClaim,
		claim_id: "clm_internal_generated",
		visibility: "confidential",
		value: { ...publicProjectClaim.value, name: "Internal Observatory" },
		disclosure: "Built a reporting service.",
	};
	const claims = [...defaultClaims, confidential];
	const hidden = claims.filter((c) => c.visibility !== "public");
	const open = claims.filter((c) => c.visibility === "public");

	it("answers every body with a JSON-RPC message", async () => {
		const server = await start();
		const g = generator(SEED);
		const bad = failures();
		const leaf = () => g.pick([null, true, 0, -1, 1.5, "", "x", "tools/call", "2.0", [], {}]);
		const value = (depth: number): unknown => {
			if (depth === 0 || g.next() < 0.3) return leaf();
			if (g.next() < 0.5) return Array.from({ length: g.int(4) }, () => value(depth - 1));
			const o: Record<string, unknown> = {};
			for (const k of [
				"jsonrpc",
				"id",
				"method",
				"params",
				"name",
				"arguments",
				"uri",
				"constructor",
			])
				if (g.next() < 0.4) o[k] = value(depth - 1);
			return o;
		};
		const bodies = [
			"",
			"{",
			"null",
			"[]",
			"nul",
			'{"jsonrpc":"2.0"}',
			"\u0000",
			"[{}]",
			"1",
			'"x"',
		];
		for (let i = 0; i < 400; i++) bodies.push(JSON.stringify(value(3)));
		for (const body of bodies) {
			const res = await server.rawFetch("/mcp", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body,
			});
			const text = await res.text();
			let ok = text === "" && res.status === 202;
			try {
				const parsed = JSON.parse(text);
				const one = (
					m: { jsonrpc?: unknown; result?: unknown; error?: { code?: unknown } } | null,
				) => m?.jsonrpc === "2.0" && (m.result !== undefined || typeof m.error?.code === "number");
				ok ||= Array.isArray(parsed) ? parsed.length > 0 && parsed.every(one) : one(parsed);
			} catch {
				// not JSON: stays not ok unless it was the empty 202
			}
			if (!ok)
				bad.add(
					`status ${res.status}, answer ${JSON.stringify(text.slice(0, 50))}, body ${body.slice(0, 60)}`,
				);
		}
		expect(bad.shown()).toEqual([]);
	});

	it("shows a caller only what the caller may see, whatever the arguments are", async () => {
		// WHY: visibility is the product's promise. It has to hold for every argument, not for the
		// handful of calls that the example tests make.
		const server = await start({ claims });
		const { token } = server.issueToken();
		const g = generator(SEED);
		const bad = failures();
		const words = claims.flatMap((c) => JSON.stringify(c.value).match(/[A-Za-z]{4,}/g) ?? []);
		expect(words.length).toBeGreaterThan(0);
		expect(new Set(hidden.map((claim) => claim.visibility))).toEqual(
			new Set(["permissioned", "confidential", "private"]),
		);
		const types = [...new Set(claims.map((c) => c.type)), "nope", ""];
		const cursors = new Set<string>();
		const call = (name: string, args: unknown, token?: string) =>
			server.request({ method: "tools/call", params: { name, arguments: args }, token });
		const first = await call("list_claims", { limit: 1 });
		const firstCursor = first.body.result?.next_cursor;
		expect(first.body.result?.claims?.map((claim: Claim) => claim.claim_id)).toEqual([
			identityClaim.claim_id,
		]);
		expect(firstCursor).toEqual(expect.any(String));
		cursors.add(firstCursor);
		const seenCursors = new Set<string>();

		// The handler must still enforce visibility if the repository supplies an unchecked row.
		const realList = server.claims.list.bind(server.claims);
		const list = vi
			.spyOn(server.claims, "list")
			.mockImplementationOnce((opts) => [confidential, ...realList(opts)]);
		try {
			const replay = await call("list_claims", { limit: 1, cursor: firstCursor });
			const ids = replay.body.result?.claims?.map((claim: Claim) => claim.claim_id);
			expect(ids).toEqual([publicProjectClaim.claim_id]);
			seenCursors.add(firstCursor);
		} finally {
			list.mockRestore();
		}

		let openSeen = 0;
		for (let i = 0; i < 600; i++) {
			const params = g.pick([
				{
					name: "list_claims",
					arguments: {
						type: g.pick([undefined, ...types]),
						limit: g.pick([undefined, 1, 2, 500]),
						cursor: g.pick([undefined, "x", "", ...cursors]),
						since: g.pick([undefined, "2000-01-01T00:00:00Z", "2999-01-01T00:00:00Z"]),
					},
				},
				{ name: "get_claim", arguments: { claim_id: g.pick(claims).claim_id } },
				{
					name: "query_career",
					arguments: { information_needed: `${g.pick(words)} ${g.pick(words)} ${g.pick(words)}` },
				},
			]);
			const withToken = g.next() < 0.5;
			if (
				params.name === "list_claims" &&
				params.arguments.cursor &&
				cursors.has(params.arguments.cursor)
			)
				seenCursors.add(params.arguments.cursor);
			const res = await server.request({
				method: "tools/call",
				params,
				token: withToken ? token : undefined,
			});
			const text = JSON.stringify(res.body);
			// The test helper has already put structuredContent in the place of result.
			if (typeof res.body?.result?.next_cursor === "string")
				cursors.add(res.body.result.next_cursor);
			for (const c of hidden) {
				const allowed = withToken && c.visibility === "permissioned";
				if (!allowed && text.includes(c.claim_id) && params.name !== "get_claim")
					bad.add(
						`${c.visibility} claim ${c.claim_id} in the answer to ${JSON.stringify(params)}${withToken ? " with a token" : ""}`,
					);
				if (!allowed && text.includes(JSON.stringify(c.value)))
					bad.add(
						`value of ${c.visibility} claim ${c.claim_id} in the answer to ${JSON.stringify(params)}${withToken ? " with a token" : ""}`,
					);
			}
			if (open.some((c) => text.includes(c.claim_id))) openSeen++;
		}
		expect(seenCursors.size).toBeGreaterThan(0);
		expect(openSeen).toBeGreaterThan(100);
		expect(bad.shown()).toEqual([]);
	});
});

describe("generated inputs: the link a stranger submits", () => {
	// WHY: the page puts the stored link into a link element, and the server opens the link itself.
	// Only http and https may ever be stored, and the server may not fetch from its own network.
	it("stores no assessment and opens no connection for a link that is not http(s) or leads inside", async () => {
		// A real page on this machine: if a check is missing, the fetch succeeds and an assessment is stored.
		let hits = 0;
		const inside = http.createServer((_req, res) => {
			hits++;
			res
				.writeHead(200, { "content-type": "text/html" })
				.end(`<p>${"Senior engineer wanted. ".repeat(20)}</p>`);
		});
		await new Promise<void>((resolve, reject) => {
			inside.once("error", reject);
			inside.listen(0, "127.0.0.1", resolve);
		});
		onTestFinished(() => new Promise<void>((resolve) => inside.close(() => resolve())));
		const port = (inside.address() as AddressInfo).port;
		// The real fetcher on purpose: its checks are the rule under test. No name here needs the network.
		const server = await start({
			publicFetch: createPublicFetch(isPublicAddress, { ports: [port] }),
		});
		const g = generator(SEED);
		const bad = failures();
		const schemes = [
			"javascript:",
			"JaVaScRiPt:",
			"data:text/html,",
			"file:///",
			"ftp://",
			"vbscript:",
			"blob:",
			"about:",
			"ws://",
			"gopher://",
		];
		const insideHosts = [
			"127.0.0.1",
			"localhost",
			"2130706433",
			"127.1",
			"0x7f.0.0.1",
			"[::ffff:127.0.0.1]",
			"[::ffff:7f00:1]",
			"0.0.0.0",
		];
		const links: string[] = [];
		for (let i = 0; i < 60; i++)
			links.push(`${g.pick(schemes)}${g.text([..."alert(1)/x.y#?"], 12)}`);
		for (const host of insideHosts)
			links.push(
				`http://${host}:${port}/job`,
				`http://${host}:${port}/${g.text([..."abc/?=&"], 10)}`,
			);
		expect(links.length).toBeGreaterThan(70);
		for (const url of links) {
			const form = new FormData();
			form.set("url", url);
			const res = await server.rawFetch("/api/match", { method: "POST", body: form });
			const expected = URL.canParse(url.trim()) ? 422 : 400;
			if (res.status !== expected) bad.add(`${url} -> status ${res.status}, expected ${expected}`);
			await res.arrayBuffer();
		}
		const stored = (server.db.prepare("SELECT COUNT(*) AS n FROM matches").get() as { n: number })
			.n;
		expect(bad.shown()).toEqual([]);
		expect(stored).toBe(0);
		expect(hits).toBe(0);
	}, 60_000);
});
