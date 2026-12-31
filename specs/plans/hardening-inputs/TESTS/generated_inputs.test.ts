// Prototype of the generated-input tests (planning session, 30 December 2026).
// It ran on the tree right after the scope cut: 14 cases, 8 pass, 6 fail. Each failing case names
// the task that removes the defect before you start, so on your tree all 14 should pass. A case
// that fails on your tree shows a defect in a file that is not yours: report it, do not weaken the case.
//
// Fails after the cut, and who fixes it:
//   normalizeIp, spellings of an IPv4-mapped address      EDGE2
//   htmlToText, letters whose lower-case form is longer   MATCHIN
//   htmlToText, deeply nested embedded data               MATCHIN
//   parseClaim, type names that are object properties     CLAIMS
//   MCP route, the body `null`                            MCP
//   five admin routes, a JSON body `null`                 ERRORS (one body reader)
//   route walk, a JSON body `null` or a junk query        seven routes, see the end of this file
//
// The eight cases that pass can fail: nine faults planted under them were each caught by the case
// meant for it (permissioned without a token, two tokens and the first one wins, an IP literal not
// checked, resolved addresses not checked, 6to4 counted as public, the key taken from the full IPv6
// address, a cursor without separator accepted, query_career searching every claim, the link branch
// storing without fetching). Run time of the file: 4 to 7 seconds.
//
// Three gaps to close when you move it. (1) The route walk stays blind to two planted crashes, in
// the upload handler (no model: 503 before the body is read) and in the PUT handler of a claim
// (junk ids only: 404 before the body is read). Your brief says how to extend it. (2) The link case
// has to pass the port of its local server, or the port rule refuses every link before an address is
// checked. The call below does so. (3) The fixture file has no confidential claim: the visibility
// case needs its own list with one.
// The committed files keep none of these planning notes and no task id.
//
// Split it when you move it: the generator into server/test/helpers/generate.ts, the cases on pure
// functions into server/test/unit/generated-inputs.test.ts, the cases that go through the app into
// server/test/integration/junk-walk.test.ts. Names of helpers and tool arguments are those of the
// tree after the cut; use what your tree has.
import http from "node:http";
import { type AddressInfo, isIP } from "node:net";
import { describe, expect, it } from "vitest";
import { createPublicFetch, isPublicAddress } from "../../src/adapters/public_fetch.js";
import { parseClaim } from "../../src/domain/validators.js";
import { htmlToText } from "../../src/match/job_source.js";
import { extractToken } from "../../src/mcp/auth.js";
import { normalizeIp } from "../../src/mcp/client_ip.js";
import { decodeCursor } from "../../src/storage/claims.repo.js";
import { defaultClaims } from "../fixtures/claims.js";
import { buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

// ---------------------------------------------------------------- generator (helpers/generate.ts)

// The same seed gives the same inputs on every machine. SEED=<number> tries other inputs.
const SEED = Number(process.env.SEED ?? 20261230);

function generator(seed: number) {
	let a = seed >>> 0;
	const next = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const int = (n: number) => Math.floor(next() * n);
	const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)] as T;
	const text = (alphabet: readonly string[], max: number) =>
		Array.from({ length: int(max + 1) }, () => pick(alphabet)).join("");
	return { next, int, pick, text };
}

// Collects the inputs that break a rule and shows the first few together with the seed.
function failures() {
	const list: string[] = [];
	return {
		add: (line: string) => list.push(line),
		shown: () => (list.length === 0 ? [] : [`seed ${SEED}`, ...new Set(list)].slice(0, 6)),
	};
}

const hex = (n: number) => n.toString(16);

// Every way to write the IPv4 address a.b.c.d as an IPv4-mapped IPv6 address.
function mappedSpellings([a, b, c, d]: number[]): string[] {
	const hi = hex(((a as number) << 8) | (b as number));
	const lo = hex(((c as number) << 8) | (d as number));
	return [
		`::ffff:${a}.${b}.${c}.${d}`,
		`::FFFF:${a}.${b}.${c}.${d}`,
		`::ffff:${hi}:${lo}`,
		`0:0:0:0:0:ffff:${a}.${b}.${c}.${d}`,
		`0:0:0:0:0:ffff:${hi}:${lo}`,
		`0000:0000:0000:0000:0000:ffff:${hi.padStart(4, "0")}:${lo.padStart(4, "0")}`,
	];
}

