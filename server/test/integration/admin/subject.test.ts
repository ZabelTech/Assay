// #7 admin subject lifecycle — start / resend verification, GET current subject, the shortcut of the
// command line, and change-email with cascade (rewrite self_attested subjects, remove email_attested claims,
// remove pending endorsement solicitations).
//
// Acceptance bullets pinned:
// - "A change-email request that completes verification rewrites `subject` on every existing
//    `self_attested` claim; `email_attested` claims and pending endorsement solicitations are
//    removed and must be re-solicited"
// - "Resend and change-email controls are exercised by the test"
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import { verifySubjectManually } from "../../../src/verification/subject.js";
import { emailAttestedEndorsement } from "../../fixtures/claims.js";
import { confirmLastLink, lastLink } from "../../helpers/confirm.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

function selfAttestedClaim(claim_id: string, subject: string, type = "skill"): Claim {
	return {
		claim_id,
		subject,
		type,
		value:
			type === "employment"
				? { employer: "Example", title: "Engineer", start_date: "2020", status: "current" }
				: { name: "test" },
		attestation: { level: "self_attested" },
		visibility: "permissioned",
		created_at: "2026-01-01T00:00:00Z",
		updated_at: "2026-01-01T00:00:00Z",
	} as Claim;
}

function emailAttestedClaim(claim_id: string, subject: string): Claim {
	return { ...emailAttestedEndorsement, claim_id, subject };
}

describe("#7 admin subject lifecycle", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ subjectVerified: false });
	});
	afterEach(() => server.close());

	describe("GET /admin/api/subject", () => {
		it("returns the current subject + verified=false on first read", async () => {
			const res = await server.adminFetch("/admin/api/subject");
			expect(res.status).toBe(200);
			const body = (await res.json()) as { email: string; verified: boolean };
			expect(body.email).toBe(server.subject);
			expect(body.verified).toBe(false);
		});

		it("rejects unauthenticated", async () => {
			const res = await server.adminFetch("/admin/api/subject", { noAuth: true });
			expect(res.status).toBe(401);
		});
	});

	describe("verify start / resend / complete", () => {
		it("start sends a challenge email; resend issues a fresh challenge", async () => {
			const start = await server.adminFetch("/admin/api/subject/verify/start", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ email: server.subject, method: "click_through_link" }),
			});
			expect(start.status).toBe(202);
			expect(server.outbox().length).toBe(1);
			const first = lastLink(server);

			const resend = await server.adminFetch("/admin/api/subject/verify/resend", {
				method: "POST",
			});
			expect(resend.status).toBe(202);
			expect(server.outbox().length).toBe(2);
			expect(lastLink(server)).not.toBe(first);
		});

		it("resend before start is rejected with 400", async () => {
			const resend = await server.adminFetch("/admin/api/subject/verify/resend", {
				method: "POST",
			});
			expect(resend.status).toBe(400);
		});

		it("complete via the mailed link (no auth — challenge is the credential)", async () => {
			await server.adminFetch("/admin/api/subject/verify/start", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ email: server.subject, method: "click_through_link" }),
			});
			expect((await confirmLastLink(server)).status).toBe(200);

			const after = await server.adminFetch("/admin/api/subject");
			const body = (await after.json()) as { verified: boolean };
			expect(body.verified).toBe(true);
		});

		it("all admin endpoints reject missing bearer", async () => {
			const calls: Array<[string, string]> = [
				["GET", "/admin/api/subject"],
				["POST", "/admin/api/subject/verify/start"],
				["POST", "/admin/api/subject/verify/resend"],
				["POST", "/admin/api/subject/change-email"],
			];
			for (const [method, path] of calls) {
				const res = await server.adminFetch(path, { method, noAuth: true });
				expect(res.status).toBe(401);
			}
		});
	});

	describe("change-email with cascade", () => {
		const oldEmail = "alice@example.com";
		const newEmail = "alice@newdomain.com";

		beforeEach(async () => {
			// Verify current subject first (change-email only makes sense post-verification).
			await server.adminFetch("/admin/api/subject/verify/start", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ email: oldEmail, method: "click_through_link" }),
			});
			await confirmLastLink(server);

			// Seed a few claims of each attestation level + a pending endorsement.
			server.claims.insert(selfAttestedClaim("clm_self_1", oldEmail, "skill"));
			server.claims.insert(selfAttestedClaim("clm_self_2", oldEmail, "employment"));
			server.claims.insert(emailAttestedClaim("clm_email_1", oldEmail));
			server.subjects.createEndorsementChallenge({
				endorser_email: "bob@acme.com",
				endorser_name: "Bob",
				value: { text: "endorsement payload" },
			});
		});

		it("change-email triggers a fresh challenge against the new address", async () => {
			const res = await server.adminFetch("/admin/api/subject/change-email", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ new_email: newEmail }),
			});
			expect(res.status).toBe(202);

			// Mail should go to the new address.
			const mail = server.outbox().at(-1)!;
			expect(mail.to).toBe(newEmail);
		});

		it("change takes effect only on successful verification of the new email", async () => {
			await server.adminFetch("/admin/api/subject/change-email", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ new_email: newEmail }),
			});

			// Before completion, the current subject is still the old email.
			const before = await server.adminFetch("/admin/api/subject");
			const beforeBody = (await before.json()) as { email: string };
			expect(beforeBody.email).toBe(oldEmail);

			// Complete the challenge for the new email.
			expect((await confirmLastLink(server)).status).toBe(200);

			const after = await server.adminFetch("/admin/api/subject");
			const afterBody = (await after.json()) as { email: string; verified: boolean };
			expect(afterBody.email).toBe(newEmail);
			expect(afterBody.verified).toBe(true);
		});

		it("on successful change, self_attested claims have subject rewritten atomically", async () => {
			await server.adminFetch("/admin/api/subject/change-email", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ new_email: newEmail }),
			});
			await confirmLastLink(server);

			const self1 = server.claims.get("clm_self_1");
			const self2 = server.claims.get("clm_self_2");
			expect(self1?.subject).toBe(newEmail);
			expect(self2?.subject).toBe(newEmail);
		});

		it("on successful change, email_attested claims are removed", async () => {
			expect(server.claims.get("clm_email_1")?.attestation.level).toBe("email_attested");
			await server.adminFetch("/admin/api/subject/change-email", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ new_email: newEmail }),
			});
			await confirmLastLink(server);

			expect(server.subjects.currentSubject()).toBe(newEmail);
			expect(server.claims.get("clm_email_1")).toBeUndefined();
		});

		it("on successful change, pending endorsement solicitations are removed", async () => {
			const pending = () =>
				server.subjects.listEndorsementSolicitations().filter((row) => row.state === "pending");
			expect(pending()).toHaveLength(1);
			await server.adminFetch("/admin/api/subject/change-email", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ new_email: newEmail }),
			});
			await confirmLastLink(server);

			// The pending endorsement challenge seeded in beforeEach should be gone.
			expect(server.subjects.currentSubject()).toBe(newEmail);
			expect(pending()).toEqual([]);
		});
	});
});

