// The wiring that ships: composeApp exactly as index.ts calls it, settings from an environment map,
// no port replaced. WHY: every other test replaces some port, so a wrong default (an open CORS list,
// a missing start-up step, a file the build does not find) would otherwise first be seen by an operator.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { composeApp } from "../../src/compose.js";
import { loadConfig } from "../../src/config.js";
import { buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

let dir: string;
let env: Record<string, string>;
let server: ReturnType<typeof composeApp>;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "assay-compose-"));
	env = { SUBJECT: "alice@example.com", DB_PATH: join(dir, "a.db") };
	server = composeApp(loadConfig(env));
});
afterEach(() => {
	vi.unstubAllEnvs();
	server.close();
	rmSync(dir, { recursive: true, force: true });
});

const get = (path: string, headers: Record<string, string> = {}) =>
	server.app.fetch(new Request(`http://localhost${path}`, { headers }));

describe("default wiring", () => {
	it("answers the health check and serves the page", async () => {
		// Only the start of the body: what follows is the version, which has its own test below.
		const health = await get("/healthz");
		expect(health.status).toBe(200);
		expect(await health.text()).toMatch(/^ok /);
		const page = await get("/");
		expect(page.status).toBe(200);
		expect(page.headers.get("content-type")).toContain("text/html");
	});

	it("serves a JSON-LD context that has entries", async () => {
		const res = await server.app.fetch(
			new Request("http://localhost/mcp", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "resources/read",
					params: { uri: "cairn://schema" },
				}),
			}),
		);
		const body = (await res.json()) as { result: { contents: { text: string }[] } };
		const context = JSON.parse(body.result.contents[0]!.text).context["@context"];
		expect(Object.keys(context).length).toBeGreaterThan(0);
	});

	it("sends no CORS grant to a foreign origin", async () => {
		// WHY: a default that is open would let the script of any site read the answers.
		const res = await get("/healthz", { origin: "https://elsewhere.example" });
		expect(res.headers.get("access-control-allow-origin")).toBeNull();
	});

	it("marks an assessment that was running before a restart as failed", () => {
		// WHY: evaluations run in-process; without this step the page of a visitor polls for ever.
		const id = server.matches.create("a job text", { kind: "text" });
		expect(server.matches.get(id)?.status).toBe("running");
		server.close();
		server = composeApp(loadConfig(env));
		expect(server.matches.get(id)?.status).toBe("failed");
	});
});

describe("the harness", () => {
	it("runs the same wiring: closed CORS unless the environment map opens it", async () => {
		const closed = await buildTestServer();
		const open = await buildTestServer({ env: { CORS_ORIGINS: "https://app.example" } });
		try {
			const ask = (s: typeof closed) =>
				s.app.fetch(
					new Request("http://localhost/healthz", { headers: { origin: "https://app.example" } }),
				);
			expect((await ask(closed)).headers.get("access-control-allow-origin")).toBeNull();
			expect((await ask(open)).headers.get("access-control-allow-origin")).toBe(
				"https://app.example",
			);
		} finally {
			closed.close();
			open.close();
		}
	});

	it("moves time only through the clock it is given", async () => {
		// WHY: tests of expiry and time windows use this clock; a reader of Date.now() would ignore it.
		let now = 1_000_000;
		const s = await buildTestServer({
			env: { RATE_LIMIT_MAX: "1", RATE_LIMIT_WINDOW_MS: "60000" },
			now: () => now,
		});
		try {
			const ask = () =>
				s.request({
					method: "tools/call",
					params: { name: "query_career", arguments: { information_needed: "x" } },
				});
			expect((await ask()).body.error).toBeUndefined();
			expect((await ask()).body.error?.code).toBe(-32009);
			now += 60_000;
			expect((await ask()).body.error).toBeUndefined();
		} finally {
			s.close();
		}
	});

	it("sends through its own mailer, and through none of its own when told so", async () => {
		// WHY two servers: an empty outbox alone would also be the result of a request that sends no mail.
		const own = await buildTestServer();
		const none = await buildTestServer({ mailer: null });
		try {
			for (const s of [own, none]) {
				await s.adminFetch("/admin/api/subject/verify/start", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ email: s.subject, method: "click_through_link" }),
				});
			}
			expect(own.outbox()).toHaveLength(1);
			expect(none.outbox()).toHaveLength(0);
		} finally {
			own.close();
			none.close();
		}
	});

	it("takes no setting from the shell of the developer", async () => {
		// WHY: a paid model key or a closed MCP in the shell must not change what the tests run.
		vi.stubEnv("MCP_PUBLIC", "false");
		vi.stubEnv("CORS_ORIGINS", "https://shell.example");
		const s = await buildTestServer();
		try {
			const res = await s.request({
				method: "tools/list",
				extraHeaders: { origin: "https://shell.example" },
			});
			expect(res.status).toBe(200);
			expect(res.headers["access-control-allow-origin"]).toBeUndefined();
		} finally {
			s.close();
		}
	});

	it("reads a job link only through the fetch function it was given", async () => {
		// The address is a literal of this machine, which the real fetcher refuses before it opens a socket.
		const send = (s: Awaited<ReturnType<typeof buildTestServer>>) => {
			const form = new FormData();
			form.set("url", "http://127.0.0.1/job");
			return s.rawFetch("/api/match", { method: "POST", body: form });
		};
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const given = await buildTestServer({
			llm: new StubLlm([]),
			publicFetch: async () => ({
				contentType: "text/html",
				body: Buffer.from("We look for a Go developer. ".repeat(40)),
			}),
		});
		const closed = await buildTestServer({ llm: new StubLlm([]) });
		try {
			expect((await send(given)).status).toBe(202);
			expect((await send(closed)).status).toBe(422);
			const said = [...warn.mock.calls.flat().map(String), JSON.stringify(closed.logLines)].join(
				" ",
			);
			expect(said).toContain("no network in tests");
		} finally {
			warn.mockRestore();
			given.close();
			closed.close();
		}
	});

	it("reports the version it was given in all three places", async () => {
		const s = await buildTestServer({ version: "9.8.7+test" });
		try {
			expect(await (await s.rawFetch("/healthz")).text()).toBe("ok 9.8.7+test");
			const hello = await s.request({ method: "initialize", params: {} });
			expect(hello.body.result.serverInfo.version).toBe("9.8.7+test");
			const info = await s.request({
				method: "resources/read",
				params: { uri: "cairn://server_info" },
			});
			expect(JSON.parse(info.body.result.contents[0].text).implementation.version).toBe(
				"9.8.7+test",
			);
		} finally {
			s.close();
		}
	});
});
