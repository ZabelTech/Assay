// The link that records an endorsement. Mail scanners and link previews open every link they see, so
// only the button on the page may act, once, within 30 days and only while no newer link was sent.
// The endorser reads everything that is stored and hashed, and who may see it, before the button.
//
// Shape of the tests, because a weaker one passes with a broken server:
//   1. the link is taken from the mail, never built by the test;
//   2. GET and HEAD must leave the state unchanged;
//   3. a refusal is followed, in the same test, by a link that completes.
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Claim, EmailAttestation } from "../../../src/domain/types.js";
import { confirmLastLink, lastLink, open, readForm, submit } from "../../helpers/confirm.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const DAY = 86_400_000;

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
	"x@stripe.test@evil.test",
	"bob@stripe.test, eve@evil.test",
	"not-an-email",
	"bob@acme.test\r\nBcc: eve@evil.test",
];

// A value with every standard key, one unknown key and a nested leaf. All of it is hashed, so the
// endorser must be shown all of it.
const VALUE = {
	endorser_name: "Bob Example",
	endorser_role: "Engineering Manager",
	summary: "Calm under pressure and exact in review.",
	relationship: "manager",
	worked_together_from: "2021-03-01",
	worked_together_until: "2024-08-15",
	"x:project": { name: "Payments move", notes: ["first leaf", "second leaf"] },
	// A key can carry a text of its own. These two hold no leaf, and both are stored and hashed.
	"x:Led the whole payments team": {},
	"x:tags": [],
};
const KEYS = [...Object.keys(VALUE), "x:project.name", "x:project.notes"];

// The sentence on the audience, written out here so that a change of the wording is a decision.
const audience = (subject: string) =>
	`${subject} may show this endorsement, with your name and mail domain, to people who hold an access token, or publicly to everyone. An AI service may read it to compare the profile with a job.`;

function leaves(value: unknown): string[] {
	if (value === null || typeof value !== "object") return [String(value)];
	return Object.values(value as Record<string, unknown>).flatMap(leaves);
}

function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

