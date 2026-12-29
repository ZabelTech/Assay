// #18 web frontend v1 — GET /app serves the paste-and-derive page.
// End-to-end behavior of paste → drafts is covered by imports.test.ts; here we
// only assert that the page is served and contains the markers the form needs
// (textarea + token field + a fetch to /admin/api/import/paste).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildTestServer, type TestServer } from "../../helpers/server.js";

describe("#18 web frontend", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ subjectVerified: true });
	});
	afterEach(() => server.close());

	it("GET /app returns an HTML page that posts to /admin/api/import/paste", async () => {
		const res = await server.rawFetch("/app", {});
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type") ?? "").toMatch(/text\/html/);
		const html = await res.text();
		// Page contains the two required form controls and posts to the paste endpoint
		// — these are the contract between the page and the existing backend route.
		expect(html).toMatch(/<textarea[^>]*id="text"/);
		expect(html).toMatch(/id="token"/);
		expect(html).toMatch(/\/admin\/api\/import\/paste/);
	});

	it("GET /app is not gated by the admin bearer (no auth header required)", async () => {
		// The page itself has to be reachable so the user can type the token into it;
		// the fetch from inside the page is what the admin middleware gates.
		const res = await server.rawFetch("/app", {});
		expect(res.status).toBe(200);
	});

	it("GET /app inlines the dev-bypass flag as false when the env var is unset", async () => {
		// The default state is "token required" client-side.
		delete process.env.DEV_BYPASS_ADMIN_AUTH;
		const res = await server.rawFetch("/app", {});
		const html = await res.text();
		expect(html).toContain("window.__ASSAY_DEV_BYPASS__ = false;");
	});

	describe("DEV_BYPASS_ADMIN_AUTH", () => {
		const ORIGINAL = process.env.DEV_BYPASS_ADMIN_AUTH;
		beforeEach(() => {
			process.env.DEV_BYPASS_ADMIN_AUTH = "1";
		});
		afterEach(() => {
			if (ORIGINAL === undefined) delete process.env.DEV_BYPASS_ADMIN_AUTH;
			else process.env.DEV_BYPASS_ADMIN_AUTH = ORIGINAL;
		});

		it("admits /admin/api/* requests without an Authorization header", async () => {
			// No structurer fixture needed — we only assert the auth gate doesn't 401.
			const res = await server.rawFetch("/admin/api/drafts", { method: "GET" });
			expect(res.status).toBe(200);
		});

		it("GET /app inlines the bypass flag as true so the page skips the token check", async () => {
			const res = await server.rawFetch("/app", {});
			const html = await res.text();
			expect(html).toContain("window.__ASSAY_DEV_BYPASS__ = true;");
		});
	});
});
