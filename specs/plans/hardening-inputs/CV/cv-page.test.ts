// The candidate's CV page and its one route.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Claim, Visibility } from "../../../src/domain/types.js";
import { parseClaim } from "../../../src/domain/validators.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const skill = (visibility: Visibility): Claim =>
	parseClaim({
		claim_id: `clm_${visibility}`,
		subject: "alice@example.com",
		type: "skill",
		value: { name: `Kafka ${visibility}` },
		attestation: { level: "self_attested" },
		visibility,
		disclosure: visibility === "confidential" ? "Has run a large event platform." : undefined,
		created_at: "2026-01-01T00:00:00Z",
		updated_at: "2026-01-01T00:00:00Z",
	});

describe("the CV page", () => {
	let server: TestServer;
	beforeEach(async () => {
		// Private and confidential claims match the job text as well as the others do.
		const levels: Visibility[] = ["public", "permissioned", "confidential", "private"];
		server = await buildTestServer({ claims: levels.map(skill) });
	});
	afterEach(() => server.close());

	const compose = (body: string, noAuth = false) =>
		server.adminFetch("/admin/api/cv/compose", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body,
			noAuth,
		});

	it("uses public and permissioned claims and nothing of the hidden ones", async () => {
		// WHY: the text is made to be sent to an employer. The whole body is compared, so a member
		// that names a hidden claim fails as well.
		const res = await compose(JSON.stringify({ job_description: "Kafka engineer" }));
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			cv_text: "## Skills\n- Kafka permissioned\n- Kafka public",
			derived_from_claim_ids: ["clm_permissioned", "clm_public"],
		});
	});

	it("refuses a job text that matches no claim, and never answers with an empty CV", async () => {
		const res = await compose(JSON.stringify({ job_description: "Gardener wanted" }));
		expect(res.status).toBe(400);
		const { error } = (await res.json()) as { error: { message: string } };
		expect(error.message).toContain("no claim that a CV can show");
	});

	it.each([
		"",
		"null",
		"[]",
		"{",
		"{}",
		'{"job_description":"  "}',
		'{"job_description":["Kafka"]}',
	])("answers 400 to the body %s", async (body) => {
		const res = await compose(body);
		expect(res.status).toBe(400);
		expect(await res.text()).toContain('"symbol":"malformed_input"');
	});

	it("composes nothing without the admin token", async () => {
		const res = await compose(JSON.stringify({ job_description: "Kafka engineer" }), true);
		expect(res.status).toBe(401);
		expect(await res.text()).not.toContain("Kafka");
	});

	it("is served without the token, with a policy that runs no inline script", async () => {
		const page = await server.rawFetch("/cv");
		expect(page.status).toBe(200);
		expect(page.headers.get("content-type")).toMatch(/^text\/html/);
		expect(page.headers.get("content-security-policy")).toContain("script-src 'self';");
		expect(page.headers.get("x-content-type-options")).toBe("nosniff");
		expect(page.headers.get("referrer-policy")).toBe("no-referrer");
		// What the policy would block must not be there, or the page is broken in a browser.
		const html = await page.text();
		expect(html.match(/<script\b[^>]*>[^<]*/g)).toEqual(['<script src="/cv.js" defer>']);
		expect(html).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i);
		expect((await server.rawFetch("/cv.js")).status).toBe(200);
	});

	it("keeps the token in the page only", async () => {
		// WHY: the origin also serves text and files from strangers. A stored token is there for
		// every script that ever runs on it, and a named field ends up in the address.
		const script = readFileSync(new URL("../../../../web/cv.js", import.meta.url), "utf8");
		const html = readFileSync(new URL("../../../../web/cv.html", import.meta.url), "utf8");
		expect(script).not.toMatch(/Storage|indexedDB|cookie|location|history/);
		expect(html.match(/<(input|textarea)\b[^>]*\sname=/g)).toBeNull();
		// The script finds every element it asks for.
		const wanted = [...script.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]);
		expect(wanted).toContain("token");
		for (const id of wanted) expect(html).toContain(`id="${id}"`);
	});
});
