// Every page this server serves carries a script policy and forbids content sniffing.
// WHY: pages that ask for the admin token were once served without these headers. A list of known
// pages cannot catch the next one, so this walks the route table.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type TestServer, buildTestServer } from "../helpers/server.js";

// The directive that decides which scripts may run: script-src, or default-src when it is absent.
function scriptRule(policy: string): string | undefined {
	const directives = policy.split(";").map((d) => d.trim());
	return (
		directives.find((d) => d.startsWith("script-src ")) ??
		directives.find((d) => d.startsWith("default-src "))
	);
}

describe("security headers on HTML answers", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ subjectVerified: true });
	});
	afterEach(() => server.close());

	it("every HTML answer to a GET has a script policy and nosniff", async () => {
		// Path parameters become "x". A middleware is listed as method ALL and is no page.
		const paths = new Set(
			server.app.routes
				.filter((r) => r.method === "GET")
				.map((r) => r.path.replace(/:[A-Za-z_]+/g, "x").replace(/\*$/, "x")),
		);
		const html: string[] = [];
		const faults: string[] = [];
		for (const path of paths) {
			const res = await server.rawFetch(path);
			if (!(res.headers.get("content-type") ?? "").startsWith("text/html")) continue;
			html.push(path);
			const rule = scriptRule(res.headers.get("content-security-policy") ?? "");
			if (!rule) faults.push(`${path}: no script policy`);
			else if (rule.includes("'unsafe-inline'")) faults.push(`${path}: inline scripts allowed`);
			if (res.headers.get("x-content-type-options") !== "nosniff") faults.push(`${path}: nosniff`);
		}
		// Guards the walk itself: with a page not found, the check below would prove nothing.
		expect(html).toEqual(expect.arrayContaining(["/", "/cv"]));
		expect(faults).toEqual([]);
	});
});