describe("bootstrap shortcut", () => {
	let server: TestServer;
	afterEach(() => server.close());

	it("a different letter case verifies the server's subject, and the admin API shows the label", async () => {
		// WHY: the command used to mark its argument, so another spelling left the server unverified
		// while it printed success.
		server = await buildTestServer({ subjectVerified: false });
		server.subjects.seedSubject("Alice@Example.test");
		server.subjects.setCurrentSubject("Alice@Example.test");
		expect(verifySubjectManually(server, "alice@example.test")).toMatchObject({
			email: "Alice@Example.test",
			verified_now: true,
		});
		expect(server.subjects.isVerified("Alice@Example.test")).toBe(true);
		expect(server.subjects.isVerified("alice@example.test")).toBe(false);
		const shown = (await (await server.adminFetch("/admin/api/subject")).json()) as Record<
			string,
			unknown
		>;
		expect(shown).toMatchObject({
			email: "Alice@Example.test",
			verified: true,
			challenge_method: "x:manual_cli",
		});
	});

	it("keeps the record of a subject that was verified by link", async () => {
		// WHY: the label says how the address was proved. A shortcut that overwrites it hides a real proof.
		server = await buildTestServer({ subjectVerified: false });
		server.subjects.markVerified(server.subject, { challenge_method: "click_through_link" });
		server.db.prepare(`UPDATE subjects SET verified_at = '2026-01-01T00:00:00.000Z'`).run();
		expect(verifySubjectManually(server, server.subject)).toEqual({
			email: server.subject,
			verified_now: false,
			verified_at: "2026-01-01T00:00:00.000Z",
			challenge_method: "click_through_link",
		});
		const shown = (await (await server.adminFetch("/admin/api/subject")).json()) as Record<
			string,
			unknown
		>;
		expect(shown).toMatchObject({
			verified_at: "2026-01-01T00:00:00.000Z",
			challenge_method: "click_through_link",
		});
	});

	it("another address fails with both addresses in the message and verifies nothing", async () => {
		server = await buildTestServer({ subjectVerified: false });
		expect(() => verifySubjectManually(server, "mallory@evil.test")).toThrow(
			new RegExp(`${server.subject.replace(/[.+]/g, "\\$&")}.*mallory@evil\\.test`),
		);
		expect(() => verifySubjectManually(server, "not-an-email")).toThrow();
		expect(server.subjects.isVerified(server.subject)).toBe(false);
		expect(server.subjects.isVerified("mallory@evil.test")).toBe(false);
	});
});
