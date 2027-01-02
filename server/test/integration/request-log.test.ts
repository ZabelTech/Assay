// One line per request and one per fault, tied together by an id that the server makes. WHY: an
// operator has to find the fault behind an answer, and the path form of the MCP address and ?t=
// carry a token, so a line that held the URL would store it.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LogLine } from "../../src/app.js";
import { composeApp } from "../../src/compose.js";
import { loadConfig } from "../../src/config.js";
import { STEPS } from "../../src/storage/migrations/index.js";
import { defaultClaims } from "../fixtures/claims.js";
import {
	type BuildTestServerOpts,
	type TestServer,
	type TokenForm,
	buildTestServer,
} from "../helpers/server.js";

let server: TestServer | undefined;
afterEach(() => {
	vi.restoreAllMocks();
	server?.close();
	server = undefined;
});

async function start(opts: BuildTestServerOpts = {}): Promise<TestServer> {
	server = await buildTestServer({ claims: defaultClaims, ...opts });
	return server;
}

const listClaims = (s: TestServer, extra: { token: string; id?: string; tokenForm?: TokenForm }) =>
	s.request({ method: "tools/call", params: { name: "list_claims", arguments: {} }, ...extra });

const ofEvent = (s: TestServer, event: string) => s.logLines.filter((l) => l.event === event);

// What reached the console, by method. Read it before the spies are restored.
function watchConsole() {
	const spies = (["log", "info", "warn", "error"] as const).map((m) =>
		vi.spyOn(console, m).mockImplementation(() => {}),
	);
	return () => spies.map((s) => s.mock.calls);
}
const NOTHING_PRINTED = [[], [], [], []];

describe("the request id", () => {
	it("is made by the server, and the audit row and the request line carry the same one", async () => {
		// WHY: §9.4 asks for an id of the server. The caller's own one repeats and can be very long.
		const s = await start();
		const { token } = s.issueToken();
		await listClaims(s, { token, id: "A".repeat(100_000) });
		await listClaims(s, { token, id: "same" });
		await listClaims(s, { token, id: "same" });
		const stored = s.audit.list().map((e) => e.request_id);
		expect(stored).toHaveLength(3);
		for (const id of stored) expect(id).toMatch(/^req_[0-9a-f]{16}$/);
		expect(new Set(stored).size).toBe(3);
		expect(
			ofEvent(s, "request")
				.map((l) => l.request_id)
				.sort(),
		).toEqual([...stored].sort());
	});
});

describe("the request line", () => {
	it("names the route pattern and never the token, one line for each request but the health check", async () => {
		const s = await start();
		const { token } = s.issueToken();
		await s.request({ method: "tools/list", token, tokenForm: "path" });
		await s.request({ method: "tools/list", token, tokenForm: "query" });
		await s.rawFetch(`/mcp/t/${token}/extra/part`, { method: "POST", body: "{}" });
		await s.rawFetch("/api/profile");
		await s.rawFetch(`/no/such/${token}`);
		await s.rawFetch("/healthz");
		await s.rawFetch("/mcp", { method: "POST", body: "x".repeat(131_073) });
		expect(s.logLines.map((l) => [l.event, l.method, l.route, l.status])).toEqual([
			["request", "POST", "/mcp/t/:token", 200],
			["request", "POST", "/mcp", 200],
			["request", "POST", "/mcp/t/:token/*", 200],
			["request", "GET", "/api/profile", 200],
			["request", "GET", "(unmatched)", 404],
			["request", "POST", "/mcp", 413],
		]);
		for (const line of s.logLines) {
			expect(Object.keys(line).sort()).toEqual([
				"duration_ms",
				"event",
				"method",
				"request_id",
				"route",
				"status",
			]);
		}
		expect(JSON.stringify(s.logLines)).not.toContain(token);
	});

	it("is all that a refused credential leaves", async () => {
		// WHY: a refusal is no fault. A stack for every stranger would bury the real ones.
		const s = await start({ mcpPublic: false });
		const { token } = s.issueToken();
		expect((await s.request({ method: "tools/list" })).status).toBe(401);
		const twoTokens = await s.request({
			method: "tools/list",
			token,
			extraQuery: { t: "another-token" },
		});
		expect(twoTokens.status).toBe(400);
		expect(s.logLines.map((l) => [l.event, l.status])).toEqual([
			["request", 401],
			["request", 400],
		]);
	});
});

