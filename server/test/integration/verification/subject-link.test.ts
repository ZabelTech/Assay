// The link that verifies or changes the address of the subject. Mail scanners and link previews open
// every link they see, so only the button on the page may act, once, within 24 hours and only while
// no newer link was sent. A change deletes endorsements, so it happens completely or not at all.
//
// Shape of every test here, because a weaker one passes with a broken server:
//   1. the link is taken from the mail, never built by the test;
//   2. GET and HEAD must leave the state unchanged;
//   3. a refusal is followed, in the same test, by a link that completes.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import { emailAttestedEndorsement } from "../../fixtures/claims.js";
import { confirmLastLink, lastLink, open, readForm, submit } from "../../helpers/confirm.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const HOUR = 3_600_000;

// Strings that are not one plain address. A mail library reads most of them as another recipient.
const BAD_ADDRESSES = [
	"a@evil.test(stripe.test)",
	"stripe.test:a@evil.test;",
	"<a@evil.test>",
	"bob@stripe.test,eve",
	"../../x@y.test",
	"a@stripe.test;b",
	'"x"<a@evil.test>',
	"a@stripe.test,<b%40evil.test>",
	"a@stripe.test>",
	"bob@-acme.test",
	"bob@acme..test",
	"bob@acme.test\u0000",
	"x@stripe.test@evil.test",
	"bob@stripe.test, eve@evil.test",
	"not-an-email",
	"bob@acme.test\r\nBcc: eve@evil.test",
];