// Four ways to write one IPv6 address given as eight groups.
function v6Spellings(groups: number[]): string[] {
	const full = groups.map(hex).join(":");
	const out = [full, groups.map((g) => hex(g).padStart(4, "0")).join(":"), full.toUpperCase()];
	if (/(^|:)0(:0)+(:|$)/.test(full)) out.push(full.replace(/(^|:)0(:0)+(:|$)/, "::"));
	return out;
}

// ---------------------------------------------------------------- pure functions (unit file)

describe("generated inputs: the address a limit is counted on", () => {
	// WHY: limits and bans are kept per address. A second spelling of one address is a second budget.
	it("gives every spelling of an IPv4-mapped address the plain IPv4 address", () => {
		const g = generator(SEED);
		const bad = failures();
		for (let i = 0; i < 300; i++) {
			const v4 = [g.int(256), g.int(256), g.int(256), g.int(256)];
			for (const s of mappedSpellings(v4))
				if (normalizeIp(s) !== v4.join(".")) bad.add(`${s} -> ${normalizeIp(s)}`);
		}
		expect(bad.shown()).toEqual([]);
	});

	it("gives one key to a /64 in every spelling, and another key to the next /64", () => {
		const g = generator(SEED);
		const bad = failures();
		for (let i = 0; i < 300; i++) {
			const groups = Array.from({ length: 8 }, () => (g.next() < 0.3 ? 0 : g.int(65536)));
			groups[0] = 0x2000 + g.int(0x1000);
			const key = normalizeIp(groups.map(hex).join(":"));
			for (const s of v6Spellings(groups))
				if (normalizeIp(s) !== key) bad.add(`${s} -> ${normalizeIp(s)}, expected ${key}`);
			const neighbour = [
				...groups.slice(0, 4),
				g.int(65536),
				g.int(65536),
				g.int(65536),
				g.int(65536),
			];
			if (normalizeIp(neighbour.map(hex).join(":")) !== key)
				bad.add(`same /64, other key: ${neighbour.map(hex).join(":")}`);
			const other = [...groups];
			other[3] = ((other[3] as number) + 1) % 65536;
			if (normalizeIp(other.map(hex).join(":")) === key)
				bad.add(`other /64, same key: ${other.map(hex).join(":")}`);
		}
		expect(bad.shown()).toEqual([]);
	});

	it("returns a key that normalises to itself, for any text", () => {
		const g = generator(SEED);
		const bad = failures();
		const alphabet = [
			"0",
			"1",
			"9",
			"a",
			"f",
			"g",
			":",
			"::",
			".",
			"%",
			"/",
			" ",
			"ffff",
			"[",
			"]",
			"-",
			"\u0130",
			"\n",
		];
		for (let i = 0; i < 3000; i++) {
			const s = g.text(alphabet, 12);
			try {
				const once = normalizeIp(s);
				if (normalizeIp(once) !== once)
					bad.add(`${JSON.stringify(s)} -> ${once} -> ${normalizeIp(once)}`);
			} catch (err) {
				bad.add(`throws on ${JSON.stringify(s)}: ${(err as Error).message}`);
			}
		}
		expect(bad.shown()).toEqual([]);
	});
});

describe("generated inputs: which addresses the link fetcher may reach", () => {
	// WHY: a stranger chooses the link. An IPv6 address that carries an IPv4 address inside reaches
	// the IPv4 network behind a translator, so none of these forms may count as public.
	it("treats no IPv6 form that carries an IPv4 address as public", () => {
		const g = generator(SEED);
		const bad = failures();
		for (let i = 0; i < 300; i++) {
			const v4 = [g.int(256), g.int(256), g.int(256), g.int(256)];
			const [a, b, c, d] = v4 as [number, number, number, number];
			const hi = hex((a << 8) | b);
			const lo = hex((c << 8) | d);
			const forms = [
				...mappedSpellings(v4),
				`64:ff9b::${hi}:${lo}`,
				`64:ff9b::${a}.${b}.${c}.${d}`,
				`2002:${hi}:${lo}::`,
				`2002:${hi}:${lo}::1`,
				`::${a}.${b}.${c}.${d}`,
				`::${hi}:${lo}`,
				`2001:0:${hi}:${lo}::1`,
			];
			for (const s of forms) if (isPublicAddress(s)) bad.add(s);
		}
		expect(bad.shown()).toEqual([]);
	});

	it("gives one answer for every spelling and never throws on an address", () => {
		const g = generator(SEED);
		const bad = failures();
		for (let i = 0; i < 500; i++) {
			const groups = Array.from({ length: 8 }, () => (g.next() < 0.3 ? 0 : g.int(65536)));
			if (g.next() < 0.7) groups[0] = 0x2000 + g.int(0x2000);
			const answers = new Set(v6Spellings(groups).map((s) => isPublicAddress(s)));
			if (answers.size > 1) bad.add(`spellings disagree: ${groups.map(hex).join(":")}`);
		}
		const alphabet = [
			"0",
			"1",
			"9",
			"a",
			"f",
			":",
			"::",
			".",
			"%",
			"eth0",
			"ffff",
			"2001",
			"fe80",
			"255",
			"256",
		];
		let addresses = 0;
		for (let i = 0; i < 5000; i++) {
			const s = g.text(alphabet, 9);
			if (isIP(s) === 0) continue;
			addresses++;
			try {
				isPublicAddress(s);
			} catch (err) {
				bad.add(`throws on ${JSON.stringify(s)}: ${(err as Error).message}`);
			}
		}
		expect(addresses).toBeGreaterThan(50);
		expect(bad.shown()).toEqual([]);
	});
});

