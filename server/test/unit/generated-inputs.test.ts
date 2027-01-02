import { isIP } from "node:net";
import { describe, expect, it } from "vitest";
import { isPublicAddress } from "../../src/adapters/public_fetch.js";
import { CairnError } from "../../src/domain/errors.js";
import { parseClaim } from "../../src/domain/validators.js";
import { htmlToText } from "../../src/match/job_source.js";
import { extractToken } from "../../src/mcp/auth.js";
import { normalizeIp } from "../../src/mcp/client_ip.js";
import { decodeCursor, encodeCursor } from "../../src/storage/claims.repo.js";
import { identityClaim } from "../fixtures/claims.js";
import { SEED, failures, generator } from "../helpers/generate.js";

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
				kinds.add(
					err instanceof CairnError
						? `${err.symbol}: ${err.message}`
						: `${(err as Error).constructor.name}: ${(err as Error).message}`,
				);
			}
		}
		expect([...kinds]).toEqual(["malformed_input: invalid cursor"]);
		expect(decodeCursor(encodeCursor(identityClaim))).toEqual({
			created_at: identityClaim.created_at,
			claim_id: identityClaim.claim_id,
		});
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
