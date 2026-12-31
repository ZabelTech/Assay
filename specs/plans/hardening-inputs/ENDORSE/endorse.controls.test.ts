// Controls for the endorsement link, written during planning against the tree of 2026-12-30.
// They describe the target behaviour. Take over the tests, not these comments.
//
// Shape that every link test follows, because a weaker shape passes with a broken server:
//   1. the link is taken verbatim from the mailed body, never built by the test;
//   2. GET and HEAD must leave the state unchanged;
//   3. a refusal is followed, in the same test, by a link that completes.
//
// lastLink, open, readForm and submit stand in server/test/helpers/confirm.ts: import them. They are
// repeated here so that the file runs on the old tree. The block "mail off" goes into
// server/test/integration/admin/mail-off.test.ts, the test of the hash into
// server/test/unit/payload-hash.test.ts, the rest into
// server/test/integration/verification/endorsement-link.test.ts.
//
// Lines marked ADAPT depend on what your tree offers. Not here: the test of the migration step.
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountAdminSubjectRoutes } from "../../src/admin/subject.js";
import { canonicalizeForHash } from "../../src/verification/endorser.js";
import { buildTestServer, type TestServer } from "../helpers/server.js";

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

function attr(tag: string, name: string): string | undefined {
	return new RegExp(`\\b${name}="([^"]*)"`, "i").exec(tag)?.[1];
}

function lastLink(server: TestServer): string {
	const mail = server.outbox().at(-1);
	if (!mail) throw new Error("no mail in the outbox");
	const links = mail.body.match(/https?:\/\/\S+/g) ?? [];
	expect(links.length, "the mail holds exactly one link").toBe(1);
	expect(links[0]?.startsWith(`${server.operatorUrl}/`), "the link starts with the operator URL").toBe(true);
	return links[0] as string;
}

function open(server: TestServer, link: string, method: "GET" | "HEAD" = "GET"): Promise<Response> {
	return server.rawFetch(link.slice(server.operatorUrl.length), { method });
}

interface Form {
	link: string;
	html: string;
	action: string;
	fields: URLSearchParams;
}

async function readForm(link: string, page: Response): Promise<Form> {
	expect(page.status).toBe(200);
	expect(page.headers.get("content-type") ?? "").toMatch(/^text\/html/);
	const html = await page.text();
	const form = /<form\b[^>]*>/i.exec(html)?.[0];
	if (!form) throw new Error("the page holds no form");
	expect((attr(form, "method") ?? "").toLowerCase()).toBe("post");
	const fields = new URLSearchParams();
	for (const input of html.match(/<input\b[^>]*>/gi) ?? []) {
		if ((attr(input, "type") ?? "").toLowerCase() === "hidden") {
			fields.set(attr(input, "name") ?? "", attr(input, "value") ?? "");
		}
	}
	const action = new URL(attr(form, "action") ?? "", link);
	return { link, html, action: action.pathname + action.search, fields };
}

// As in the helper of SUBJECT: `Origin: null` and no Sec-Fetch-Site header, as the weakest browser
// sends them from a page with `referrer-policy: no-referrer`.
function submit(server: TestServer, form: Form, extra: Record<string, string> = {}): Promise<Response> {
	const fields = new URLSearchParams(form.fields);
	for (const [k, v] of Object.entries(extra)) fields.set(k, v);
	return server.rawFetch(form.action, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded", origin: "null" },
		body: fields.toString(),
	});
}