// RFC 8785 for the values used here, written apart from the server's function on purpose.
function serialise(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(serialise).join(",")}]`;
	const object = value as Record<string, unknown>;
	const keys = Object.keys(object).sort();
	return `{${keys.map((k) => `${JSON.stringify(k)}:${serialise(object[k])}`).join(",")}}`;
}
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

function post(server: TestServer, path: string, body: unknown = {}): Promise<Response> {
	return server.adminFetch(path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

// Asks for an endorsement that is accepted. A test names what it changes.
const solicit = (server: TestServer, over: Record<string, unknown> = {}): Promise<Response> =>
	post(server, "/admin/api/endorsement/solicit", {
		endorser_email: "bob@acme.test",
		value: VALUE,
		...over,
	});

const attestationOf = (claim: Claim | undefined) => claim?.attestation as EmailAttestation;
const endorsements = (server: TestServer) =>
	server.claims.list().filter((c) => c.type === "endorsement");
const rows = (server: TestServer) =>
	(server.db.prepare(`SELECT COUNT(*) AS n FROM endorsement_challenges`).get() as { n: number }).n;

async function listed(server: TestServer): Promise<Array<Record<string, unknown>>> {
	const body = (await (await server.adminFetch("/admin/api/endorsement")).json()) as {
		solicitations: Array<Record<string, unknown>>;
	};
	return body.solicitations;
}

describe("the endorsement link", () => {
	let server: TestServer;
	afterEach(() => {
		vi.restoreAllMocks();
		server.close();
	});

	it("HEAD and GET of the mailed link create no claim; the page shows all that is attested; the button creates one claim", async () => {
		server = await buildTestServer();
		expect((await solicit(server)).status).toBe(202);
		const link = lastLink(server);

		await open(server, link, "HEAD");
		expect(endorsements(server).length, "HEAD must not create a claim").toBe(0);
		const page = await open(server, link);
		expect(endorsements(server).length, "GET must not create a claim").toBe(0);

		const form = await readForm(link, page);
		for (const shown of [...leaves(VALUE), ...KEYS])
			expect(form.html, `page shows ${shown}`).toContain(escapeHtml(shown));
		expect(form.html).toContain("acme.test");
		expect(form.html).toContain(server.subject);
		expect(form.html, "page says who may see it").toContain(escapeHtml(audience(server.subject)));

		expect((await submit(server, form)).status).toBe(200);
		const stored = endorsements(server);
		expect(stored.length).toBe(1);
		const attestation = attestationOf(stored[0]);
		expect(attestation.endorser_email_domain).toBe("acme.test");
		expect(attestation.endorser_name, "one published name").toBe(VALUE.endorser_name);
		expect(
			attestation.endorser_email_local,
			"the local part stays private unless the box is ticked",
		).toBeUndefined();
		// It counts for the score of the recruiter page at once. Its text reaches a visitor or a reader
		// without a token only when the candidate changes the level or approves a wording.
		expect(stored[0]?.visibility).toBe("permissioned");
		// What was shown is what is stored and what is hashed.
		expect(stored[0]?.value).toEqual(VALUE);
		expect(attestation.verification.payload_hash).toBe(
			`sha256:${sha256(serialise(stored[0]?.value))}`,
		);
		// Single use.
		expect((await submit(server, form)).status).toBe(400);
		expect(endorsements(server).length).toBe(1);
	});

	it("a form body over 10,000 bytes is refused with 413 and creates nothing; the same link completes afterwards", async () => {
		server = await buildTestServer();
		await solicit(server);
		const link = lastLink(server);
		const page = await open(server, link);
		expect(endorsements(server).length).toBe(0);
		const form = await readForm(link, page);
		expect((await submit(server, form, { fields: { filler: "x".repeat(20_000) } })).status).toBe(
			413,
		);
		expect(endorsements(server).length).toBe(0);
		expect((await listed(server))[0]?.state).toBe("pending");
		expect((await submit(server, form)).status).toBe(200);
		expect(endorsements(server).length).toBe(1);
	});

	it("the first mail and the reminder show every leaf of the stored value, the name and the domain", async () => {
		server = await buildTestServer();
		const res = await solicit(server);
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		const firstMail = server.outbox()[0]?.body ?? "";
		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(
			202,
		);
		const mails = server.outbox();
		expect(mails.length).toBe(2);
		for (const [i, mail] of mails.entries()) {
			const missing = [...leaves(VALUE), ...KEYS, "acme.test"].filter(
				(leaf) => !mail.body.includes(leaf),
			);
			expect(missing, `mail ${i + 1} leaves out`).toEqual([]);
			// WHY: the candidate can make the claim public alone, so the endorser must know it before the button.
			expect(mail.body, `mail ${i + 1} says who may see it`).toContain(audience(server.subject));
		}
		const reminderLink = lastLink(server);
		const form = await readForm(reminderLink, await open(server, reminderLink));
		expect((await submit(server, form)).status).toBe(200);
		const hash = attestationOf(endorsements(server)[0]).verification.payload_hash;
		expect(firstMail.split("\n")).toContain(hash);
		expect(mails[1]?.body.split("\n")).toContain(hash);
	});

	it("the endorser ticks the box to publish the local part; the default leaves it out", async () => {
		server = await buildTestServer();
		await solicit(server);
		const link = lastLink(server);
		const page = await open(server, link);
		expect(endorsements(server).length).toBe(0);
		const form = await readForm(link, page);
		const box = (form.html.match(/<input\b[^>]*>/gi) ?? []).find((i) =>
			i.includes('name="disclose_local"'),
		);
		expect(box, "the page offers the choice").toBeDefined();
		expect(box).not.toMatch(/\bchecked\b/i);
		expect((await submit(server, form, { fields: { disclose_local: "1" } })).status).toBe(200);
		const attestation = attestationOf(endorsements(server)[0]);
		expect(attestation.endorser_email_local).toBe("bob");
	});

	it("solicit refuses a value that fails the endorsement schema and two different names, and leaves no row", async () => {
		server = await buildTestServer();
		const refused = [
			{
				endorser_email: "bob@acme.test",
				endorser_name: "Bob Example",
				value: { summary: "No name inside the value." },
			},
			{ endorser_email: "bob@acme.test", value: { endorser_name: "Bob Example" } },
			{ endorser_email: "bob@acme.test", endorser_name: "Dr. Roberta Boss, CEO", value: VALUE },
			{ endorser_email: "bob@acme.test", value: { ...VALUE, summary: "x".repeat(70_000) } },
		];
		const accepted: number[] = [];
		for (const [i, body] of refused.entries()) {
			const res = await solicit(server, body);
			if (res.status !== 400) accepted.push(i);
		}
		expect(accepted).toEqual([]);
		expect(rows(server)).toBe(0);
		expect(server.outbox().length).toBe(0);
		// The same name in both places is one name.
		const ok = await solicit(server, { endorser_name: VALUE.endorser_name });
		expect(ok.status).toBe(202);
		expect(rows(server)).toBe(1);
	});

	it("solicit refuses every string that is not one plain address and leaves no row", async () => {
		server = await buildTestServer();
		const accepted: string[] = [];
		for (const endorser_email of [...BAD_ADDRESSES, 42, {}, null]) {
			const res = await solicit(server, { endorser_email });
			if (res.status !== 400) accepted.push(`${JSON.stringify(endorser_email)} -> ${res.status}`);
		}
		expect(accepted).toEqual([]);
		expect(rows(server)).toBe(0);
		expect(server.outbox().length).toBe(0);
		expect((await solicit(server, { endorser_email: "Bob@Acme.test" })).status).toBe(202);
		expect(rows(server)).toBe(1);
	});

	it("the page escapes markup in the summary and in the name", async () => {
		server = await buildTestServer();
		const value = {
			endorser_name: "<script>alert(1)</script>",
			summary: '<img src=x onerror="alert(2)">',
		};
		expect((await solicit(server, { value })).status).toBe(202);
		const link = lastLink(server);
		const page = await open(server, link);
		expect(endorsements(server).length).toBe(0);
		const { html } = await readForm(link, page);
		expect(html).not.toContain("<script>alert(1)</script>");
		expect(html).not.toContain("<img src=x");
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
	});

	it("a link older than 30 days is refused; re-solicit sends a new link; the first is refused and the second completes", async () => {
		server = await buildTestServer();
		const res = await solicit(server);
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		const first = lastLink(server);
		const firstPage = await open(server, first);
		expect(endorsements(server).length).toBe(0);
		const firstForm = await readForm(first, firstPage);

		server.db
			.prepare(`UPDATE endorsement_challenges SET created_at = ?`)
			.run(new Date(Date.now() - 31 * DAY).toISOString());
		expect((await submit(server, firstForm)).status).toBe(400);
		expect(endorsements(server).length).toBe(0);
		expect((await open(server, first)).status, "the aged link shows no form").toBe(400);
		const pending = (await listed(server))[0] ?? {};
		expect(pending.state).toBe("pending");
		expect(
			String(pending.link_expires_at) < new Date().toISOString(),
			"the list shows that the link has aged out",
		).toBe(true);

		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(
			202,
		);
		const second = lastLink(server);
		expect(second).not.toBe(first);
		expect(rows(server), "still one solicitation").toBe(1);
		expect((await submit(server, firstForm)).status).toBe(400);
		expect(endorsements(server).length).toBe(0);
		expect((await submit(server, await readForm(second, await open(server, second)))).status).toBe(
			200,
		);
		expect(endorsements(server).length).toBe(1);
		expect((await listed(server))[0]?.state).toBe("completed");
	});

	it("a link of 29 days still completes, and the list names the end of the link: 30 days after the mail", async () => {
		// WHY: a link that dies after 30 hours also passes every test of refusal.
		server = await buildTestServer();
		await solicit(server);
		const link = lastLink(server);
		const sent = Date.now() - 29 * DAY;
		server.db
			.prepare(`UPDATE endorsement_challenges SET created_at = ?`)
			.run(new Date(sent).toISOString());
		expect((await listed(server))[0]?.link_expires_at).toBe(
			new Date(sent + 30 * DAY).toISOString(),
		);
		expect((await submit(server, await readForm(link, await open(server, link)))).status).toBe(200);
		expect(endorsements(server).length).toBe(1);
	});

	it("a row goes 30 days after its request was completed or its link expired; the claim stays", async () => {
		// WHY: the row holds the name and the address of a third person.
		server = await buildTestServer();
		await solicit(server);
		const link = lastLink(server);
		expect((await submit(server, await readForm(link, await open(server, link)))).status).toBe(200);
		const done = server.db.prepare(`SELECT completed_at FROM endorsement_challenges`).get() as {
			completed_at: string;
		};
		expect(
			Date.now() - Date.parse(done.completed_at),
			"the completion writes its time",
		).toBeLessThan(60_000);
		const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
		const row = server.db.prepare(
			`INSERT INTO endorsement_challenges (challenge, endorser_email, value_json, created_at, consumed, solicitation_id, solicited_at, completed_at)
			 VALUES (?, 'x@acme.test', '{}', ?, ?, ?, ?, ?)`,
		);
		const seed = (id: string, created: number, completed?: number) =>
			row.run(
				`c-${id}`,
				at(created),
				completed === undefined ? 0 : 1,
				id,
				at(created),
				completed === undefined ? null : at(completed),
			);
		seed("completed-29-days-ago", 40, 29);
		seed("completed-31-days-ago", 40, 31);
		seed("link-expired-29-days-ago", 59);
		seed("link-expired-31-days-ago", 61);
		server.db
			.prepare(
				`UPDATE endorsement_challenges SET completed_at = ? WHERE endorser_email = 'bob@acme.test'`,
			)
			.run(at(31));

		await solicit(server, { endorser_email: "carol@acme.test" });
		const ids = (await listed(server)).map((s) => s.solicitation_id);
		expect(ids).toHaveLength(3);
		expect(ids).toEqual(
			expect.arrayContaining(["completed-29-days-ago", "link-expired-29-days-ago"]),
		);
		expect(endorsements(server).length, "the endorsement of the deleted row stays").toBe(1);
	});

	it("re-solicit deletes the old rows of other requests", async () => {
		// WHY: a candidate who only reminds makes no new request, and the old rows still have to go.
		server = await buildTestServer();
		for (const solicitation_id of ["open-61-days", "asked-again"]) {
			server.subjects.createEndorsementChallenge({
				endorser_email: "x@acme.test",
				value: VALUE,
				solicitation_id,
			});
		}
		server.db
			.prepare(
				`UPDATE endorsement_challenges SET created_at = ? WHERE solicitation_id = 'open-61-days'`,
			)
			.run(new Date(Date.now() - 61 * DAY).toISOString());
		expect((await post(server, "/admin/api/endorsement/asked-again/resolicit")).status).toBe(202);
		expect((await listed(server)).map((s) => s.solicitation_id)).toEqual(["asked-again"]);
	});

	it("the start of the server deletes the old rows, also when no new request is ever made", async () => {
		const dir = mkdtempSync(join(tmpdir(), "endorsement-link-"));
		try {
			const env = { DB_PATH: join(dir, "t.db") };
			const first = await buildTestServer({ env });
			for (const days of [59, 61]) {
				first.subjects.createEndorsementChallenge({
					endorser_email: "x@acme.test",
					value: VALUE,
					solicitation_id: `open-${days}-days`,
				});
				first.db
					.prepare(`UPDATE endorsement_challenges SET created_at = ? WHERE solicitation_id = ?`)
					.run(new Date(Date.now() - days * DAY).toISOString(), `open-${days}-days`);
			}
			first.close();
			server = await buildTestServer({ env });
			expect((await listed(server)).map((s) => s.solicitation_id)).toEqual(["open-59-days"]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("re-solicit refuses a request that can no longer be completed, before the link is replaced", async () => {
		// WHY: the endorser would read a page whose button always fails.
		server = await buildTestServer();
		const ids = [
			{ endorser_email: "bob@acme.test", value: { summary: "great" } },
			{ endorser_email: "x@stripe.test@evil.test", value: VALUE },
		].map((request) => server.subjects.createEndorsementChallenge(request).solicitation_id);
		const all = () =>
			server.db.prepare(`SELECT * FROM endorsement_challenges ORDER BY rowid`).all();
		const before = all();
		for (const id of ids) {
			const res = await post(server, `/admin/api/endorsement/${id}/resolicit`);
			expect(res.status, id).toBe(400);
			expect(await res.text()).toContain("this request can no longer be completed; solicit again");
		}
		expect(all()).toEqual(before);
		expect(server.outbox().length).toBe(0);
		const good = server.subjects.createEndorsementChallenge({
			endorser_email: "carol@acme.test",
			value: VALUE,
		});
		expect(
			(await post(server, `/admin/api/endorsement/${good.solicitation_id}/resolicit`)).status,
		).toBe(202);
		expect(server.outbox().length).toBe(1);
	});

	it("a completion whose claim cannot be written leaves the solicitation pending and stores nothing", async () => {
		server = await buildTestServer();
		// A row from before the checks at solicit: its value is larger than a claim may be.
		const { challenge, solicitation_id } = server.subjects.createEndorsementChallenge({
			endorser_email: "bob@acme.test",
			value: { endorser_name: "Bob Example", summary: "x".repeat(70_000) },
		});
		// No mail exists for this row, so the path comes from a real mail of a second solicitation.
		await solicit(server, { endorser_email: "carol@acme.test" });
		const good = lastLink(server);
		const goodPage = await open(server, good);
		expect(endorsements(server).length).toBe(0);
		const goodForm = await readForm(good, goodPage);
		const badForm = { ...goodForm, fields: new URLSearchParams({ challenge }) };

		for (let attempt = 1; attempt <= 2; attempt++) {
			const res = await submit(server, badForm);
			expect(res.status, `attempt ${attempt}`).toBeGreaterThanOrEqual(400);
			expect(res.status, `attempt ${attempt}`).toBeLessThan(500);
			expect(endorsements(server).length).toBe(0);
			const row = (await listed(server)).find((s) => s.solicitation_id === solicitation_id);
			expect(row?.state, `attempt ${attempt}`).toBe("pending");
		}
		// The working link still completes.
		expect((await submit(server, goodForm)).status).toBe(200);
		expect(endorsements(server).length).toBe(1);
	});

	it("a stored address with two @ signs cannot complete; no claim publishes a wrong domain", async () => {
		server = await buildTestServer();
		const { challenge } = server.subjects.createEndorsementChallenge({
			endorser_email: "x@stripe.test@evil.test",
			value: VALUE,
		});
		await solicit(server, { endorser_email: "carol@acme.test" });
		const good = lastLink(server);
		const goodPage = await open(server, good);
		expect(endorsements(server).length).toBe(0);
		const goodForm = await readForm(good, goodPage);

		const res = await submit(server, { ...goodForm, fields: new URLSearchParams({ challenge }) });
		expect(res.status).toBeGreaterThanOrEqual(400);
		expect(endorsements(server).length).toBe(0);
		expect((await submit(server, goodForm)).status).toBe(200);
		const domains = endorsements(server).map((c) => attestationOf(c).endorser_email_domain);
		expect(domains).toEqual(["acme.test"]);
	});

	it("a failed send of the first mail answers an error and leaves no solicitation", async () => {
		server = await buildTestServer();
		vi.spyOn(server.mailer, "send").mockRejectedValueOnce(new Error("mail server refused"));
		const failed = await solicit(server);
		// A fault of the server, never a 202: the one fault path answers it in the admin error shape.
		expect(failed.status).toBeGreaterThanOrEqual(500);
		expect(failed.headers.get("content-type") ?? "").toMatch(/json/);
		expect(rows(server)).toBe(0);
		expect((await solicit(server)).status).toBe(202);
		expect(rows(server)).toBe(1);
		expect(server.outbox().length).toBe(1);
	});

	it("the list of solicitations never returns a challenge", async () => {
		server = await buildTestServer();
		await solicit(server);
		const challenge = (
			server.db.prepare(`SELECT challenge FROM endorsement_challenges`).get() as {
				challenge: string;
			}
		).challenge;
		expect(challenge.length).toBeGreaterThan(10);
		const text = await (await server.adminFetch("/admin/api/endorsement")).text();
		expect(text).not.toContain(challenge);
		expect(text).not.toContain("challenge");
	});

	it("re-solicit keeps the day of the first request and moves the end of the link", async () => {
		server = await buildTestServer();
		const res = await solicit(server);
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		// The request is ten days old and comes from a version that did not fill `solicited_at`:
		// for such a row the list shows `created_at`, which re-solicit moves.
		const tenDaysAgo = new Date(Date.now() - 10 * DAY).toISOString();
		server.db
			.prepare(`UPDATE endorsement_challenges SET created_at = ?, solicited_at = NULL`)
			.run(tenDaysAgo);
		const first = (await listed(server))[0] ?? {};
		expect(first.solicited_at).toBe(tenDaysAgo);
		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(
			202,
		);
		const second = (await listed(server))[0] ?? {};
		expect(second.solicited_at, "the first request keeps its day").toBe(tenDaysAgo);
		expect(
			String(second.link_expires_at) > String(first.link_expires_at),
			"the new link lives 30 days from now",
		).toBe(true);
		expect(second.state).toBe("pending");
	});

	it("a failed reminder leaves the request pending, and the next re-solicit sends a working link", async () => {
		server = await buildTestServer();
		const res = await solicit(server);
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		vi.spyOn(server.mailer, "send").mockRejectedValueOnce(new Error("mail server refused"));
		const failed = await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`);
		expect(failed.status).toBeGreaterThanOrEqual(500);
		expect((await listed(server))[0]?.state).toBe("pending");
		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(
			202,
		);
		const link = lastLink(server);
		const page = await server.rawFetch(link.slice(server.operatorUrl.length));
		expect(page.status).toBe(200);
		expect(await page.text()).toContain(VALUE.summary);
	});

	it("a confirmation writes one audit row that names the claim and never the challenge", async () => {
		// WHY: the public route lies outside the admin API, so the audit writer of the admin API
		// does not see it. The confirmation writes its own row, in the same transaction.
		server = await buildTestServer();
		await solicit(server);
		const link = lastLink(server);
		const challenge = new URL(link).searchParams.get("challenge") ?? "";
		expect(challenge.length).toBeGreaterThan(10);
		const done = await server.rawFetch("/verify/endorsement", {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded", origin: "null" },
			body: new URLSearchParams({ challenge }).toString(),
		});
		expect(done.status).toBe(200);
		const claim = server.claims.list().find((c) => c.type === "endorsement");
		const audit = server.adminAudit.list().filter((r) => r.action === "endorsement.complete");
		expect(audit.map((r) => r.target)).toEqual([claim?.claim_id]);
		expect(JSON.stringify(server.adminAudit.list())).not.toContain(challenge);
	});

	it("mail and page name each leaf by its path, and the mail says who asks", async () => {
		server = await buildTestServer();
		await solicit(server);
		const lines = [
			["endorser_role", "Engineering Manager"],
			["x:project.name", "Payments move"],
			["x:project.notes.1", "second leaf"],
			["x:Led the whole payments team", "{}"],
			["x:tags", "[]"],
		];
		const body = server.outbox()[0]?.body ?? "";
		expect(body.split("\n")).toEqual(
			expect.arrayContaining(lines.map(([path, text]) => `${path}: ${text}`)),
		);
		expect(body).toContain(`${server.subject} asks you for an endorsement.`);
		const html = await (await open(server, lastLink(server))).text();
		for (const [path, text] of lines) expect(html).toContain(`<dt>${path}</dt><dd>${text}</dd>`);
	});

	it("solicit answers malformed_input for an address of another type, in a list, with a line break or too long", async () => {
		server = await buildTestServer();
		// WHY: as text, the list with one address reads like a plain address.
		for (const endorser_email of [
			42,
			{ address: "bob@acme.test" },
			["bob@acme.test"],
			["bob@acme.test", "eve@evil.test"],
			"bob@acme.test,eve@evil.test",
			"bob@acme.test\nBcc: eve@evil.test",
			`${"b".repeat(65)}@acme.test`,
			`bob@${"a.".repeat(130)}test`,
			undefined,
		]) {
			const res = await solicit(server, { endorser_email });
			const answer = (await res.json()) as { error?: { data?: { symbol?: string } } };
			expect([res.status, answer.error?.data?.symbol], JSON.stringify(endorser_email)).toEqual([
				400,
				"malformed_input",
			]);
		}
		for (const value of [undefined, null, "text", [VALUE]]) {
			expect((await solicit(server, { value })).status, JSON.stringify(value)).toBe(400);
		}
		expect(rows(server)).toBe(0);
		expect(server.outbox()).toEqual([]);
		// Refusals, not faults of the server.
		expect(server.logLines.filter((l) => l.event === "fault")).toEqual([]);

		expect((await solicit(server, { endorser_email: "Bob@Acme.test" })).status).toBe(202);
		expect(server.outbox()[0]?.to).toBe("bob@acme.test");
		expect((await confirmLastLink(server)).status).toBe(200);
	});

	it("a value that the write would change is shown, stored and hashed in its stored form", async () => {
		// WHY: JSON.parse reads 1e400 as infinity, which is stored as null, and the claim schema drops a
		// key named __proto__. The endorser must not confirm a text that no reader will find.
		server = await buildTestServer();
		const sent = await server.adminFetch("/admin/api/endorsement/solicit", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: '{"endorser_email":"bob@acme.test","value":{"endorser_name":"Bob","summary":"Exact.","x:score":1e400,"__proto__":{"note":"lost text"}}}',
		});
		expect(sent.status).toBe(202);
		const body = server.outbox()[0]?.body ?? "";
		const solicitationId = ((await sent.json()) as { solicitation_id: string }).solicitation_id;
		expect((await post(server, `/admin/api/endorsement/${solicitationId}/resolicit`)).status).toBe(
			202,
		);
		const reminderBody = server.outbox()[1]?.body ?? "";
		const link = lastLink(server);
		const form = await readForm(link, await open(server, link));
		expect(body).toContain("x:score: null");
		expect(form.html).toContain("<dt>x:score</dt><dd>null</dd>");
		for (const shown of [body, form.html]) expect(shown).not.toMatch(/Infinity|lost text/);

		expect((await submit(server, form)).status).toBe(200);
		const [claim] = endorsements(server);
		const hash = attestationOf(claim).verification.payload_hash;
		expect(body.split("\n")).toContain(hash); // TEMP
		expect(reminderBody.split("\n")).toContain(hash);
		const text = '{"endorser_name":"Bob","summary":"Exact.","x:score":null}';
		expect(serialise(claim?.value)).toBe(text);
		expect(attestationOf(claim).verification.payload_hash).toBe(`sha256:${sha256(text)}`);
	});

	it("the hash fits the stored value also for a request that an earlier version stored as it came", async () => {
		server = await buildTestServer();
		const { challenge } = server.subjects.createEndorsementChallenge({
			endorser_email: "bob@acme.test",
			value: JSON.parse(
				'{"endorser_name":"Bob","summary":"Exact.","__proto__":{"note":"lost text"}}',
			),
		});
		const link = `${server.operatorUrl}/verify/endorsement?challenge=${challenge}`;
		const form = await readForm(link, await open(server, link));
		expect(form.html).not.toContain("lost text");
		expect((await submit(server, form)).status).toBe(200);
		const [claim] = endorsements(server);
		expect(attestationOf(claim).verification.payload_hash).toBe(
			`sha256:${sha256('{"endorser_name":"Bob","summary":"Exact."}')}`,
		);
	});

	it("solicit refuses a value that is nested deeper than the claims table can read", async () => {
		// WHY: the write fails on it, so the endorser would get a link whose button never works.
		server = await buildTestServer();
		for (const depth of [1_000, 50_000]) {
			const res = await server.adminFetch("/admin/api/endorsement/solicit", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: `{"endorser_email":"bob@acme.test","value":{"endorser_name":"Bob","summary":"s","x:deep":${"[".repeat(depth)}${"]".repeat(depth)}}}`,
			});
			expect(res.status, `${depth} levels`).toBe(400);
			expect(await res.text()).toContain("nested too deeply");
		}
		expect(rows(server)).toBe(0);
		expect(server.outbox()).toEqual([]);
	});

	it("every age follows the clock of the server, to the millisecond", async () => {
		// Near today, because the admin token of the test lives 90 days.
		const mailed = Date.now() - DAY;
		let clock = mailed;
		server = await buildTestServer({ now: () => clock });
		const res = await solicit(server);
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		const first = lastLink(server);
		const firstForm = await readForm(first, await open(server, first));
		expect((await listed(server))[0]).toMatchObject({
			solicited_at: new Date(mailed).toISOString(),
			link_expires_at: new Date(mailed + 30 * DAY).toISOString(),
		});

		clock = mailed + 30 * DAY;
		expect((await open(server, first)).status).toBe(400);
		expect((await submit(server, firstForm)).status).toBe(400);
		clock = mailed + 30 * DAY - 1;
		expect((await open(server, first)).status).toBe(200);

		clock = mailed + 40 * DAY;
		await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`);
		clock = mailed + 70 * DAY - 1;
		expect((await confirmLastLink(server)).status).toBe(200);
		expect(server.db.prepare(`SELECT completed_at FROM endorsement_challenges`).get()).toEqual({
			completed_at: new Date(clock).toISOString(),
		});
		expect(endorsements(server)[0]).toMatchObject({
			created_at: new Date(clock).toISOString(),
			attestation: { verification: { verified_at: new Date(clock).toISOString() } },
		});
		expect((await listed(server))[0], "a completed request has no link").not.toHaveProperty(
			"link_expires_at",
		);
	});

	it("a dead link, a post without a challenge and a refused write answer a page that cannot be framed, cached or scripted", async () => {
		server = await buildTestServer();
		const { challenge } = server.subjects.createEndorsementChallenge({
			endorser_email: "bob@acme.test",
			value: { summary: "No name inside the value." },
		});
		const form = (fields: Record<string, string>): RequestInit => ({
			method: "POST",
			body: new URLSearchParams(fields),
		});
		const dead = "This link no longer works";
		const refused = "This endorsement could not be recorded";
		for (const [path, init, title] of [
			["/verify/endorsement", {}, dead],
			["/verify/endorsement?challenge=unknown", {}, dead],
			["/verify/endorsement", form({}), dead],
			["/verify/endorsement", { method: "POST", body: '{"challenge":1}' }, dead],
			["/verify/endorsement", form({ challenge: "unknown" }), dead],
			// WHY: a page with a button that always fails would waste the endorser's time.
			[`/verify/endorsement?challenge=${challenge}`, {}, refused],
			["/verify/endorsement", form({ challenge }), refused],
		] as [string, RequestInit, string][]) {
			const res = await server.rawFetch(path, init);
			const name = `${init.method ?? "GET"} ${path}`;
			expect(res.status, name).toBe(400);
			expect(await res.text(), name).toContain(title);
			expect(res.headers.get("content-type"), name).toMatch(/^text\/html/);
			expect(res.headers.get("content-security-policy"), name).toContain("default-src 'none'");
			expect(res.headers.get("content-security-policy"), name).toContain("frame-ancestors 'none'");
			expect(res.headers.get("cache-control"), name).toBe("no-store");
			expect(res.headers.get("referrer-policy"), name).toBe("no-referrer");
			expect(res.headers.get("x-content-type-options"), name).toBe("nosniff");
		}
		expect(server.logLines.filter((l) => l.event === "fault")).toEqual([]);
		await solicit(server);
		expect((await confirmLastLink(server)).status).toBe(200);
	});

	it("records nothing when its audit row cannot be written, and the same link completes afterwards", async () => {
		server = await buildTestServer();
		await solicit(server);
		const link = lastLink(server);
		const form = await readForm(link, await open(server, link));
		// A real failure of the write, not a spy: the suite runs on real storage.
		server.db.exec(
			"CREATE TRIGGER audit_fails BEFORE INSERT ON admin_audit BEGIN SELECT RAISE(ABORT, 'disk full'); END",
		);
		expect((await submit(server, form)).status).toBe(500);
		expect(endorsements(server)).toEqual([]);
		expect((await listed(server))[0]?.state).toBe("pending");
		server.db.exec("DROP TRIGGER audit_fails");
		expect((await submit(server, form)).status).toBe(200);
		expect(endorsements(server)).toHaveLength(1);
	});

	it("a fault of the storage is never answered as a refusal", async () => {
		// WHY: the endorser and the candidate would be told to start again, and nobody would look for the fault.
		server = await buildTestServer();
		const res = await solicit(server);
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		const link = lastLink(server);
		const check = vi.spyOn(server.claims, "check").mockImplementation(() => {
			throw new Error("disk I/O error");
		});
		expect((await open(server, link)).status).toBe(500);
		expect((await solicit(server)).status).toBe(500);
		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(
			500,
		);
		check.mockRestore();
		expect(rows(server)).toBe(1);
		expect(server.outbox()).toHaveLength(1);
		expect((await confirmLastLink(server)).status).toBe(200);
	});

	it("re-solicit mails nothing when the request was completed in between", async () => {
		// WHY: another process can complete it after this one has read it. The new link would lead nowhere.
		server = await buildTestServer();
		const { challenge, solicitation_id } = server.subjects.createEndorsementChallenge({
			endorser_email: "bob@acme.test",
			value: VALUE,
		});
		const read = server.subjects.findEndorsementSolicitation(solicitation_id);
		server.subjects.consumeEndorsementChallenge(challenge);
		vi.spyOn(server.subjects, "findEndorsementSolicitation").mockReturnValueOnce(read);
		const res = await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`);
		expect(res.status).toBe(400);
		expect(server.outbox()).toEqual([]);
		expect(server.db.prepare(`SELECT challenge FROM endorsement_challenges`).get()).toEqual({
			challenge,
		});
	});
});
