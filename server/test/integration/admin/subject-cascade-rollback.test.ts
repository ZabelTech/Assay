// A change of the candidate's address rewrites claims, deletes endorsements, deletes pending
// requests and moves the subject pointer. It must happen completely or not at all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emailAttestedEndorsement, permissionedEmploymentClaim } from "../../fixtures/claims.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const oldEmail = "alice@example.com";
const newEmail = "alice@newdomain.example";

function challengeIn(body: string): string {
	const found = body.match(/challenge=([a-z0-9_-]+)/i)?.[1];
	if (!found) throw new Error("the mail holds no challenge");
	return found;
}

describe("change of address", () => {
	let server: TestServer;
	let pendingId: string;
	let completedId: string;

	beforeEach(async () => {
		server = await buildTestServer({ subject: oldEmail, subjectVerified: true });
		server.claims.insert(permissionedEmploymentClaim);
		server.claims.insert(emailAttestedEndorsement);
		pendingId = server.subjects.createEndorsementChallenge({
			endorser_email: "pending@example.org",
			value: { summary: "invented" },
		}).solicitation_id;
		const completed = server.subjects.createEndorsementChallenge({
			endorser_email: "completed@example.org",
			value: { summary: "invented" },
		});
		completedId = completed.solicitation_id;
		server.subjects.consumeEndorsementChallenge(completed.challenge);
	});
	afterEach(() => {
		vi.restoreAllMocks();
		server.close();
	});

	async function changeAddress(): Promise<Response> {
		await server.adminFetch("/admin/api/subject/change-email", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ new_email: newEmail }),
		});
		const mail = server.outbox().at(-1);
		if (!mail) throw new Error("no mail was sent");
		return server.rawFetch(
			`/admin/api/subject/verify/complete?challenge=${challengeIn(mail.body)}`,
		);
	}

	it("changes nothing when its last step fails", async () => {
		// WHY: a half-done change leaves claims under an address that is not the subject, and
		// the endorsements are already gone. The last step is the one to break: every earlier
		// write has happened by then.
		vi.spyOn(server.subjects, "setCurrentSubject").mockImplementation(() => {
			throw new Error("invented failure in the last step");
		});

		const res = await changeAddress();

		expect(res.status).toBe(500);
		expect(server.subjects.getCurrentSubject()).toBe(oldEmail);
		expect(server.claims.get(permissionedEmploymentClaim.claim_id)?.subject).toBe(oldEmail);
		expect(server.claims.get(emailAttestedEndorsement.claim_id)).toBeDefined();
		expect(server.subjects.findEndorsementSolicitation(pendingId)?.state).toBe("pending");
	});

	it("removes pending endorsement requests and keeps the record of completed ones", async () => {
		// WHY: a completed request is history the candidate can still list.
		const res = await changeAddress();

		expect(res.status).toBe(200);
		expect(server.subjects.getCurrentSubject()).toBe(newEmail);
		expect(server.subjects.findEndorsementSolicitation(pendingId)).toBeUndefined();
		expect(server.subjects.findEndorsementSolicitation(completedId)?.state).toBe("completed");
	});
});