describe("generated inputs: the page a stranger's link leads to", () => {
	// WHY: the text goes to the model as the job description. Script and style bodies are not text,
	// and a page must not be able to stop the parser.
	it("drops the body of hidden elements and keeps the visible text, whatever stands around them", () => {
		const g = generator(SEED);
		const bad = failures();
		const parts = [
			"<",
			">",
			"</",
			"/>",
			"&",
			"&#",
			"&#x",
			";",
			"script",
			"SCRIPT",
			"style",
			"p",
			"div",
			" ",
			"\n",
			"\u0130",
			"a",
			'"',
			"'",
			"=",
			"type",
			"application/ld+json",
			"{",
			"}",
			"[",
			"]",
			":",
			",",
			"<p>",
			"text",
		];
		for (let i = 0; i < 4000; i++) {
			const tag = g.pick(["script", "SCRIPT", "Script", "style", "STYLE", "noscript", "template"]);
			const before = g.pick(["", "\u0130".repeat(1 + g.int(5)), "<p>", "&amp;", "<div class='x'>"]);
			const html = `${before}<p>VISIBLE${i}</p><${tag}>HIDDEN${i}</${tag}><p>AFTER${i}</p>`;
			try {
				const out = htmlToText(html);
				if (out.includes(`HIDDEN${i}`)) bad.add(`hidden text returned: ${JSON.stringify(html)}`);
				if (!out.includes(`VISIBLE${i}`) || !out.includes(`AFTER${i}`))
					bad.add(`visible text lost: ${JSON.stringify(html)}`);
				htmlToText(g.text(parts, 30));
			} catch (err) {
				bad.add(`throws on ${JSON.stringify(html)}: ${(err as Error).message}`);
			}
		}
		expect(bad.shown()).toEqual([]);
	});

	it("reads a page whose embedded data is nested to any depth", () => {
		const bad = failures();
		for (const depth of [10, 1000, 20_000, 100_000]) {
			const deep = "[".repeat(depth) + "]".repeat(depth);
			for (const json of [deep, `{"@type":"JobPosting","description":${deep}}`]) {
				try {
					htmlToText(
						`<p>${"word ".repeat(60)}</p><script type="application/ld+json">${json}</script>`,
					);
				} catch (err) {
					bad.add(`depth ${depth}, ${json.slice(0, 20)}: ${(err as Error).message}`);
				}
			}
		}
		expect(bad.shown()).toEqual([]);
	});
});

describe("generated inputs: the three places a token can stand in", () => {
	// WHY: two different tokens in one request must never be resolved by picking one of them.
	function request(header?: string, query?: string, path?: string, referer?: string): Request {
		const url = `http://server.invalid/mcp${path === undefined ? "" : `/t/${path}`}${query === undefined ? "" : `?t=${query}`}`;
		const headers: Record<string, string> = {};
		if (header !== undefined) headers.authorization = `Bearer ${header}`;
		if (referer !== undefined) headers.referer = `http://server.invalid/mcp?t=${referer}`;
		return new Request(url, { headers });
	}

	it("accepts one token in any combination of places and refuses two different ones", () => {
		const g = generator(SEED);
		const bad = failures();
		const alphabet = [..."ABCXYZabcxyz0189-_"];
		for (let i = 0; i < 2000; i++) {
			const a = `a${g.text(alphabet, 30)}`;
			const b = `b${g.text(alphabet, 30)}`;
			const places = [g.next() < 0.5, g.next() < 0.5, g.next() < 0.5] as const;
			const used = places.filter(Boolean).length;
			const same = extractToken(
				request(places[0] ? a : undefined, places[1] ? a : undefined, places[2] ? a : undefined, b),
			);
			if (
				used === 0 ? same.token !== undefined || same.mismatch : same.token !== a || same.mismatch
			)
				bad.add(`one token ${a} in ${places}: ${JSON.stringify(same)}`);
			if (used >= 2) {
				const odd = places.indexOf(true);
				const mixed = extractToken(
					request(
						places[0] ? (odd === 0 ? b : a) : undefined,
						places[1] ? (odd === 1 ? b : a) : undefined,
						places[2] ? a : undefined,
					),
				);
				if (!mixed.mismatch || mixed.token !== undefined)
					bad.add(`two tokens in ${places}: ${JSON.stringify(mixed)}`);
			}
		}
		expect(bad.shown()).toEqual([]);
	});
});