describe("the fault line", () => {
	it("carries the id of its request on the admin API and on MCP, and nothing else is printed", async () => {
		const s = await start();
		const { token } = s.issueToken();
		const printed = watchConsole();
		vi.spyOn(s.claims, "list").mockImplementation(() => {
			throw new Error("planted fault");
		});
		expect((await s.adminFetch("/admin/api/claims")).status).toBe(500);
		await listClaims(s, { token, tokenForm: "path" });
		await listClaims(s, { token, tokenForm: "query" });

		expect(printed()).toEqual(NOTHING_PRINTED);
		const faults = ofEvent(s, "fault");
		expect(s.logLines).toHaveLength(6);
		expect(faults.map((l) => [l.method, l.route])).toEqual([
			["GET", "/admin/api/claims"],
			["POST", "/mcp/t/:token"],
			["POST", "/mcp"],
		]);
		expect(faults.map((l) => l.request_id)).toEqual(ofEvent(s, "request").map((l) => l.request_id));
		for (const line of faults) {
			expect(Object.keys(line).sort()).toEqual(["error", "event", "method", "request_id", "route"]);
			// The stack, so that the operator sees where it happened.
			expect(line.error).toMatch(/planted fault\n\s+at /);
		}
		expect(JSON.stringify(s.logLines)).not.toContain(token);
	});

	it("is found by the id in the 500 answer, on the admin API and before the MCP handler", async () => {
		// WHY: the answer hides what broke. The id is all that a caller can hand to the operator.
		const s = await start();
		const { token } = s.issueToken();
		const printed = watchConsole();
		vi.spyOn(s.claims, "list").mockImplementation(() => {
			throw new Error("planted fault");
		});
		vi.spyOn(s.tokens, "check").mockImplementation(() => {
			throw new Error("planted fault");
		});
		const admin = await s.adminFetch("/admin/api/claims");
		const adminBody = (await admin.json()) as { error: { data: { request_id: string } } };
		const mcp = await s.request({ method: "tools/list", token });
		expect([admin.status, mcp.status]).toEqual([500, 500]);
		expect(mcp.body).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32603 } });

		const ids = ofEvent(s, "fault").map((l) => l.request_id);
		expect(ids).toHaveLength(2);
		expect(ids[0]).toMatch(/^req_[0-9a-f]{16}$/);
		expect([adminBody.error.data.request_id, mcp.body.error.data.request_id]).toEqual(ids);
		expect(printed()).toEqual(NOTHING_PRINTED);
	});
});

describe("the log of a start", () => {
	// A database of an earlier version, and the settings that open it.
	function oldDatabase() {
		const dir = mkdtempSync(join(tmpdir(), "assay-log-"));
		const path = join(dir, "a.db");
		const db = new Database(path);
		db.exec(readFileSync(new URL("../fixtures/schemas/897f972.sql", import.meta.url), "utf8"));
		db.close();
		return { dir, config: loadConfig({ SUBJECT: "alice@example.com", DB_PATH: path }) };
	}

	it("gets the lines of a migration, and the console gets none", () => {
		// WHY: whoever reads the log as one JSON object per line would lose these lines elsewhere.
		const { dir, config } = oldDatabase();
		const printed = watchConsole();
		const lines: LogLine[] = [];
		try {
			composeApp(config, { log: (line) => lines.push(line) }).close();
			expect(printed()).toEqual(NOTHING_PRINTED);
			expect(new Set(lines.map((l) => l.event))).toEqual(new Set(["migration"]));
			for (const { name } of STEPS) {
				expect(lines.map((l) => l.text)).toContain(`migration: applied ${name}`);
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("goes to standard output as one JSON object per line when no other log is given", async () => {
		const { dir, config } = oldDatabase();
		const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
		try {
			const composed = composeApp(config);
			await composed.app.fetch(new Request("http://localhost/api/profile"));
			composed.close();
			const written = out.mock.calls.map(([text]) => String(text));
			out.mockRestore();
			for (const text of written) expect(text).toMatch(/^[^\n]+\n$/);
			const events = written.map((text) => (JSON.parse(text) as LogLine).event);
			expect(new Set(events)).toEqual(new Set(["migration", "request"]));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