function post(server: TestServer, path: string, body: unknown = {}): Promise<Response> {
	return server.adminFetch(path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

const endorsements = (server: TestServer) => server.claims.list().filter((c) => c.type === "endorsement");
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
		expect((await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE })).status).toBe(202);
		const link = lastLink(server);

		await open(server, link, "HEAD");
		expect(endorsements(server).length, "HEAD must not create a claim").toBe(0);
		const page = await open(server, link);
		expect(endorsements(server).length, "GET must not create a claim").toBe(0);

		const form = await readForm(link, page);
		for (const shown of [...leaves(VALUE), ...KEYS]) expect(form.html, `page shows ${shown}`).toContain(escapeHtml(shown));
		expect(form.html).toContain("acme.test");
		expect(form.html).toContain(server.subject);
		expect(form.html, "page says who may see it").toContain(escapeHtml(audience(server.subject)));

		expect((await submit(server, form)).status).toBe(200);
		const stored = endorsements(server);
		expect(stored.length).toBe(1);
		const attestation = stored[0]?.attestation as unknown as Record<string, unknown>;
		expect(attestation.endorser_email_domain).toBe("acme.test");
		expect(attestation.endorser_name, "one published name").toBe(VALUE.endorser_name);
		expect(attestation.endorser_email_local, "the local part stays private unless the box is ticked").toBeUndefined();
		// It counts for the score of the recruiter page at once. Its text reaches a visitor or a reader
		// without a token only when the candidate changes the level or approves a wording.
		expect(stored[0]?.visibility).toBe("permissioned");
		// What was shown is what is stored and what is hashed.
		expect(stored[0]?.value).toEqual(VALUE);
		const verification = attestation.verification as { payload_hash: string };
		expect(verification.payload_hash).toBe(`sha256:${sha256(serialise(stored[0]?.value))}`);
		// Single use.
		expect((await submit(server, form)).status).toBe(400);
		expect(endorsements(server).length).toBe(1);
	});

	it("a form body over 10,000 bytes is refused with 413 and creates nothing; the same link completes afterwards", async () => {
		server = await buildTestServer();
		await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		const link = lastLink(server);
		const page = await open(server, link);
		expect(endorsements(server).length).toBe(0);
		const form = await readForm(link, page);
		expect((await submit(server, form, { filler: "x".repeat(20_000) })).status).toBe(413);
		expect(endorsements(server).length).toBe(0);
		expect((await listed(server))[0]?.state).toBe("pending");
		expect((await submit(server, form)).status).toBe(200);
		expect(endorsements(server).length).toBe(1);
	});

	it("the first mail and the reminder show every leaf of the stored value, the name and the domain", async () => {
		server = await buildTestServer();
		const res = await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(202);
		const mails = server.outbox();
		expect(mails.length).toBe(2);
		for (const [i, mail] of mails.entries()) {
			const missing = [...leaves(VALUE), ...KEYS, "acme.test"].filter((leaf) => !mail.body.includes(leaf));
			expect(missing, `mail ${i + 1} leaves out`).toEqual([]);
			// WHY: the candidate can make the claim public alone, so the endorser must know it before the button.
			expect(mail.body, `mail ${i + 1} says who may see it`).toContain(audience(server.subject));
		}
	});

	it("the endorser ticks the box to publish the local part; the default leaves it out", async () => {
		server = await buildTestServer();
		await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		const link = lastLink(server);
		const page = await open(server, link);
		expect(endorsements(server).length).toBe(0);
		const form = await readForm(link, page);
		const box = (form.html.match(/<input\b[^>]*>/gi) ?? []).find((i) => attr(i, "name") === "disclose_local");
		expect(box, "the page offers the choice").toBeDefined();
		expect(box).not.toMatch(/\bchecked\b/i);
		expect((await submit(server, form, { disclose_local: "1" })).status).toBe(200);
		const attestation = endorsements(server)[0]?.attestation as unknown as Record<string, unknown>;
		expect(attestation.endorser_email_local).toBe("bob");
	});

	it("solicit refuses a value that fails the endorsement schema and two different names, and leaves no row", async () => {
		server = await buildTestServer();
		const refused = [
			{ endorser_email: "bob@acme.test", endorser_name: "Bob Example", value: { summary: "No name inside the value." } },
			{ endorser_email: "bob@acme.test", value: { endorser_name: "Bob Example" } },
			{ endorser_email: "bob@acme.test", endorser_name: "Dr. Roberta Boss, CEO", value: VALUE },
			{ endorser_email: "bob@acme.test", value: { ...VALUE, summary: "x".repeat(70_000) } },
		];
		const accepted: number[] = [];
		for (const [i, body] of refused.entries()) {
			const res = await post(server, "/admin/api/endorsement/solicit", body);
			if (res.status !== 400) accepted.push(i);
		}
		expect(accepted).toEqual([]);
		expect(rows(server)).toBe(0);
		expect(server.outbox().length).toBe(0);
		// The same name in both places is one name.
		const ok = await post(server, "/admin/api/endorsement/solicit", {
			endorser_email: "bob@acme.test",
			endorser_name: VALUE.endorser_name,
			value: VALUE,
		});
		expect(ok.status).toBe(202);
		expect(rows(server)).toBe(1);
	});

	it("solicit refuses every string that is not one plain address and leaves no row", async () => {
		server = await buildTestServer();
		const accepted: string[] = [];
		for (const endorser_email of [...BAD_ADDRESSES, 42, {}, null]) {
			const res = await post(server, "/admin/api/endorsement/solicit", { endorser_email, value: VALUE });
			if (res.status !== 400) accepted.push(`${JSON.stringify(endorser_email)} -> ${res.status}`);
		}
		expect(accepted).toEqual([]);
		expect(rows(server)).toBe(0);
		expect(server.outbox().length).toBe(0);
		expect((await post(server, "/admin/api/endorsement/solicit", { endorser_email: "Bob@Acme.test", value: VALUE })).status).toBe(202);
		expect(rows(server)).toBe(1);
	});

	it("the page escapes markup in the summary and in the name", async () => {
		server = await buildTestServer();
		const value = { endorser_name: "<script>alert(1)</script>", summary: '<img src=x onerror="alert(2)">' };
		expect((await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value })).status).toBe(202);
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
		const res = await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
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
		expect(String(pending.link_expires_at) < new Date().toISOString(), "the list shows that the link has aged out").toBe(true);

		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(202);
		const second = lastLink(server);
		expect(second).not.toBe(first);
		expect(rows(server), "still one solicitation").toBe(1);
		expect((await submit(server, firstForm)).status).toBe(400);
		expect(endorsements(server).length).toBe(0);
		expect((await submit(server, await readForm(second, await open(server, second)))).status).toBe(200);
		expect(endorsements(server).length).toBe(1);
		expect((await listed(server))[0]?.state).toBe("completed");
	});

	it("a link of 29 days still completes, and the list names the end of the link: 30 days after the mail", async () => {
		// WHY: a link that dies after 30 hours also passes every test of refusal.
		server = await buildTestServer();
		await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		const link = lastLink(server);
		const sent = Date.now() - 29 * DAY;
		server.db.prepare(`UPDATE endorsement_challenges SET created_at = ?`).run(new Date(sent).toISOString());
		expect((await listed(server))[0]?.link_expires_at).toBe(new Date(sent + 30 * DAY).toISOString());
		expect((await submit(server, await readForm(link, await open(server, link)))).status).toBe(200);
		expect(endorsements(server).length).toBe(1);
	});

	it("a row goes 30 days after its request was completed or its link expired; the claim stays", async () => {
		// WHY: the row holds the name and the address of a third person.
		server = await buildTestServer();
		await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		const link = lastLink(server);
		expect((await submit(server, await readForm(link, await open(server, link)))).status).toBe(200);
		const done = server.db.prepare(`SELECT completed_at FROM endorsement_challenges`).get() as { completed_at: string };
		expect(Date.now() - Date.parse(done.completed_at), "the completion writes its time").toBeLessThan(60_000);
		const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
		const row = server.db.prepare(
			`INSERT INTO endorsement_challenges (challenge, endorser_email, value_json, created_at, consumed, solicitation_id, solicited_at, completed_at)
			 VALUES (?, 'x@acme.test', '{}', ?, ?, ?, ?, ?)`,
		);
		const seed = (id: string, created: number, completed?: number) =>
			row.run(`c-${id}`, at(created), completed === undefined ? 0 : 1, id, at(created), completed === undefined ? null : at(completed));
		seed("completed-29-days-ago", 40, 29);
		seed("completed-31-days-ago", 40, 31);
		seed("link-expired-29-days-ago", 59);
		seed("link-expired-31-days-ago", 61);
		server.db.prepare(`UPDATE endorsement_challenges SET completed_at = ? WHERE endorser_email = 'bob@acme.test'`).run(at(31));

		await post(server, "/admin/api/endorsement/solicit", { endorser_email: "carol@acme.test", value: VALUE });
		const ids = (await listed(server)).map((s) => s.solicitation_id);
		expect(ids).toHaveLength(3);
		expect(ids).toEqual(expect.arrayContaining(["completed-29-days-ago", "link-expired-29-days-ago"]));
		expect(endorsements(server).length, "the endorsement of the deleted row stays").toBe(1);
	});

	it("the start of the server deletes the old rows, also when no new request is ever made", async () => {
		server = await buildTestServer();
		const row = server.db.prepare(
			`INSERT INTO endorsement_challenges (challenge, endorser_email, value_json, created_at, consumed, solicitation_id, solicited_at)
			 VALUES (?, 'x@acme.test', '{}', ?, 0, ?, ?)`,
		);
		for (const days of [59, 61]) {
			const created = new Date(Date.now() - days * DAY).toISOString();
			row.run(`c-${days}`, created, `open-${days}-days`, created);
		}
		// ADAPT: with `composeApp`, start it a second time on the same database file.
		mountAdminSubjectRoutes(new Hono(), { ...server, defaultSubject: server.subject });
		expect((await listed(server)).map((s) => s.solicitation_id)).toEqual(["open-59-days"]);
	});

	it("re-solicit refuses a request that can no longer be completed, before the link is replaced", async () => {
		// WHY: the endorser would read a page whose button always fails.
		server = await buildTestServer();
		const ids = [
			{ endorser_email: "bob@acme.test", value: { summary: "great" } },
			{ endorser_email: "x@stripe.test@evil.test", value: VALUE },
		].map((request) => server.subjects.createEndorsementChallenge(request).solicitation_id);
		const all = () => server.db.prepare(`SELECT * FROM endorsement_challenges ORDER BY rowid`).all();
		const before = all();
		for (const id of ids) {
			const res = await post(server, `/admin/api/endorsement/${id}/resolicit`);
			expect(res.status, id).toBe(400);
			expect(await res.text()).toContain("this request can no longer be completed; solicit again");
		}
		expect(all()).toEqual(before);
		expect(server.outbox().length).toBe(0);
		const good = server.subjects.createEndorsementChallenge({ endorser_email: "carol@acme.test", value: VALUE });
		expect((await post(server, `/admin/api/endorsement/${good.solicitation_id}/resolicit`)).status).toBe(202);
		expect(server.outbox().length).toBe(1);
	});

	it("a completion whose claim cannot be written leaves the solicitation pending and stores nothing", async () => {
		server = await buildTestServer();
		// A row from before the checks at solicit: its value is larger than a claim may be.
		const { solicitation_id } = server.subjects.createEndorsementChallenge({
			endorser_email: "bob@acme.test",
			value: { endorser_name: "Bob Example", summary: "x".repeat(70_000) },
		});
		const challenge = (
			server.db.prepare(`SELECT challenge FROM endorsement_challenges WHERE solicitation_id = ?`).get(solicitation_id) as {
				challenge: string;
			}
		).challenge;
		// No mail exists for this row, so the path comes from a real mail of a second solicitation.
		await post(server, "/admin/api/endorsement/solicit", { endorser_email: "carol@acme.test", value: VALUE });
		const good = lastLink(server);
		const goodPage = await open(server, good);
		expect(endorsements(server).length).toBe(0);
		const goodForm = await readForm(good, goodPage);
		const badForm: Form = { ...goodForm, fields: new URLSearchParams({ challenge }) };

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
		server.subjects.createEndorsementChallenge({ endorser_email: "x@stripe.test@evil.test", value: VALUE });
		const challenge = (server.db.prepare(`SELECT challenge FROM endorsement_challenges`).get() as { challenge: string }).challenge;
		await post(server, "/admin/api/endorsement/solicit", { endorser_email: "carol@acme.test", value: VALUE });
		const good = lastLink(server);
		const goodPage = await open(server, good);
		expect(endorsements(server).length).toBe(0);
		const goodForm = await readForm(good, goodPage);

		const res = await submit(server, { ...goodForm, fields: new URLSearchParams({ challenge }) });
		expect(res.status).toBeGreaterThanOrEqual(400);
		expect(endorsements(server).length).toBe(0);
		expect((await submit(server, goodForm)).status).toBe(200);
		const domains = endorsements(server).map((c) => (c.attestation as unknown as { endorser_email_domain: string }).endorser_email_domain);
		expect(domains).toEqual(["acme.test"]);
	});

	it("a failed send of the first mail answers an error and leaves no solicitation", async () => {
		server = await buildTestServer();
		vi.spyOn(server.mailer, "send").mockRejectedValueOnce(new Error("mail server refused"));
		const failed = await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		// A fault of the server, never a 202: the one fault path answers it in the admin error shape.
		expect(failed.status).toBeGreaterThanOrEqual(500);
		expect(failed.headers.get("content-type") ?? "").toMatch(/json/);
		expect(rows(server)).toBe(0);
		expect((await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE })).status).toBe(202);
		expect(rows(server)).toBe(1);
		expect(server.outbox().length).toBe(1);
	});

	it("the payload hash follows RFC 8785 for keys that look like integers, and keeps ordinary hashes", () => {
		// Expected values were computed with sha256sum over the serialised text, not with the server.
		expect(canonicalizeForHash({ "10": "x", "2": "y", a: 1 })).toBe(
			"4b1b2aac51495e9eb42398c562832cc2986df6153b670094abfa6b4cb9cfe9fc",
		);
		expect(canonicalizeForHash({ b: [1, { z: null, y: true }], a: "s" })).toBe(sha256('{"a":"s","b":[1,{"y":true,"z":null}]}'));
		expect(canonicalizeForHash(VALUE)).toBe(sha256(serialise(VALUE)));
	});

	it("the list of solicitations never returns a challenge", async () => {
		server = await buildTestServer();
		await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		const challenge = (server.db.prepare(`SELECT challenge FROM endorsement_challenges`).get() as { challenge: string }).challenge;
		expect(challenge.length).toBeGreaterThan(10);
		const text = await (await server.adminFetch("/admin/api/endorsement")).text();
		expect(text).not.toContain(challenge);
		expect(text).not.toContain("challenge");
	});

	it("re-solicit keeps the day of the first request and moves the end of the link", async () => {
		server = await buildTestServer();
		const res = await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		// The request is ten days old and comes from a version that did not fill `solicited_at`:
		// for such a row the list shows `created_at`, which re-solicit moves.
		const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString();
		server.db.prepare(`UPDATE endorsement_challenges SET created_at = ?, solicited_at = NULL`).run(tenDaysAgo);
		const first = (await listed(server))[0] ?? {};
		expect(first.solicited_at).toBe(tenDaysAgo);
		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(202);
		const second = (await listed(server))[0] ?? {};
		expect(second.solicited_at, "the first request keeps its day").toBe(tenDaysAgo);
		expect(String(second.link_expires_at) > String(first.link_expires_at), "the new link lives 30 days from now").toBe(true);
		expect(second.state).toBe("pending");
	});
	it("a failed reminder leaves the request pending, and the next re-solicit sends a working link", async () => {
		server = await buildTestServer();
		const res = await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		vi.spyOn(server.mailer, "send").mockRejectedValueOnce(new Error("mail server refused"));
		const failed = await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`);
		expect(failed.status).toBeGreaterThanOrEqual(500);
		expect((await listed(server))[0]?.state).toBe("pending");
		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(202);
		const link = (server.outbox().at(-1)?.body.match(/https?:\/\/\S+/) ?? [""])[0];
		const page = await server.rawFetch(link.slice(server.operatorUrl.length));
		expect(page.status).toBe(200);
		expect(await page.text()).toContain(VALUE.summary);
	});
	it("a confirmation writes one audit row that names the claim and never the challenge", async () => {
		// WHY: the public route lies outside the admin API, so the audit writer of the admin API
		// does not see it. The confirmation writes its own row, in the same transaction.
		server = await buildTestServer();
		await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		const link = (server.outbox().at(-1)?.body.match(/https?:\/\/\S+/) ?? [""])[0];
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
	});});

describe("mail off", () => {
	let server: TestServer;
	afterEach(() => server.close());

	it("without mail settings solicit and re-solicit answer 503 and change no row", async () => {
		// WHY: a request listed as pending while no mail can leave makes the candidate wait for nothing,
		// and a re-solicit that cannot send must not kill the link that was sent earlier.
		server = await buildTestServer({ mailer: null }); // ADAPT: the option the test server offers for "no mailer"
		const { solicitation_id } = server.subjects.createEndorsementChallenge({ endorser_email: "bob@acme.test", value: VALUE });
		const all = () => server.db.prepare(`SELECT * FROM endorsement_challenges ORDER BY rowid`).all();
		const before = all();
		for (const [path, body] of [
			["/admin/api/endorsement/solicit", { endorser_email: "carol@acme.test", value: VALUE }],
			[`/admin/api/endorsement/${solicitation_id}/resolicit`, {}],
		] as Array<[string, unknown]>) {
			const res = await post(server, path, body);
			expect([path, res.status]).toEqual([path, 503]);
			const answer = (await res.json()) as { error: { data?: { symbol?: string } } };
			expect(answer.error.data?.symbol, path).toBe("mail_unavailable");
		}
		expect(all()).toEqual(before);
	});
	it("with a mailer solicit and re-solicit send one mail each", async () => {
		server = await buildTestServer();
		const res = await post(server, "/admin/api/endorsement/solicit", { endorser_email: "bob@acme.test", value: VALUE });
		const { solicitation_id } = (await res.json()) as { solicitation_id: string };
		expect((await post(server, `/admin/api/endorsement/${solicitation_id}/resolicit`)).status).toBe(202);
		expect(server.outbox().map((m) => m.to)).toEqual(["bob@acme.test", "bob@acme.test"]);
	});
	it("an open link still shows its page and creates its claim on a server without a mailer", async () => {
		// WHY: the link may have been mailed before mail was switched off.
		server = await buildTestServer({ mailer: null }); // ADAPT
		const { challenge } = server.subjects.createEndorsementChallenge({ endorser_email: "bob@acme.test", value: VALUE });
		const link = `${server.operatorUrl}/verify/endorsement?challenge=${challenge}`;
		expect((await submit(server, await readForm(link, await open(server, link)))).status).toBe(200);
		expect(endorsements(server).length).toBe(1);
	});
});