describe("generated inputs: values that only the server should have made", () => {
	it("turns any cursor text into a position or into the error 'invalid cursor'", () => {
		const g = generator(SEED);
		const kinds = new Set<string>();
		const alphabet = [..."abcXYZ019-_|=+/ %\u0130"];
		for (let i = 0; i < 3000; i++) {
			try {
				decodeCursor(g.text(alphabet, 30));
			} catch (err) {
				kinds.add(`${(err as Error).constructor.name}: ${(err as Error).message}`);
			}
		}
		expect([...kinds]).toEqual(["Error: invalid cursor"]);
	});

	it("refuses a claim of any type name with a validation error, never with a programming error", () => {
		const bad = failures();
		const types = [
			"constructor",
			"toString",
			"__proto__",
			"hasOwnProperty",
			"valueOf",
			"x:a",
			"identity",
			"nope",
			"",
			"x:",
			"X:Y",
		];
		let refused = 0;
		for (const type of types) {
			for (const value of [{}, null, [], "s", 1, { name: "n" }]) {
				try {
					parseClaim({
						claim_id: "clm_x",
						subject: "a@example.com",
						type,
						value,
						attestation: { level: "self_attested" },
						visibility: "public",
						created_at: "2026-01-01T00:00:00Z",
						updated_at: "2026-01-01T00:00:00Z",
					});
				} catch (err) {
					refused++;
					if (err instanceof TypeError || err instanceof RangeError)
						bad.add(`type ${JSON.stringify(type)}: ${(err as Error).message}`);
				}
			}
		}
		expect(refused).toBeGreaterThan(30);
		expect(bad.shown()).toEqual([]);
	});
});

// ---------------------------------------------------------------- through the app (integration file)

