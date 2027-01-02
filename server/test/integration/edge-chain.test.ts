// What a request costs before a route runs. Everything that needs no body stands in front of the
// one default limit, because the limit itself reads a body that has no Content-Length. The walk
// reads the route list at run time, so a route added tomorrow is measured without a new test.
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { afterEach, describe, expect, it } from "vitest";
import { ADMIN_MAX_BODY_BYTES, OPEN_ADMIN_ROUTES } from "../../src/admin/routes.js";
import { defaultClaims } from "../fixtures/claims.js";
import { type BuildTestServerOpts, type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

const MIB = 1024 * 1024;
const CHUNK = 65_536;
// Numbers of their own, so that a changed limit in the code does not move the test with it.
const DEFAULT_LIMIT = 131_072;
const UPLOAD_LIMIT = 5_252_880;

let server: TestServer;
afterEach(() => server?.close());
const start = async (opts: BuildTestServerOpts = {}) => {
	server = await buildTestServer({ claims: defaultClaims, ...opts });
};

// A body without Content-Length, in chunks of 64 KiB, that counts what the server pulled from it.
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

const send = (
	method: string,
	path: string,
	body: RequestInit["body"],
	headers: Record<string, string> = {},
) => server.rawFetch(path, { method, body, headers, duplex: "half" } as RequestInit);

describe("checks that need no body come before the body", () => {
	it("a closed server reads nothing from a caller without a valid token", async () => {
		// WHY: MCP_PUBLIC=false promises that a stranger costs nothing.
		await start({ mcpPublic: false });
		for (const path of [
			"/mcp",
			"/mcp/t/not-a-token",
			"/mcp/t/not-a-token/x",
			"/mcp?t=not-a-token",
		]) {
			const { body, pulled } = upload(2 * MIB);
			const res = await send("POST", path, body);
			expect([path, res.status, pulled.bytes]).toEqual([path, 401, 0]);
		}
	});

	it("a closed server names the scheme it wants, for every method", async () => {
		// WHY: a client learns from this header that a token is missing. A check for POST alone
		// would leave open whatever answers another method later.
		await start({ mcpPublic: false });
		const { body, pulled } = upload(2 * MIB);
		const post = await send("POST", "/mcp", body);
		const get = await server.rawFetch("/mcp");
		for (const res of [post, get]) {
			expect(res.status).toBe(401);
			expect(res.headers.get("www-authenticate")).toBe("Bearer");
			expect(await res.json()).toMatchObject({ jsonrpc: "2.0", id: null });
		}
		expect(pulled.bytes).toBe(0);
	});

	it("a banned address is refused before a byte of its post is read", async () => {
		await start({ llm: new StubLlm([]), clientIpHeader: "fly-client-ip" });
		server.ipGuard.ban("198.51.100.7", 1, "by hand");
		const matchId = server.matches.create("a job", { kind: "text" });
		for (const path of ["/mcp", `/api/match/${matchId}/questions`]) {
			const { body, pulled } = upload(MIB);
			const res = await send("POST", path, body, { "fly-client-ip": "198.51.100.7" });
			expect([path, res.status, pulled.bytes]).toEqual([path, 403, 0]);
		}
	});
});

describe("body limits", () => {
	it("no route reads more than its limit, and the admin API reads nothing without its token", async () => {
		// WHY: limits used to be added route by route, and the routes without one were the open ones.
		await start({ llm: new StubLlm([]) });
		const { token, token_id } = server.issueToken();
		const matchId = server.matches.create("a job", { kind: "text" });
		const solicited = await server.adminFetch("/admin/api/endorsement/solicit", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				endorser_email: "endorser@example.invalid",
				endorser_name: "Erin Example",
				value: { endorser_name: "Erin Example", summary: "Worked with Alice" },
			}),
		});
		expect(solicited.status).toBe(202);
		const listed = (await (await server.adminFetch("/admin/api/endorsement")).json()) as {
			solicitations: { solicitation_id: string }[];
		};
		const solicitationId = listed.solicitations[0]!.solicitation_id;
		// A real value for every path parameter, so that a handler gets as far as its body.
		const fill = (path: string) =>
			path
				.replace("/api/match/:id", `/api/match/${matchId}`)
				.replace(":claim_id", defaultClaims[1]!.claim_id)
				.replace(":solicitation_id", solicitationId)
				.replace(":token_id", token_id)
				.replace(":token", token)
				.replace(/\*$/, "rest");

		// A middleware is listed as method ALL and answers nothing by itself.
		const writers = new Map(
			server.app.routes
				.filter((r) => !["ALL", "GET", "HEAD", "OPTIONS"].includes(r.method))
				.map((r) => [`${r.method} ${r.path}`, r]),
		);
		// WHY: a walk over no routes would pass.
		expect(writers.size).toBeGreaterThanOrEqual(10);
		for (const [key, { method, path: pattern }] of writers) {
			const path = fill(pattern);
			expect(path, `${key}: give its path parameter a real value above`).not.toMatch(/[:*]/);
			const isAdmin = pattern.startsWith("/admin/api/");
			const limit = isAdmin
				? ADMIN_MAX_BODY_BYTES
				: key === "POST /api/match"
					? UPLOAD_LIMIT
					: DEFAULT_LIMIT;

			const anonymous = upload(20 * MIB);
			const res = await send(method, path, anonymous.body);
			if (isAdmin && !OPEN_ADMIN_ROUTES.has(key)) {
				expect([key, res.status, anonymous.pulled.bytes]).toEqual([key, 401, 0]);
			} else {
				expect(anonymous.pulled.bytes, key).toBeLessThanOrEqual(limit + CHUNK);
			}
			if (!isAdmin) continue;
			const withToken = upload(20 * MIB);
			await send(method, path, withToken.body, { authorization: `Bearer ${server.adminToken}` });
			expect(withToken.pulled.bytes, `${key} with the token`).toBeLessThanOrEqual(limit + CHUNK);
		}
	});

	it("answers over the limit in the shape of the surface", async () => {
		await start({ llm: new StubLlm([]) });
		const mcp = await send("POST", "/mcp", upload(MIB).body);
		expect(mcp.status).toBe(413);
		expect(await mcp.json()).toMatchObject({
			jsonrpc: "2.0",
			id: null,
			error: { code: -32008, data: { symbol: "malformed_input" } },
		});
		const page = await send("POST", "/api/none", upload(MIB).body);
		expect([page.status, await page.json()]).toEqual([
			413,
			{ error: "The request body is too large." },
		]);
		const form = new FormData();
		form.set("pdf", new File([new Uint8Array(6 * MIB)], "job.pdf", { type: "application/pdf" }));
		const file = await send("POST", "/api/match", form);
		expect([file.status, await file.json()]).toEqual([
			413,
			{ error: "The file is too large. 5 MB is the limit." },
		]);
	});

	it("is 131,072 bytes, refuses on Content-Length alone and counts bytes, not characters", async () => {
		await start();
		const { body, pulled } = upload(20 * MIB);
		const declared = await send("POST", "/mcp", body, { "content-length": String(20 * MIB) });
		expect([declared.status, pulled.bytes]).toEqual([413, 0]);

		const rpc = (x: string) =>
			JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { x } });
		// 50,000 characters, 150,000 bytes: over the limit in bytes only.
		expect((await send("POST", "/mcp", rpc("€".repeat(50_000)))).status).toBe(413);
		const room = DEFAULT_LIMIT - Buffer.byteLength(rpc(""));
		expect((await send("POST", "/mcp", rpc("a".repeat(room)))).status).toBe(200);
		expect((await send("POST", "/mcp", rpc("a".repeat(room + 1)))).status).toBe(413);
	});

	it("answers on a real socket before the sender is done", async () => {
		// WHY: the cases above run inside one process and cannot show that the server stops
		// listening to an upload that it has already refused.
		const total = 150 * MIB;
		const post = (port: number) =>
			new Promise<{ status: number; sent: number }>((resolve, reject) => {
				let sent = 0;
				const req = httpRequest(
					{ host: "127.0.0.1", port, path: "/mcp", method: "POST" },
					(res) => {
						resolve({ status: res.statusCode ?? 0, sent });
						res.resume();
						req.destroy();
					},
				);
				// After an answer this changes nothing: the server may close the connection then.
				req.on("error", reject);
				const chunk = Buffer.alloc(MIB, 0x20);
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
				const { status, sent } = await post((http.address() as AddressInfo).port);
				expect([mcpPublic, status]).toEqual([mcpPublic, expected]);
				expect(sent, `sent before the ${expected} arrived`).toBeLessThan(total);
			} finally {
				await new Promise((r) => http.close(r));
				server.close();
			}
		}
	});
});
