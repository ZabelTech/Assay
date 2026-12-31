// The tools get the subject of this request. WHY: after the stored subject changes, a derived claim
// must carry the new address at once, without a restart. The change is made in the store, so this
// file does not depend on the mail routes.
import { afterEach, expect, it } from "vitest";
import { type TestServer, buildTestServer } from "../helpers/server.js";

const NEW = "alice@new.example";
let server: TestServer | undefined;
afterEach(() => {
	server?.close();
	server = undefined;
});

async function derivedSubjects(s: TestServer) {
	const res = await s.request({
		method: "tools/call",
		params: { name: "query_career", arguments: { information_needed: "TypeScript" } },
	});
	const claims = res.body.result.claims as { subject: string; attestation: { level: string } }[];
	return claims.filter((c) => c.attestation.level === "derived").map((c) => c.subject);
}

it("a derived claim carries the subject that is stored at the time of the request", async () => {
	server = await buildTestServer();
	const created = await server.adminFetch("/admin/api/claims", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ type: "skill", value: { name: "TypeScript" }, visibility: "public" }),
	});
	expect(created.status).toBe(201);
	// Asked once before the change: a value kept from the first request would survive it.
	expect(await derivedSubjects(server)).toEqual([server.subject]);
	server.subjects.setCurrentSubject(NEW);
	server.subjects.markVerified(NEW, { challenge_method: "click_through_link" });
	// Without a derived claim in the answer this test would prove nothing.
	expect(await derivedSubjects(server)).toEqual([NEW]);
});
