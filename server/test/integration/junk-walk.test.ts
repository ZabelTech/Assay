import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { createPublicFetch, isPublicAddress } from "../../src/adapters/public_fetch.js";
import type { Claim } from "../../src/domain/types.js";
import {
	defaultClaims,
	emailAttestedEndorsement,
	identityClaim,
	publicProjectClaim,
} from "../fixtures/claims.js";
import { SEED, failures, generator } from "../helpers/generate.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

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
