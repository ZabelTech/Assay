// The server-side intake path with its page /app, the wiki and the handle routes were removed
// (docs/decisions, record 0001). The CV page /cv and its route stay.
// WHY: a removed feature that is mounted again by accident brings back what it was removed for:
// uploads without a limit, visibility chosen by a model, an admin token stored in the browser.
// This walk fails as soon as a route under a removed prefix is registered again.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type TestServer, buildTestServer } from "../helpers/server.js";

// Prefixes of removed admin routes.
const REMOVED_PREFIXES = [
	"/admin/api/drafts",
	"/admin/api/import",
	"/admin/api/conflicts",
	"/admin/api/wiki",
	"/admin/api/handle",
];

function isRemoved(path: string): boolean {
	if (path === "/app") return true;
	if (REMOVED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return true;
	// Evidence upload and edit lived below a claim: /admin/api/claims/:claim_id/evidence[/:idx].
	return /^\/admin\/api\/claims\/[^/]+\/evidence(\/|$)/.test(path);
}

describe("removed routes stay removed", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ subjectVerified: true });
	});
	afterEach(() => server.close());

	it("registers no route under a removed prefix", () => {
		const offending = server.app.routes
			.filter((r) => isRemoved(r.path))
			.map((r) => `${r.method} ${r.path}`);
		expect([...new Set(offending)]).toEqual([]);
	});

	it("still registers the routes that stay next to the removed ones", () => {
		// Guards the walk itself: an empty route table would pass the test above.
		const paths = new Set(server.app.routes.map((r) => `${r.method} ${r.path}`));
		expect(paths).toContain("POST /admin/api/claims");
		expect(paths).toContain("GET /admin/api/whoami");
		expect(paths).toContain("POST /admin/api/cv/compose");
		expect(paths).toContain("POST /mcp");
	});

	it("GET /app answers 404", async () => {
		const res = await server.rawFetch("/app");
		expect(res.status).toBe(404);
	});

	// The removed page was /app. The script of the recruiter page is /app.js.
	it.each(["/app.js", "/cv"])("GET %s still answers 200", async (path) => {
		const res = await server.rawFetch(path);
		expect(res.status).toBe(200);
	});
});
