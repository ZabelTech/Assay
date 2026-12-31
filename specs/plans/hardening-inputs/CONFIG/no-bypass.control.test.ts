// No environment variable opens the admin API.
// WHY: one environment variable must never open the admin API. With the switch, any web page open in
// the developer's browser could write claims and issue tokens, and a test run depended on the shell.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

describe("the admin API has no switch that opens it", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer();
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		server.close();
	});

	for (const value of ["1", "true"]) {
		it(`DEV_BYPASS_ADMIN_AUTH=${value} does not admit a request without a token`, async () => {
			vi.stubEnv("DEV_BYPASS_ADMIN_AUTH", value);
			// A cross-site form post: the shape a hostile page can send without a preflight.
			const write = await server.rawFetch("/admin/api/tokens", {
				method: "POST",
				headers: { origin: "https://evil.example", "content-type": "text/plain" },
				body: JSON.stringify({ expires_in_days: 1 }),
			});
			expect(write.status).toBe(401);
			const read = await server.rawFetch("/admin/api/claims", {
				headers: { host: "evil.example" },
			});
			expect(read.status).toBe(401);
			expect(server.tokens.list()).toHaveLength(0);
		});
	}

	it("a valid admin token still works with the variable set", async () => {
		// Positive leg: a control that only sees 401 would also pass for an API that refuses everybody.
		vi.stubEnv("DEV_BYPASS_ADMIN_AUTH", "1");
		const res = await server.adminFetch("/admin/api/whoami");
		expect(res.status).toBe(200);
	});
});