function post(server: TestServer, path: string, body: unknown = {}): Promise<Response> {
	return server.adminFetch(path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

function selfClaim(claim_id: string, subject: string): Claim {
	return {
		claim_id,
		subject,
		type: "skill",
		value: { name: "test" },
		attestation: { level: "self_attested" },
		visibility: "permissioned",
		created_at: "2026-01-01T00:00:00.000Z",
		updated_at: "2026-01-01T00:00:00.000Z",
	} as Claim;
}

function openChallenges(server: TestServer): number {
	const row = server.db
		.prepare(`SELECT COUNT(*) AS n FROM subject_challenges WHERE consumed = 0`)
		.get() as {
		n: number;
	};
	return row.n;
}

const challengeRows = (server: TestServer) =>
	server.db.prepare(`SELECT challenge, consumed FROM subject_challenges ORDER BY rowid`).all();

describe("the subject link", () => {
	let server: TestServer;
	afterEach(() => {
		vi.restoreAllMocks();
		server.close();
	});

	it("HEAD and GET of the mailed link change nothing; pressing the button verifies the subject", async () => {
		server = await buildTestServer({ subjectVerified: false });
		expect((await post(server, "/admin/api/subject/verify/start")).status).toBe(202);
		const link = lastLink(server);

		await open(server, link, "HEAD");
		expect(server.subjects.isVerified(server.subject), "HEAD must not verify").toBe(false);
		const page = await open(server, link);
		expect(server.subjects.isVerified(server.subject), "GET must not verify").toBe(false);
		expect(openChallenges(server)).toBe(1);

		const form = await readForm(link, page);
		expect(form.html).toContain(server.subject);
		expect((await submit(server, form)).status).toBe(200);
		expect(server.subjects.isVerified(server.subject)).toBe(true);
		// Single use: pressing again is refused.
		expect((await submit(server, form)).status).toBe(400);
	});

	it("a form body over 10,000 bytes is refused with 413 and changes nothing; the same link completes afterwards", async () => {
		server = await buildTestServer({ subjectVerified: false });
		await post(server, "/admin/api/subject/verify/start");
		const link = lastLink(server);
		const page = await open(server, link);
		expect(server.subjects.isVerified(server.subject)).toBe(false);
		const form = await readForm(link, page);
		// The public POST reads a bounded body: nobody needs a credential to send one.
		expect((await submit(server, form, { fields: { filler: "x".repeat(20_000) } })).status).toBe(
			413,
		);
		expect(server.subjects.isVerified(server.subject)).toBe(false);
		expect(openChallenges(server)).toBe(1);
		expect((await submit(server, form)).status).toBe(200);
		expect(server.subjects.isVerified(server.subject)).toBe(true);
	});

	it("the confirm page cannot be framed, cached or scripted, and sends no referrer", async () => {
		server = await buildTestServer({ subjectVerified: false });
		await post(server, "/admin/api/subject/verify/start");
		const page = await open(server, lastLink(server));
		expect(page.headers.get("content-type") ?? "").toMatch(/^text\/html/);
		const csp = page.headers.get("content-security-policy") ?? "";
		expect(csp).toContain("default-src 'none'");
		expect(csp).toContain("form-action 'self'");
		expect(csp).toContain("frame-ancestors 'none'");
		expect(csp).not.toContain("script-src");
		expect(page.headers.get("cache-control") ?? "").toContain("no-store");
		expect(page.headers.get("x-content-type-options")).toBe("nosniff");
		// The address of the page holds the challenge. It must not travel in a Referer header.
		expect(page.headers.get("referrer-policy")).toBe("no-referrer");
	});

	it("a link older than 24 hours is refused, and a fresh link completes", async () => {
		server = await buildTestServer({ subjectVerified: false });
		await post(server, "/admin/api/subject/verify/start");
		const oldLink = lastLink(server);
		const page = await open(server, oldLink);
		expect(server.subjects.isVerified(server.subject)).toBe(false);
		const oldForm = await readForm(oldLink, page);

		// The page was opened in time, the button is pressed 25 hours after the mail.
		server.db
			.prepare(`UPDATE subject_challenges SET created_at = ?`)
			.run(new Date(Date.now() - 25 * HOUR).toISOString());
		expect((await submit(server, oldForm)).status).toBe(400);
		expect(server.subjects.isVerified(server.subject)).toBe(false);
		expect((await open(server, oldLink)).status).toBe(400);

		await post(server, "/admin/api/subject/verify/start");
		const freshLink = lastLink(server);
		expect(freshLink).not.toBe(oldLink);
		expect(
			(await submit(server, await readForm(freshLink, await open(server, freshLink)))).status,
		).toBe(200);
		expect(server.subjects.isVerified(server.subject)).toBe(true);
	});

	it("a link of 23 hours still shows its page and completes", async () => {
		// WHY: a link that dies after 24 minutes also passes every test of refusal.
		server = await buildTestServer({ subjectVerified: false });
		await post(server, "/admin/api/subject/verify/start");
		const link = lastLink(server);
		server.db
			.prepare(`UPDATE subject_challenges SET created_at = ?`)
			.run(new Date(Date.now() - 23 * HOUR).toISOString());
		expect((await submit(server, await readForm(link, await open(server, link)))).status).toBe(200);
		expect(server.subjects.isVerified(server.subject)).toBe(true);
	});

	it("a new link deletes the rows of links that stopped working more than 30 days ago, and no younger row", async () => {
		// WHY: a row holds an address. A change of address can name one that belongs to somebody else.
		server = await buildTestServer({ subjectVerified: false });
		const row = server.db.prepare(
			`INSERT INTO subject_challenges (challenge, email, method, created_at, consumed) VALUES (?, ?, 'click_through_link', ?, ?)`,
		);
		const at = (days: number) => new Date(Date.now() - days * 24 * HOUR).toISOString();
		row.run("used-32-days", "old@x.test", at(32), 1);
		row.run("open-32-days", "old@x.test", at(32), 0);
		row.run("used-30-days", "young@x.test", at(30), 1);
		expect((await post(server, "/admin/api/subject/verify/start")).status).toBe(202);
		const kept = (challengeRows(server) as Array<{ challenge: string }>).map((r) => r.challenge);
		expect(kept).toHaveLength(2);
		expect(kept[0]).toBe("used-30-days");
	});

	it("the start of the server deletes the old rows, also when no new link is ever made", async () => {
		// WHY: a server that sends no mail any more would keep the addresses for ever.
		const dir = mkdtempSync(join(tmpdir(), "subject-link-"));
		try {
			const env = { DB_PATH: join(dir, "t.db") };
			const first = await buildTestServer({ env });
			const row = first.db.prepare(
				`INSERT INTO subject_challenges (challenge, email, method, created_at, consumed) VALUES (?, 'old@x.test', 'click_through_link', ?, 1)`,
			);
			row.run("used-32-days", new Date(Date.now() - 32 * 24 * HOUR).toISOString());
			row.run("used-30-days", new Date(Date.now() - 30 * 24 * HOUR).toISOString());
			first.close();
			server = await buildTestServer({ env });
			expect(challengeRows(server)).toEqual([{ challenge: "used-30-days", consumed: 1 }]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("a newer link replaces the older one, and the newer one completes", async () => {
		server = await buildTestServer({ subjectVerified: false });
		await post(server, "/admin/api/subject/verify/start");
		const first = lastLink(server);
		const firstPage = await open(server, first);
		expect(server.subjects.isVerified(server.subject)).toBe(false);
		const firstForm = await readForm(first, firstPage);

		expect((await post(server, "/admin/api/subject/verify/resend")).status).toBe(202);
		const second = lastLink(server);
		expect(second).not.toBe(first);
		expect(openChallenges(server), "at most one open challenge").toBe(1);

		expect((await submit(server, firstForm)).status).toBe(400);
		expect(server.subjects.isVerified(server.subject)).toBe(false);
		expect((await submit(server, await readForm(second, await open(server, second)))).status).toBe(
			200,
		);
		expect(server.subjects.isVerified(server.subject)).toBe(true);
	});

	it("verify/start with another address answers 400 and sends no mail; without an address it sends one", async () => {
		server = await buildTestServer({ subjectVerified: false });
		for (const email of [42, {}, "other@x.test\r\nBcc: eve@evil.test"]) {
			expect(
				(await post(server, "/admin/api/subject/verify/start", { email })).status,
				JSON.stringify(email),
			).toBe(400);
		}
		const res = await post(server, "/admin/api/subject/verify/start", { email: "other@x.test" });
		expect(res.status).toBe(400);
		expect(JSON.stringify(await res.json())).toContain("change-email");
		expect(server.outbox().length).toBe(0);
		expect(openChallenges(server)).toBe(0);

		expect((await post(server, "/admin/api/subject/verify/start")).status).toBe(202);
		expect(server.outbox().length).toBe(1);
		expect(server.outbox()[0]?.to).toBe(server.subject);
	});

	it("verify/start refuses the typed-code method and unknown methods and sends no mail", async () => {
		server = await buildTestServer({ subjectVerified: false });
		for (const method of ["code_return", "x:carrier_pigeon"]) {
			const res = await post(server, "/admin/api/subject/verify/start", { method });
			expect(res.status, method).toBe(400);
		}
		expect(server.outbox().length).toBe(0);
		expect(openChallenges(server)).toBe(0);
		expect(
			(await post(server, "/admin/api/subject/verify/start", { method: "click_through_link" }))
				.status,
		).toBe(202);
		expect(server.outbox().length).toBe(1);
		expect(server.outbox()[0]?.body).not.toMatch(/code/i);
	});

	it("change-email refuses every string that is not one plain address, and accepts a plain one", async () => {
		server = await buildTestServer({ subjectVerified: true });
		const accepted: string[] = [];
		for (const new_email of [...BAD_ADDRESSES, 42, {}, null]) {
			const res = await post(server, "/admin/api/subject/change-email", { new_email });
			if (res.status !== 400) accepted.push(`${JSON.stringify(new_email)} -> ${res.status}`);
		}
		expect(accepted).toEqual([]);
		expect(server.outbox().length).toBe(0);
		expect(openChallenges(server)).toBe(0);

		expect(
			(await post(server, "/admin/api/subject/change-email", { new_email: "alice@new.test" }))
				.status,
		).toBe(202);
		expect(server.outbox().map((m) => m.to)).toEqual(["alice@new.test"]);
	});

	it("a failing last step of a change leaves everything as it was, and the same link completes afterwards", async () => {
		server = await buildTestServer({ subjectVerified: true });
		const oldSubject = server.subject;
		server.claims.insert(selfClaim("clm_self_1", oldSubject));
		// Two endorsements and three pending requests: different numbers, so that no count can stand for another.
		for (const n of [1, 2]) {
			server.claims.insert({
				...emailAttestedEndorsement,
				claim_id: `clm_email_${n}`,
				subject: oldSubject,
			});
		}
		for (const who of ["bob", "carol", "dan"]) {
			server.subjects.createEndorsementChallenge({
				endorser_email: `${who}@acme.test`,
				value: { endorser_name: "Bob Example", summary: "Reliable." },
			});
		}
		await post(server, "/admin/api/subject/change-email", { new_email: "alice@new.test" });
		const link = lastLink(server);
		const page = await open(server, link);
		expect(server.subjects.getCurrentSubject(), "GET must not change the subject").toBe(oldSubject);
		const form = await readForm(link, page);
		// The page says what the button does: which address goes and which one comes.
		expect(form.html).toContain(oldSubject);
		expect(form.html).toContain("alice@new.test");
		// WHY: the button deletes endorsements. The candidate must read that before pressing it.
		expect(form.html).toContain("2 endorsements");
		expect(form.html).toContain("3 pending endorsement requests");

		const spy = vi.spyOn(server.subjects, "setCurrentSubject").mockImplementationOnce(() => {
			throw new Error("planted failure in the last step");
		});
		expect((await submit(server, form)).status).toBeGreaterThanOrEqual(500);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(server.subjects.getCurrentSubject()).toBe(oldSubject);
		expect(server.subjects.isVerified("alice@new.test"), "the new address stays unverified").toBe(
			false,
		);
		expect(openChallenges(server), "the link is still open").toBe(1);
		expect(server.claims.get("clm_self_1")?.subject).toBe(oldSubject);
		expect(server.claims.get("clm_email_1")).toBeDefined();
		expect(server.subjects.countPendingEndorsementChallenges()).toBe(3);

		expect((await submit(server, form)).status).toBe(200);
		expect(server.subjects.getCurrentSubject()).toBe("alice@new.test");
		expect(server.subjects.isVerified("alice@new.test")).toBe(true);
		expect(server.claims.get("clm_self_1")?.subject).toBe("alice@new.test");
		expect(server.claims.get("clm_email_1")).toBeUndefined();
		expect(server.subjects.countPendingEndorsementChallenges()).toBe(0);
		const row = server.adminAudit.list().find((r) => r.action === "subject.change");
		expect(row?.details).toMatchObject({ claims_deleted: 2, solicitations_deleted: 3 });
	});

	it("a completed change writes one audit row with both addresses and the counts, and sets updated_at twice", async () => {
		server = await buildTestServer({ subjectVerified: true });
		const oldSubject = server.subject;
		server.claims.insert(selfClaim("clm_self_1", oldSubject));
		server.claims.insert({
			...emailAttestedEndorsement,
			claim_id: "clm_email_1",
			subject: oldSubject,
		});
		await post(server, "/admin/api/subject/change-email", { new_email: "alice@new.test" });
		const link = lastLink(server);
		const challenge = new URL(link).searchParams.get("challenge") ?? "";
		const page = await open(server, link);
		expect(server.subjects.getCurrentSubject()).toBe(oldSubject);
		expect((await submit(server, await readForm(link, page))).status).toBe(200);

		const rows = server.adminAudit.list().filter((r) => r.action === "subject.change");
		expect(rows.length).toBe(1);
		const text = JSON.stringify(rows[0]);
		expect(text).toContain(oldSubject);
		expect(text).toContain("alice@new.test");
		expect(
			Object.values(rows[0]?.details ?? {}).filter((v) => v === 1).length,
			"two counts of 1",
		).toBeGreaterThanOrEqual(2);
		expect(challenge.length).toBeGreaterThan(10);
		expect(JSON.stringify(server.adminAudit.list())).not.toContain(challenge);

		const column = server.db
			.prepare(`SELECT updated_at FROM claims WHERE claim_id = 'clm_self_1'`)
			.get() as {
			updated_at: string;
		};
		expect(column.updated_at > "2026-01-01T00:00:00.000Z", "column updated_at moved").toBe(true);
		expect(server.claims.get("clm_self_1")?.updated_at, "body and column agree").toBe(
			column.updated_at,
		);
	});

	it("a stored claim that the checked write refuses stops the change; after its repair the same link completes", async () => {
		// WHY: the message of the refusal quotes confidential words, and the reader of the mail is not the candidate.
		server = await buildTestServer({ subjectVerified: true });
		const oldSubject = server.subject;
		const secret = "Built the risk reporting platform for Acme";
		const broken = {
			...selfClaim("clm_broken", oldSubject),
			type: "narrative",
			value: { text: secret },
			visibility: "confidential",
			disclosure: "Built the risk reporting platform as a contractor",
		};
		// With SQL, because the repository refuses it. Columns and body agree.
		server.db
			.prepare(
				`INSERT INTO claims (claim_id, subject, type, visibility, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				broken.claim_id,
				broken.subject,
				broken.type,
				broken.visibility,
				JSON.stringify(broken),
				broken.created_at,
				broken.updated_at,
			);
		await post(server, "/admin/api/subject/change-email", { new_email: "alice@new.test" });
		const link = lastLink(server);
		const form = await readForm(link, await open(server, link));
		const refused = await submit(server, form);
		expect(refused.status).toBe(400);
		expect(refused.headers.get("content-type") ?? "").toMatch(/^text\/html/);
		expect((await refused.text()).toLowerCase()).not.toMatch(/risk|reporting|clm_broken/);
		expect(server.subjects.getCurrentSubject()).toBe(oldSubject);
		expect(server.claims.get("clm_broken")?.subject).toBe(oldSubject);
		expect(openChallenges(server)).toBe(1);

		server.claims.delete("clm_broken");
		expect((await submit(server, form)).status).toBe(200);
		expect(server.subjects.getCurrentSubject()).toBe("alice@new.test");
	});

	it("the subject written in another letter case is the same subject: nothing is removed", async () => {
		server = await buildTestServer({ subjectVerified: false });
		// Stored directly, so that the test does not depend on how a setting is normalised at start.
		server.subjects.seedSubject("Alice@Example.test");
		server.subjects.setCurrentSubject("Alice@Example.test");
		server.claims.insert({
			...emailAttestedEndorsement,
			claim_id: "clm_email_1",
			subject: "Alice@Example.test",
		});
		expect(
			(await post(server, "/admin/api/subject/verify/start", { email: "alice@example.test" }))
				.status,
		).toBe(202);
		expect(server.outbox()[0]?.to, "the mail goes to the stored spelling").toBe(
			"Alice@Example.test",
		);
		const link = lastLink(server);
		const page = await open(server, link);
		expect(server.claims.get("clm_email_1"), "GET must not remove endorsements").toBeDefined();
		expect((await submit(server, await readForm(link, page))).status).toBe(200);
		expect(server.subjects.getCurrentSubject()).toBe("Alice@Example.test");
		expect(server.subjects.isVerified("Alice@Example.test")).toBe(true);
		expect(server.claims.get("clm_email_1")).toBeDefined();

		// The second entry: change-email with the same address in another spelling is not a change.
		expect(
			(await post(server, "/admin/api/subject/change-email", { new_email: "ALICE@example.test" }))
				.status,
		).toBe(202);
		expect(server.outbox().at(-1)?.to, "the mail goes to the stored spelling").toBe(
			"Alice@Example.test",
		);
		const again = lastLink(server);
		const againPage = await open(server, again);
		expect((await submit(server, await readForm(again, againPage))).status).toBe(200);
		expect(server.subjects.getCurrentSubject()).toBe("Alice@Example.test");
		expect(server.claims.get("clm_email_1"), "no endorsement is removed").toBeDefined();
	});

	it("a failed send answers an error, and resend recovers without server memory", async () => {
		server = await buildTestServer({ subjectVerified: false });
		vi.spyOn(server.mailer, "send").mockRejectedValueOnce(new Error("mail server refused"));
		const failed = await post(server, "/admin/api/subject/verify/start");
		// A fault of the server, never a 202: the one fault path answers it in the admin error shape.
		expect(failed.status).toBeGreaterThanOrEqual(500);
		expect(failed.headers.get("content-type") ?? "").toMatch(/json/);
		expect(server.outbox().length).toBe(0);

		expect((await post(server, "/admin/api/subject/verify/resend")).status).toBe(202);
		expect(server.outbox().length).toBe(1);
		const link = lastLink(server);
		const page = await open(server, link);
		expect(server.subjects.isVerified(server.subject)).toBe(false);
		expect((await submit(server, await readForm(link, page))).status).toBe(200);
		expect(server.subjects.isVerified(server.subject)).toBe(true);
	});

	it("GET /admin/api/subject shows when and how the subject was verified", async () => {
		server = await buildTestServer({ subjectVerified: false });
		const before = (await (await server.adminFetch("/admin/api/subject")).json()) as Record<
			string,
			unknown
		>;
		expect(before).toMatchObject({ verified: false, verified_at: null, challenge_method: null });
		server.subjects.markVerified(server.subject, { challenge_method: "x:manual_cli" });
		const after = (await (await server.adminFetch("/admin/api/subject")).json()) as Record<
			string,
			unknown
		>;
		expect(after.verified).toBe(true);
		expect(after.challenge_method).toBe("x:manual_cli");
		expect(String(after.verified_at)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
	});

	it("the page escapes the address it shows", async () => {
		server = await buildTestServer({ subjectVerified: true });
		expect(
			(await post(server, "/admin/api/subject/change-email", { new_email: "o'brien&co@new.test" }))
				.status,
		).toBe(202);
		const link = lastLink(server);
		const page = await open(server, link);
		expect(server.subjects.getCurrentSubject()).toBe(server.subject);
		const { html } = await readForm(link, page);
		expect(html).not.toContain("o'brien&co@");
		expect(html).toContain("&amp;co@new.test");
	});

	it("counts the 24 hours on the clock of the server, to the millisecond", async () => {
		// WHY: a handler that reads another clock than the rest of the server cannot be tested, and a
		// row that is written and read with two clocks lives longer or shorter than the page says.
		// Ten days ahead, so that one step that reads the clock of the machine gives a dead link.
		let now = Date.now() + 240 * HOUR;
		server = await buildTestServer({ subjectVerified: false, now: () => now });
		await post(server, "/admin/api/subject/verify/start");
		const link = lastLink(server);
		const form = await readForm(link, await open(server, link));
		now += 24 * HOUR;
		expect((await open(server, link)).status).toBe(400);
		expect((await submit(server, form)).status).toBe(400);
		expect(server.subjects.isVerified(server.subject)).toBe(false);
		now -= 1;
		expect((await submit(server, form)).status).toBe(200);
		expect(server.subjects.verificationOf(server.subject)).toEqual({
			verified: true,
			verified_at: new Date(now).toISOString(),
			challenge_method: "click_through_link",
		});
	});

	it("resend sends a working link to the address whose last link ran out", async () => {
		// WHY: this is when a candidate asks again. The address must come back, the old link must not.
		// Ten days ahead, so that one step that reads the clock of the machine gives a dead link.
		let now = Date.now() + 240 * HOUR;
		server = await buildTestServer({ subjectVerified: true, now: () => now });
		await post(server, "/admin/api/subject/change-email", { new_email: "alice@new.test" });
		const link = lastLink(server);
		expect((await open(server, link)).status).toBe(200);
		now += 25 * HOUR;
		expect((await open(server, link)).status).toBe(400);
		expect((await post(server, "/admin/api/subject/verify/resend")).status).toBe(202);
		expect(server.outbox().at(-1)?.to).toBe("alice@new.test");
		expect((await confirmLastLink(server)).status).toBe(200);
		expect(server.subjects.getCurrentSubject()).toBe("alice@new.test");
	});

	it("an address that is no plain address answers 400 with malformed_input and sends no mail", async () => {
		// WHY: each of these is the caller's mistake, never a fault of the server.
		server = await buildTestServer({ subjectVerified: true });
		const wrong = [
			42,
			{ address: "alice@new.test" },
			["alice@new.test"],
			"alice@new.test\r\nBcc: eve@evil.test",
			`${"a".repeat(65)}@new.test`,
			`alice@${"a.".repeat(130)}test`,
		];
		for (const [path, field] of [
			["/admin/api/subject/verify/start", "email"],
			["/admin/api/subject/change-email", "new_email"],
		] as const) {
			for (const value of wrong) {
				const res = await post(server, path, { [field]: value });
				const { error } = (await res.json()) as { error: { data: { symbol: string } } };
				expect([path, value, res.status, error.data.symbol]).toEqual([
					path,
					value,
					400,
					"malformed_input",
				]);
			}
		}
		expect(server.outbox()).toEqual([]);
		expect(openChallenges(server)).toBe(0);
		expect(server.logLines.filter((l) => l.event === "fault")).toEqual([]);
		expect(
			(await post(server, "/admin/api/subject/change-email", { new_email: "alice@new.test" }))
				.status,
		).toBe(202);
	});

	it("a post that holds no challenge is refused without a fault, and the link still works", async () => {
		// WHY: anybody can post here. A body that breaks the handler would fill the log with faults.
		// An address with a typed code was once accepted in place of the link.
		server = await buildTestServer({ subjectVerified: false });
		await post(server, "/admin/api/subject/verify/start");
		server.db.prepare(`UPDATE subject_challenges SET code = 'C0DE'`).run();
		const bodies: [string, string][] = [
			["application/x-www-form-urlencoded", ""],
			["application/x-www-form-urlencoded", "challenge="],
			["application/x-www-form-urlencoded", "challenge=never-issued"],
			["application/x-www-form-urlencoded", `email=${server.subject}&code=C0DE`],
			["application/json", JSON.stringify({ email: server.subject, code: "C0DE" })],
			["application/json", "null"],
			["multipart/form-data", "no boundary"],
			["application/x-www-form-urlencoded", "challenge=%E0%A4%A"],
		];
		for (const [type, body] of bodies) {
			const res = await server.rawFetch("/verify/subject", {
				method: "POST",
				headers: { "content-type": type },
				body,
			});
			expect(res.status, `${type}: ${body}`).toBe(400);
		}
		expect((await server.rawFetch("/verify/subject")).status).toBe(400);
		expect(server.logLines.filter((l) => l.event === "fault")).toEqual([]);
		expect(server.subjects.isVerified(server.subject)).toBe(false);
		expect((await confirmLastLink(server)).status).toBe(200);
		expect(server.subjects.isVerified(server.subject)).toBe(true);
	});

	it("every page carries the same headers, also the one after the button and a refusal", async () => {
		// WHY: these pages show an address, or stand under one that holds the challenge.
		server = await buildTestServer({ subjectVerified: false });
		await post(server, "/admin/api/subject/verify/start");
		const link = lastLink(server);
		const shown = await open(server, link);
		const names = [
			"content-security-policy",
			"x-content-type-options",
			"referrer-policy",
			"cache-control",
		];
		const headers = (page: Response) => names.map((name) => page.headers.get(name));
		const expected = headers(shown);
		expect(expected).not.toContain(null);
		const form = await readForm(link, shown);
		const done = await submit(server, form);
		const refusedPost = await submit(server, form);
		const refusedGet = await open(server, link);
		expect([done, refusedPost, refusedGet].map((page) => page.status)).toEqual([200, 400, 400]);
		for (const page of [done, refusedPost, refusedGet]) {
			expect(page.headers.get("content-type") ?? "").toMatch(/^text\/html/);
			expect(headers(page)).toEqual(expected);
		}
		// The three reasons for a dead link are not told apart.
		expect(await refusedPost.text()).toBe(await refusedGet.text());
	});
});
