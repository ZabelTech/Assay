// #7 end-to-end acceptance test.
//
// Drives the onboarding sequence in one run against the admin API. Test setup plants the
// initial subject email via the admin bootstrap path, then the scripted client: is refused
// before verification -> triggers verification -> completes verification -> authors a claim
// -> solicits an endorsement -> issues a token -> reads the claim over MCP with it ->
// lists tokens -> revokes the token -> reads the audit log.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

function extractChallenge(body: string): string {
	const m = body.match(/challenge=([a-z0-9_-]+)/i);
	if (!m) throw new Error("no challenge in mail body");
	return m[1]!;
}

describe("#7 end-to-end acceptance", () => {
	let server: TestServer;
	beforeEach(async () => {
		// The default helper seeds the subject (equivalent to `cairn admin bootstrap
		// --subject alice@example.com`). subjectVerified=false starts the e2e at the
		// realistic pre-verification state.
		server = await buildTestServer({ subjectVerified: false });
	});
	afterEach(() => server.close());

	it("drives the full onboarding sequence end-to-end", async () => {
		// 1. Pre-verification state checks: serving and token issuance refused.
		const preServe = await server.request({
			method: "tools/call",
			params: { name: "list_claims", arguments: {} },
		});
		expect(preServe.body.error?.code).toBe(-32007); // subject_unverified

		const preToken = await server.adminFetch("/admin/api/tokens", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(preToken.status).toBe(412); // precondition_failed_verification

		// 2. Verification: start → consume challenge → complete.
		await server.adminFetch("/admin/api/subject/verify/start", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: server.subject, method: "click_through_link" }),
		});
		const challenge = extractChallenge(server.outbox()[0]!.body);
		const verifyRes = await server.rawFetch(
			`/admin/api/subject/verify/complete?challenge=${challenge}`,
		);
		expect(verifyRes.status).toBe(200);

		// 3. Direct authoring.
		const directRes = await server.adminFetch("/admin/api/claims", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				type: "identity",
				value: { name: "Alice", headline: "Senior engineer" },
			}),
		});
		expect(directRes.status).toBe(201);
		const { claim: authored } = (await directRes.json()) as { claim: { claim_id: string } };

		// 4. Solicit an endorsement → consume challenge → assert email_attested claim landed.
		const solicitRes = await server.adminFetch("/admin/api/endorsement/solicit", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				endorser_email: "bob@example.com",
				endorser_name: "Bob",
				value: { endorser_name: "Bob", summary: "Strong tech lead" },
			}),
		});
		expect(solicitRes.status).toBe(202);
		const endorsementChallenge = extractChallenge(server.outbox().at(-1)!.body);
		const completeRes = await server.rawFetch(
			`/admin/api/endorsement/complete?challenge=${endorsementChallenge}`,
		);
		expect(completeRes.status).toBe(200);
		const endorsementClaim = server.claims.list({ type: "endorsement" })[0];
		expect(endorsementClaim?.attestation.level).toBe("email_attested");

		// 5. Issue → list → revoke → list (revoked entry still present); drive MCP with it.
		const issued = await server.adminFetch("/admin/api/tokens", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ audience_hint: "recruiter@example.com", purpose: "interviews" }),
		});
		expect(issued.status).toBe(201);
		const { token, token_id } = (await issued.json()) as { token: string; token_id: string };

		const listBefore = await server.adminFetch("/admin/api/tokens");
		const listBeforeBody = (await listBefore.json()) as {
			tokens: { token_id: string; revoked: boolean }[];
		};
		const before = listBeforeBody.tokens.find((t) => t.token_id === token_id)!;
		expect(before.revoked).toBe(false);

		// Read the authored claim over MCP with the issued token (creates audit entries).
		const mcpRes = await server.request({
			method: "tools/call",
			params: { name: "list_claims", arguments: {} },
			token,
		});
		expect(mcpRes.body.error).toBeUndefined();
		const served = (mcpRes.body.result.claims as { claim_id: string }[]).map((c) => c.claim_id);
		expect(served).toContain(authored.claim_id);

		await server.adminFetch(`/admin/api/tokens/${token_id}`, { method: "DELETE" });
		const listAfter = await server.adminFetch("/admin/api/tokens");
		const listAfterBody = (await listAfter.json()) as {
			tokens: { token_id: string; revoked: boolean }[];
		};
		const after = listAfterBody.tokens.find((t) => t.token_id === token_id)!;
		expect(after.revoked).toBe(true);

		// 6. Read the audit log; assert it contains the MCP request we made.
		const audit = await server.adminFetch("/admin/api/audit");
		const auditBody = (await audit.json()) as {
			entries: { token_id: string | null; tool: string }[];
		};
		expect(auditBody.entries.some((e) => e.token_id === token_id && e.tool === "list_claims")).toBe(
			true,
		);
	});
});
