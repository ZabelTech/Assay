// What the routes that send mail do on a server without mail settings. They say so before they change
// anything. A link that was mailed earlier still works: its completion needs no mail.
import { afterEach, describe, expect, it } from "vitest";
import { open, readForm, submit } from "../../helpers/confirm.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

function post(server: TestServer, path: string, body: unknown = {}): Promise<Response> {
	return server.adminFetch(path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

const endorsement = { endorser_name: "Bob Example", summary: "Calm under pressure." };

const challengeRows = (server: TestServer) =>
	server.db.prepare(`SELECT challenge, consumed FROM subject_challenges ORDER BY rowid`).all();

describe("mail off", () => {
	let server: TestServer;
	afterEach(() => server.close());

	it("answers 503 on the three routes that send mail, before any row is written or closed", async () => {
		// WHY: a route that answers 202 while no mail can leave tells the candidate to wait for nothing.
		server = await buildTestServer({ mailer: null });
		// One open link from a time when mail worked. A refused request must not close it.
		server.subjects.createChallenge(server.subject, Date.now());
		const before = challengeRows(server);
		for (const [path, body] of [
			["/admin/api/subject/verify/start", {}],
			["/admin/api/subject/verify/resend", {}],
			["/admin/api/subject/change-email", { new_email: "alice@new.test" }],
		] as [string, unknown][]) {
			const res = await post(server, path, body);
			expect([path, res.status]).toEqual([path, 503]);
			const answer = (await res.json()) as { error: { data?: { symbol?: string } } };
			expect(answer.error.data?.symbol, path).toBe("mail_unavailable");
		}
		expect(challengeRows(server)).toEqual(before);
	});

	it("an open link still shows its page and completes on a server without a mailer", async () => {
		// WHY: the link may have been mailed before mail was switched off.
		server = await buildTestServer({ mailer: null, subjectVerified: false });
		const challenge = server.subjects.createChallenge(server.subject, Date.now());
		const link = `${server.operatorUrl}/verify/subject?challenge=${challenge}`;
		expect((await submit(server, await readForm(link, await open(server, link)))).status).toBe(200);
		expect(server.subjects.isVerified(server.subject)).toBe(true);
	});

	it("with a mailer each of the three routes sends one mail", async () => {
		server = await buildTestServer({ subjectVerified: true });
		expect((await post(server, "/admin/api/subject/verify/start")).status).toBe(202);
		expect((await post(server, "/admin/api/subject/verify/resend")).status).toBe(202);
		expect(
			(await post(server, "/admin/api/subject/change-email", { new_email: "alice@new.test" }))
				.status,
		).toBe(202);
		expect(server.outbox().map((m) => m.to)).toEqual([
			server.subject,
			server.subject,
			"alice@new.test",
		]);
	});

	it("answers 503 on solicit and re-solicit and leaves every request as it was", async () => {
		// WHY: a request listed as pending while no mail can leave makes the candidate wait for nothing,
		// and a re-solicit that cannot send must not end the link that was mailed earlier.
		server = await buildTestServer({ mailer: null });
		const { solicitation_id } = server.subjects.createEndorsementChallenge({
			endorser_email: "bob@acme.test",
			value: endorsement,
		});
		const requests = () =>
			server.db.prepare(`SELECT * FROM endorsement_challenges ORDER BY rowid`).all();
		const before = requests();
		for (const [path, body] of [
			["/admin/api/endorsement/solicit", { endorser_email: "carol@acme.test", value: endorsement }],
			[`/admin/api/endorsement/${solicitation_id}/resolicit`, {}],
			// The missing mailer answers before anything else is looked at.
			["/admin/api/endorsement/solicit", {}],
			["/admin/api/endorsement/sol_none/resolicit", {}],
		] as [string, unknown][]) {
			const res = await post(server, path, body);
			expect([path, res.status]).toEqual([path, 503]);
			const answer = (await res.json()) as { error: { data?: { symbol?: string } } };
			expect(answer.error.data?.symbol, path).toBe("mail_unavailable");
		}
		expect(requests()).toEqual(before);
	});

	it("an open endorsement link still shows its page and creates its claim on a server without a mailer", async () => {
		// WHY: the link may have been mailed before mail was switched off.
		server = await buildTestServer({ mailer: null });
		const { challenge } = server.subjects.createEndorsementChallenge({
			endorser_email: "bob@acme.test",
			value: endorsement,
		});
		const link = `${server.operatorUrl}/verify/endorsement?challenge=${challenge}`;
		expect((await submit(server, await readForm(link, await open(server, link)))).status).toBe(200);
		expect(server.claims.list({ type: "endorsement" })).toHaveLength(1);
	});

	it("with a mailer solicit and re-solicit send one mail each", async () => {
		server = await buildTestServer();
		const res = await post(server, "/admin/api/endorsement/solicit", {
			endorser_email: "bob@acme.test",
			value: endorsement,
		});
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(
			202,
		);
		expect(server.outbox().map((m) => m.to)).toEqual(["bob@acme.test", "bob@acme.test"]);
	});
});