describe("generated inputs: every route", () => {
	// WHY: status 500 means the server made a mistake. Junk from a caller is the caller's mistake and
	// has to be answered as such, on every route, also on one added next year.
	it("answers junk without status 500", async () => {
		const server = await buildTestServer({ claims: defaultClaims });
		const routes = server.app.routes.filter((r) => r.method !== "ALL");
		const params = [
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
		const bodies: { type?: string; body?: string }[] = [
			{},
			{ type: "application/json", body: "" },
			{ type: "application/json", body: "{" },
			{ type: "application/json", body: "null" },
			{ type: "application/json", body: "[]" },
			{ type: "application/json", body: "1" },
			{ type: "application/json", body: '"x"' },
			{ type: "application/json", body: '{"a":{"b":{"c":[1,2,{"d":null}]}}}' },
			{
				type: "application/json",
				body: JSON.stringify({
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
			},
			{ type: "text/plain", body: "hello" },
			{ type: "application/x-www-form-urlencoded", body: "a=1&b=%zz&url=javascript:alert(1)" },
			{ type: "multipart/form-data; boundary=x", body: "--x\r\nbroken" },
		];
		const bad = failures();
		let sent = 0;
		// Requests with the admin token that got past the gate. If a route in the walk can revoke the
		// token, every later request tests only the gate: give such a route a fresh token.
		let pastGate = 0;
		for (const route of routes) {
			for (const param of params) {
				const path = route.path.replace(/:[A-Za-z_]+\??|\*/g, param);
				for (const b of bodies) {
					if ((route.method === "GET" || route.method === "HEAD") && b.body !== undefined) continue;
					for (const admin of [false, true]) {
						const headers: Record<string, string> = {};
						if (b.type) headers["content-type"] = b.type;
						if (admin) headers.authorization = `Bearer ${server.adminToken}`;
						const res = await server.rawFetch(`${path}?limit=x&cursor=%00&since=nope`, {
							method: route.method,
							headers,
							body: b.body,
						});
						await res.arrayBuffer();
						sent++;
						if (admin && route.path.startsWith("/admin/api/") && res.status !== 401) pastGate++;
						if (res.status === 500)
							bad.add(
								`${route.method} ${route.path}${admin ? " with the admin token" : ""}, body ${b.body === undefined ? "none" : JSON.stringify(b.body.slice(0, 40))}`,
							);
					}
				}
			}
		}
		server.close();
		expect(routes.length).toBeGreaterThan(20);
		expect(sent).toBeGreaterThan(2000);
		expect(pastGate).toBeGreaterThan(500);
		expect(bad.shown()).toEqual([]);
	}, 60_000);
});

describe("generated inputs: the MCP route", () => {
	const hidden = defaultClaims.filter((c) => c.visibility !== "public");
	const open = defaultClaims.filter((c) => c.visibility === "public");

	it("answers every body with a JSON-RPC message", async () => {
		const server = await buildTestServer({
			claims: defaultClaims,
			rateLimit: { window_ms: 60_000, max: 1_000_000 },
		});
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
		server.close();
		expect(bad.shown()).toEqual([]);
	});

	it("shows a caller only what the caller may see, whatever the arguments are", async () => {
		// WHY: visibility is the product's promise. It has to hold for every argument, not for the
		// handful of calls that the example tests make.
		const server = await buildTestServer({
			claims: defaultClaims,
			rateLimit: { window_ms: 60_000, max: 1_000_000 },
		});
		const { token } = server.issueToken();
		const g = generator(SEED);
		const bad = failures();
		const words = defaultClaims.flatMap(
			(c) => JSON.stringify(c.value).match(/[A-Za-z]{4,}/g) ?? [],
		);
		const types = [...new Set(defaultClaims.map((c) => c.type)), "nope", ""];
		const cursors: unknown[] = [undefined, "x", ""];
		let openSeen = 0;
		for (let i = 0; i < 600; i++) {
			const params = g.pick([
				{
					name: "list_claims",
					arguments: {
						type: g.pick([undefined, ...types]),
						limit: g.pick([undefined, 1, 2, 500]),
						cursor: g.pick(cursors),
						since: g.pick([undefined, "2000-01-01T00:00:00Z", "2999-01-01T00:00:00Z"]),
					},
				},
				{ name: "get_claim", arguments: { claim_id: g.pick(defaultClaims).claim_id } },
				{
					name: "query_career",
					arguments: { information_needed: `${g.pick(words)} ${g.pick(words)} ${g.pick(words)}` },
				},
			]);
			const withToken = g.next() < 0.5;
			const res = await server.request({
				method: "tools/call",
				params,
				token: withToken ? token : undefined,
			});
			const text = JSON.stringify(res.body);
			// The test helper has already put structuredContent in the place of result.
			if (res.body?.result?.next_cursor) cursors.push(res.body.result.next_cursor);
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
		server.close();
		expect(hidden.length).toBeGreaterThan(1);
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
		await new Promise<void>((r) => inside.listen(0, "127.0.0.1", r));
		const port = (inside.address() as AddressInfo).port;
		// The real fetcher on purpose: its checks are the rule under test. No name here needs the network.
		const server = await buildTestServer({
			claims: defaultClaims,
			llm: new StubLlm([]),
			publicFetch: createPublicFetch(isPublicAddress, { ports: [port] }),
			ipLimits: { matches_per_day: 1_000_000 },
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
		for (const url of links) {
			const form = new FormData();
			form.set("url", url);
			const res = await server.rawFetch("/api/match", { method: "POST", body: form });
			if (res.status !== 422 && res.status !== 400) bad.add(`${url} -> status ${res.status}`);
			await res.arrayBuffer();
		}
		const stored = (server.db.prepare("SELECT COUNT(*) AS n FROM matches").get() as { n: number })
			.n;
		server.close();
		await new Promise((r) => inside.close(r));
		expect(links.length).toBeGreaterThan(70);
		expect(bad.shown()).toEqual([]);
		expect(stored).toBe(0);
		expect(hits).toBe(0);
	}, 60_000);
});

// Routes that answered status 500 in the walk on the tree after the cut (56 routes, 7,280 requests):
//   POST /mcp, POST /mcp/t/:token, POST /mcp/t/:token/*      body null, no token needed
//   POST /admin/api/subject/verify/complete                  body null, no token needed
//   POST /admin/api/subject/verify/start                     body null, admin token
//   POST /admin/api/subject/change-email                     body null, admin token
//   POST /admin/api/endorsement/solicit                      body null, admin token
//   POST /admin/api/tokens                                   body null, admin token
//   GET  /admin/api/claims                                   query limit=x and a junk cursor, admin token
