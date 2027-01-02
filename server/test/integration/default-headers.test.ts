// Headers that every answer carries, whatever route gives it. WHY: they used to be written route by
// route, and only four files of the page had any.
import { afterEach, describe, expect, it } from "vitest";
import { type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

const DEFAULTS = {
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
	"x-frame-options": "DENY",
	// Without includeSubDomains: the operator's other hosts are not ours to decide on.
	"strict-transport-security": "max-age=15552000",
};
// Defaults of the library that stay off. The first would keep link previews from loading /og.png.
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
// Files that bring a content security policy of their own without being HTML.
const PAGE_FILES = ["GET /app.js", "GET /style.css", "GET /og.png", "GET /cv.js"];

let server: TestServer;
afterEach(() => server.close());

describe("default headers", () => {
	it("stand on every answer: each GET route, MCP, an unknown path and two refusals", async () => {
		server = await buildTestServer({ llm: new StubLlm([]) });
		const post = (path: string, body: RequestInit["body"]) =>
			server.rawFetch(path, { method: "POST", body });
		const answers = new Map<string, Response>();
		for (const r of server.app.routes.filter((r) => r.method === "GET")) {
			const path = r.path.replace(/:[A-Za-z_]+/g, "x").replace(/\*$/, "x");
			answers.set(`GET ${r.path}`, await server.rawFetch(path));
		}
		// WHY: a walk over no routes would pass.
		expect(answers.size).toBeGreaterThanOrEqual(10);
		const call = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
		answers.set("POST /mcp", await post("/mcp", call));
		answers.set("GET unknown", await server.rawFetch("/no/such/path"));
		answers.set("POST /mcp 413", await post("/mcp", "x".repeat(131_073)));
		answers.set("POST /api/match 400", await post("/api/match", new FormData()));

		for (const [name, { headers }] of answers) {
			const sent = Object.keys(DEFAULTS).map((h) => [h, headers.get(h)]);
			expect({ name, ...Object.fromEntries(sent) }).toEqual({ name, ...DEFAULTS });
			expect({ name, sent: NOT_SENT.filter((h) => headers.has(h)) }).toEqual({ name, sent: [] });
			// An HTML answer needs a policy of its own, and no default may stand in for it.
			const isHtml = (headers.get("content-type") ?? "").startsWith("text/html");
			if (isHtml || PAGE_FILES.includes(name)) continue;
			expect([name, headers.get("content-security-policy")]).toEqual([name, null]);
		}
		// The two refusals are what their names say.
		expect(answers.get("POST /mcp 413")!.status).toBe(413);
		expect(answers.get("POST /api/match 400")!.status).toBe(400);
		const pagePolicy = answers.get("GET /")!.headers.get("content-security-policy") ?? "none";
		expect(pagePolicy).toContain("script-src 'self'");
	});

	it("give way to a header that a route sets itself", async () => {
		server = await buildTestServer();
		// Hono refuses new routes after the first request, so register before fetching.
		server.app.get("/zzz", (c) => c.text("ok", 200, { "referrer-policy": "same-origin" }));
		const { headers } = await server.rawFetch("/zzz");
		expect(headers.get("referrer-policy")).toBe("same-origin");
		expect(headers.get("x-content-type-options")).toBe("nosniff");
	});
});
