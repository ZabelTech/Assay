// MCP base protocol, checked with the official client and with raw requests.
// WHY: spec section 1 promises that any MCP client can talk to a Cairn server. A client that pings,
// that sends its initialized notification or that states its protocol revision must not see a failure,
// and an operator must be able to tell a fault of the server from a mistake of the caller.
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultClaims, identityClaim, permissionedEmploymentClaim } from "../fixtures/claims.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";

const REVISION = "2025-06-18";
const JSON_HEADERS = { "content-type": "application/json" };

type Wire = {
	verb: string;
	rpc: string | null;
	revision: string | null;
	status: number;
	body: string;
};

// Runs the official client against the app on a real port and records what went over the wire.
async function withOfficialClient(
	server: TestServer,
	headers: Record<string, string>,
	use: (client: Client) => Promise<void>,
): Promise<{ wire: Wire[]; errors: Error[] }> {
	const wire: Wire[] = [];
	const errors: Error[] = [];
	const http = serve({ fetch: (req) => server.app.fetch(req), port: 0, hostname: "127.0.0.1" });
	await new Promise((resolve) => http.once("listening", resolve));
	const url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`);
	const transport = new StreamableHTTPClientTransport(url, {
		requestInit: { headers },
		fetch: async (input, init) => {
			const res = await fetch(input, init);
			const sent = new Headers(init?.headers);
			wire.push({
				verb: String(init?.method ?? "GET"),
				rpc: init?.body ? (JSON.parse(String(init.body)).method as string) : null,
				revision: sent.get("mcp-protocol-version"),
				status: res.status,
				body: await res.clone().text(),
			});
			return res;
		},
	});
	const client = new Client({ name: "conformance", version: "0" });
	client.onerror = (err) => errors.push(err);
	try {
		await client.connect(transport);
		await use(client);
		// The client opens its event stream in the background after the initialized notification.
		await vi.waitFor(() => expect(wire.some((w) => w.verb === "GET")).toBe(true));
	} finally {
		await client.close();
		await new Promise((resolve) => http.close(resolve));
	}
	return { wire, errors };
}

// What one test sees of the log and the console together, from this call on. The server logs through
// the function it was given; the console is watched too, so that no second line goes unseen.
function captureLog(server: TestServer) {
	const from = server.logLines.length;
	const printed: string[] = [];
	const loud: string[] = [];
	const text = (parts: unknown[]) =>
		parts
			.map((part) =>
				part instanceof Error
					? part.message
					: typeof part === "string"
						? part
						: JSON.stringify(part),
			)
			.join(" ");
	for (const method of ["log", "info", "warn", "error"] as const) {
		vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => {
			printed.push(text(parts));
			if (method === "warn" || method === "error") loud.push(text(parts));
		});
	}
	const all = () => [
		...printed,
		...server.logLines.slice(from).map((line) => JSON.stringify(line)),
	];
	return {
		all,
		loud: () => loud,
		faults: () => all().filter((line) => line.startsWith('{"event":"fault"')),
	};
}

describe("MCP base protocol", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ claims: defaultClaims });
	});
	afterEach(() => {
		vi.restoreAllMocks();
		server.close();
	});

	const post = (body: string, headers: Record<string, string> = {}, path = "/mcp") =>
		server.rawFetch(path, { method: "POST", headers: { ...JSON_HEADERS, ...headers }, body });
	const rpc = (method: string, params?: unknown, id: unknown = 1) =>
		JSON.stringify({ jsonrpc: "2.0", id, method, params });

	it("serves the official client without one client-side error", async () => {
		const { wire, errors } = await withOfficialClient(server, {}, async (client) => {
			await expect(client.ping()).resolves.toEqual({});
			expect((await client.listTools()).tools.map((t) => t.name)).toEqual([
				"query_career",
				"list_claims",
				"get_claim",
			]);
			expect((await client.listResources()).resources.map((r) => r.uri)).toEqual([
				"cairn://identity",
				"cairn://schema",
				"cairn://server_info",
			]);
			const identity = await client.readResource({ uri: "cairn://identity" });
			const first = identity.contents[0];
			expect(first && "text" in first ? JSON.parse(first.text).claim_id : undefined).toBe(
				identityClaim.claim_id,
			);
			const listed = await client.callTool({ name: "list_claims", arguments: {} });
			expect((listed.structuredContent as { claims: unknown[] }).claims).toHaveLength(3);
			await expect(
				client.callTool({ name: "get_claim", arguments: { claim_id: "clm_no_such" } }),
			).rejects.toMatchObject({
				code: -32006,
			});
		});
		// A 404 on the event stream or an error body on the notification reaches the client as onerror.
		expect(errors).toEqual([]);
		expect(wire.find((w) => w.rpc === "notifications/initialized")).toMatchObject({
			status: 202,
			body: "",
		});
		expect(wire.filter((w) => w.verb === "GET").map((w) => w.status)).toEqual([405]);
		// After the handshake the client states the revision the server answered with.
		expect(wire.find((w) => w.rpc === "initialize")?.revision).toBeNull();
		const later = wire.filter((w) => w.rpc !== null && w.rpc !== "initialize");
		expect(later.length).toBeGreaterThan(5);
		expect(new Set(later.map((w) => w.revision))).toEqual(new Set([REVISION]));
	});

	it("serves the official client on a closed server when it sends a token", async () => {
		// WHY: the reference deployment runs closed. The gate must not break the client's handshake.
		server.close();
		server = await buildTestServer({ claims: defaultClaims, mcpPublic: false });
		const { token } = server.issueToken();
		const { wire, errors } = await withOfficialClient(
			server,
			{ Authorization: `Bearer ${token}` },
			async (client) => {
				const got = await client.callTool({
					name: "get_claim",
					arguments: { claim_id: permissionedEmploymentClaim.claim_id },
				});
				expect((got.structuredContent as { claim: { claim_id: string } }).claim.claim_id).toBe(
					permissionedEmploymentClaim.claim_id,
				);
			},
		);
		expect(errors).toEqual([]);
		expect(wire.filter((w) => w.verb === "GET").map((w) => w.status)).toEqual([405]);
	});

	it("states the protocol revision it speaks", async () => {
		const res = await server.request({
			method: "initialize",
			params: { protocolVersion: "2099-01-01", capabilities: {} },
		});
		expect(res.body.result.protocolVersion).toBe(REVISION);
	});

	it("answers a method it does not offer with method_not_found", async () => {
		// WHY: a client that probes for prompts or resource templates must learn "not offered",
		// not "your input was wrong".
		for (const method of ["resources/templates/list", "prompts/list", "no/such"]) {
			const res = await server.request({ method });
			expect(res.body.error, method).toMatchObject({
				code: -32601,
				data: { symbol: "method_not_found" },
			});
		}
	});

	it("answers bad input as the caller's mistake", async () => {
		// WHY: -32008 tells the agent to correct its call. Unknown tool and unknown resource stay on this code.
		const cases: [string, unknown][] = [
			["tools/call", { name: "query_career", arguments: {} }],
			["tools/call", { name: "list_claims", arguments: { cursor: "garbage" } }],
			["tools/call", { name: "no_such_tool", arguments: {} }],
			["tools/call", {}],
			["resources/read", { uri: "cairn://no_such" }],
			["resources/read", {}],
			// String() throws on these two: they must not turn into a fault of the server.
			["tools/call", { name: { toString: 1, valueOf: 1 } }],
			["resources/read", { uri: { toString: 1, valueOf: 1 } }],
		];
		const log = captureLog(server);
		for (const [method, params] of cases) {
			const res = await server.request({ method, params });
			expect(res.body.error, JSON.stringify(params)).toMatchObject({
				code: -32008,
				data: { symbol: "malformed_input" },
			});
		}
		// A mistake of the caller is not a fault of the server: no fault line, no warning, no error output.
		expect(log.faults()).toEqual([]);
		expect(log.loud()).toEqual([]);
	});

	it("reports a fault of the server as internal_error, logs it once and leaks nothing", async () => {
		// WHY: the caller must not be blamed for a full disk, and must not read file paths or SQL.
		// The operator must find the fault: one line that carries the id the caller was given.
		const { token } = server.issueToken();
		const log = captureLog(server);
		vi.spyOn(server.claims, "list").mockImplementation(() => {
			throw new Error("SQLITE_FULL: database or disk is full (/srv/volume/store.sqlite)");
		});
		// The path form puts the token into the URL, so a log line that prints the URL is caught here.
		const res = await post(
			rpc("tools/call", { name: "list_claims", arguments: {} }, "client-7"),
			{},
			`/mcp/t/${token}`,
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			id: unknown;
			error: { code: number; message: string; data: Record<string, string> };
		};
		expect(body.id).toBe("client-7");
		expect(body.error.code).toBe(-32603);
		expect(body.error.data.symbol).toBe("internal_error");
		expect(JSON.stringify(body)).not.toMatch(/SQLITE|store\.sqlite|volume/);
		const requestId = body.error.data.request_id;
		expect(requestId).toBeTruthy();
		expect(requestId).not.toBe("client-7");

		// The cause stands in exactly one line of everything that was printed or logged, and that line
		// is the fault line with the id the caller was given. No line of any channel holds the token.
		const mentions = log.all().filter((line) => line.includes("SQLITE_FULL"));
		expect(mentions).toHaveLength(1);
		expect(log.faults()).toEqual(mentions);
		expect(mentions[0]).toContain(requestId);
		expect(log.all().join("\n")).not.toContain(token);
	});

	it("answers a fault before the handler body in the same shape", async () => {
		// WHY: the token lookup and the ban lookup run before the method is read. A fault there used to
		// answer text/plain "Internal Server Error", which no MCP client can parse.
		const { token } = server.issueToken();
		const faults: [string, () => void][] = [
			[
				`/mcp/t/${token}`,
				() =>
					vi.spyOn(server.tokens, "check").mockImplementation(() => {
						throw new Error("SQLITE_BUSY: token lookup");
					}),
			],
			[
				"/mcp",
				() =>
					vi.spyOn(server.ipGuard, "activeBan").mockImplementation(() => {
						throw new Error("SQLITE_BUSY: ban lookup");
					}),
			],
		];
		for (const [path, plant] of faults) {
			const log = captureLog(server);
			plant();
			const res = await post(rpc("tools/list"), {}, path);
			expect(res.status, path).toBe(500);
			expect(res.headers.get("content-type"), path).toContain("application/json");
			const body = (await res.json()) as { error: { code: number; data: Record<string, string> } };
			expect(body, path).toMatchObject({
				jsonrpc: "2.0",
				id: null,
				error: { code: -32603, message: "internal error" },
			});
			expect(JSON.stringify(body), path).not.toContain("SQLITE");
			// The answer names the id of the one fault line, so the operator can find the cause.
			expect(body.error.data.request_id, path).toBeTruthy();
			const mentions = log.all().filter((line) => line.includes("SQLITE_BUSY"));
			expect(mentions, path).toHaveLength(1);
			expect(log.faults(), path).toEqual(mentions);
			expect(mentions[0], path).toContain(body.error.data.request_id);
			expect(log.all().join("\n"), path).not.toContain(token);
			vi.restoreAllMocks();
		}
	});

	it("refuses a read with a token that it cannot record, and still serves callers without one", async () => {
		// WHY: tokens exist so that the candidate can see who read what. On a full disk a claim must not
		// leave without a trace. A caller without a token is never recorded, so nothing is lost there.
		const { token } = server.issueToken();
		server.db.pragma("query_only = ON");
		const tool = (name: string, args: unknown) => ({
			label: name,
			method: "tools/call",
			params: { name, arguments: args },
		});
		const reads = [
			tool("query_career", { information_needed: "tenure at Stripe" }),
			tool("list_claims", {}),
			tool("get_claim", { claim_id: permissionedEmploymentClaim.claim_id }),
			{ label: "identity", method: "resources/read", params: { uri: "cairn://identity" } },
		];
		for (const { label, method, params } of reads) {
			const log = captureLog(server);
			const res = await server.request({ method, params, token });
			expect(res.status, label).toBe(200);
			expect(res.body.error, label).toMatchObject({
				code: -32603,
				data: { symbol: "internal_error" },
			});
			expect(res.body.result, label).toBeUndefined();
			expect(JSON.stringify(res.body), label).not.toMatch(/clm_|Stripe|Alice/);
			expect(log.faults(), label).toHaveLength(1);
			expect(log.faults()[0], label).toContain(res.body.error.data.request_id);
			vi.restoreAllMocks();
		}
		const open = await server.request({
			method: "tools/call",
			params: { name: "list_claims", arguments: {} },
		});
		expect(open.body.result.claims).toHaveLength(3);
	});

	it("answers every body that is not one JSON-RPC 2.0 request with a JSON-RPC error", async () => {
		// WHY: a body of `null` used to answer a bare 500 and a batch used to be read as "unknown method".
		const bodies: [string, number][] = [
			["{not json", -32700],
			["", -32700],
			["null", -32600],
			["5", -32600],
			['"x"', -32600],
			["[]", -32600],
			[`[${rpc("ping")}]`, -32600],
			['{"id":1,"method":"tools/list"}', -32600],
			['{"jsonrpc":"1.0","id":1,"method":"tools/list"}', -32600],
			['{"jsonrpc":"2.0","id":1}', -32600],
			['{"jsonrpc":"2.0","id":{"a":1},"method":"tools/list"}', -32600],
			['{"jsonrpc":"2.0","id":1,"method":"tools/call","params":[1]}', -32600],
		];
		for (const [body, code] of bodies) {
			const res = await post(body);
			expect(res.status, body).toBe(200);
			expect(await res.json(), body).toMatchObject({ jsonrpc: "2.0", id: null, error: { code } });
		}
	});

	it("accepts a notification with 202 and does not run it", async () => {
		// WHY: a message without an id expects no answer. Answering it with an error body made the
		// official client report a failure; running it wrote an audit row with the request id "undefined".
		// The call carries a token: a call without one writes no audit row, so the count would prove nothing.
		const { token } = server.issueToken();
		const authed = { authorization: `Bearer ${token}` };
		const before = server.audit.list().length;
		for (const body of [
			'{"jsonrpc":"2.0","method":"tools/call","params":{"name":"list_claims","arguments":{}}}',
			'{"jsonrpc":"2.0","method":"notifications/initialized"}',
			'{"jsonrpc":"2.0","method":"notifications/no_such"}',
		]) {
			const res = await post(body, authed);
			expect(res.status, body).toBe(202);
			expect(await res.text(), body).toBe("");
		}
		expect(server.audit.list().length).toBe(before);
		// The same call with an id runs and is recorded, so the check above can fail.
		await post(rpc("tools/call", { name: "list_claims", arguments: {} }), authed);
		expect(server.audit.list().length).toBe(before + 1);
	});

	it("refuses every HTTP method but POST with 405 and names POST", async () => {
		// WHY: the server offers no event stream. The official client asks for one with GET and treats
		// 405 as "not offered"; any other status is an error to it.
		const { token } = server.issueToken();
		for (const path of ["/mcp", `/mcp/t/${token}`, `/mcp/t/${token}/extra`, `/mcp?t=${token}`]) {
			for (const method of ["GET", "DELETE", "PUT"]) {
				const res = await server.rawFetch(path, { method });
				expect(res.status, `${method} ${path}`).toBe(405);
				expect(res.headers.get("allow"), `${method} ${path}`).toBe("POST");
				expect(await res.text(), `${method} ${path}`).toBe("");
			}
		}
		// The preflight of a browser client is answered by the CORS step, not by the 405 route.
		const preflight = await server.rawFetch("/mcp", {
			method: "OPTIONS",
			headers: { origin: "https://client.example", "access-control-request-method": "POST" },
		});
		expect(preflight.status).toBe(204);
	});

	it("refuses a request that states another protocol revision", async () => {
		// WHY: the MCP-Protocol-Version header says which rules the client applies to the answer.
		// The server speaks one revision. Serving another one silently hides a mismatch from both sides.
		const other = await post(rpc("tools/list"), { "mcp-protocol-version": "1999-01-01" });
		expect(other.status).toBe(400);
		expect(await other.json()).toMatchObject({
			jsonrpc: "2.0",
			id: 1,
			error: { code: -32600, data: { symbol: "invalid_request" } },
		});
		// The same revision and a missing header are served.
		expect((await post(rpc("tools/list"), { "mcp-protocol-version": REVISION })).status).toBe(200);
		expect((await post(rpc("tools/list"))).status).toBe(200);
		// initialize negotiates in its body, as the official server does: the header is not read there.
		const init = await post(
			rpc("initialize", { protocolVersion: "1999-01-01", capabilities: {} }),
			{ "mcp-protocol-version": "1999-01-01" },
		);
		expect(
			((await init.json()) as { result: { protocolVersion: string } }).result.protocolVersion,
		).toBe(REVISION);
	});

	it("checks the credential of a closed server before it reads the revision header or the body", async () => {
		// WHY: a closed server tells a caller without a token nothing, not even which revision it speaks.
		server.close();
		server = await buildTestServer({ claims: defaultClaims, mcpPublic: false });
		for (const body of [
			rpc("tools/list"),
			"{not json",
			"null",
			'{"jsonrpc":"2.0","method":"notifications/initialized"}',
		]) {
			const res = await post(body, { "mcp-protocol-version": "1999-01-01" });
			expect(res.status, body).toBe(401);
			// A 401 names the scheme the caller must use.
			expect(res.headers.get("www-authenticate"), body).toBe("Bearer");
		}
		// The gate stands in front of the 405 answer too: without a token a closed server says 401 to
		// every method, with a token it says that only POST is offered.
		expect((await server.rawFetch("/mcp", { method: "GET" })).status).toBe(401);
		const { token } = server.issueToken();
		const withToken = await server.rawFetch("/mcp", {
			method: "GET",
			headers: { authorization: `Bearer ${token}` },
		});
		expect(withToken.status).toBe(405);
	});
});
