import { afterEach, expect, it } from "vitest";
import type { Claim, Visibility } from "../../../src/domain/types.js";
import type { MatchResult } from "../../../src/match/evaluate.js";
import { ClaimsRepo } from "../../../src/storage/claims.repo.js";
import { MatchesRepo } from "../../../src/storage/matches.repo.js";
import { JOB, finished, submit } from "../../helpers/match.js";
import { applyThrough, databaseBefore } from "../../helpers/schema.js";
import {
	type BuildTestServerOpts,
	type TestServer,
	buildTestServer,
} from "../../helpers/server.js";
import { StubLlm } from "../../helpers/stub_llm.js";

const AT = "2026-08-01T00:00:00.000Z";
const CHANGE = {
	error: "This assessment is no longer available, because the profile has changed.",
};
const RESULT: MatchResult = {
	title: "Engineer",
	company: null,
	overall: 50,
	summary: "A fit.",
	categories: [],
	requirements: [],
};
const MODEL = [
	{ text: "Backend", category: "skills", priority: "must", verdict: "no_evidence", claim_ids: [] },
] as const;

function claim(claim_id: string, visibility: Visibility): Claim {
	return {
		claim_id,
		visibility,
		subject: "alice@example.com",
		type: "narrative",
		value: { text: "Maintained a batch scheduler." },
		disclosure: "Maintained a service.",
		attestation: { level: "self_attested" },
		created_at: AT,
		updated_at: AT,
	};
}

let server: TestServer;
let llm: StubLlm;
afterEach(() => server?.close());

async function start(opts: BuildTestServerOpts = {}) {
	llm = new StubLlm(MODEL.map((r) => ({ ...r, claim_ids: [] })));
	server = await buildTestServer({ now: () => Date.parse(AT), llm, ...opts });
}

const highscores = async () =>
	(await (await server.rawFetch("/api/highscores")).json()) as { id: string }[];
const opened = (id: string) => server.rawFetch(`/api/highscores/${id}`);
const polled = (id: string) => server.rawFetch(`/api/match/${id}`);
const ask = (id: string, question = "How would you start?") =>
	server.rawFetch(`/api/match/${id}/questions`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ question }),
	});
const sourceId = (id: string) =>
	(
		server.db.prepare("SELECT public_id FROM match_sources WHERE match_id = ?").get(id) as {
			public_id: string;
		}
	).public_id;
const storedPairs = (id: string) =>
	(
		server.db.prepare("SELECT used_claims_json FROM matches WHERE match_id = ?").get(id) as {
			used_claims_json: string | null;
		}
	).used_claims_json;

async function evaluated(text = JOB) {
	const res = await submit(server, { text });
	expect(res.status).toBe(202);
	const { id } = (await res.json()) as { id: string };
	expect((await finished(server, id)).status).toBe("done");
	return { id, publicId: sourceId(id) };
}

it("publishes immediately after completion and never publishes a running or failed entry", async () => {
	await start();
	const { id, publicId } = await evaluated();
	expect(await highscores()).toMatchObject([{ id: publicId }]);
	expect((await opened(publicId)).status).toBe(200);
	const running = server.matches.create(JOB, { kind: "text" });
	const failed = server.matches.create(JOB, { kind: "text" });
	const failedPublic = sourceId(failed);
	server.matches.fail(failed, "Invented failure");
	// Even a result and claim list already on a running row cannot make it public.
	server.db
		.prepare(
			"UPDATE matches SET result_json = (SELECT result_json FROM matches WHERE match_id = ?), used_claims_json = '[]' WHERE match_id = ?",
		)
		.run(id, running);
	expect((await opened(sourceId(running))).status).toBe(404);
	expect((await opened(failedPublic)).status).toBe(404);
	expect(await highscores()).toMatchObject([{ id: publicId }]);
});

it("lists the newest visible entry for a title and company while keeping older public links", async () => {
	await start();
	const first = await evaluated();
	const second = await evaluated();
	server.db
		.prepare("UPDATE matches SET created_at = ? WHERE match_id = ?")
		.run("2026-07-31T00:00:00.000Z", first.id);
	expect(await highscores()).toMatchObject([{ id: second.publicId }]);
	expect((await opened(first.publicId)).status).toBe(200);
	server.matches.remove(second.id);
	expect(await highscores()).toMatchObject([{ id: first.publicId }]);
});

it("shows each later question and answer on the public entry immediately", async () => {
	await start();
	const { id, publicId } = await evaluated();
	expect((await ask(id)).status).toBe(200);
	expect(await (await opened(publicId)).json()).toMatchObject({
		messages: [
			{ role: "user", content: "How would you start?" },
			{ role: "assistant", content: "An answer." },
		],
	});
});

it("removes both links and the listing using either id", async () => {
	await start();
	for (const by of ["id", "publicId"] as const) {
		const match = await evaluated();
		server.matches.remove(match[by]);
		expect(await highscores()).toEqual([]);
		expect((await opened(match.publicId)).status).toBe(404);
		expect((await polled(match.id)).status).toBe(404);
	}
});

it("lets the candidate read the text and conversation of a hidden entry and the error of a failed one", async () => {
	const used = claim("clm_used", "public");
	await start({ claims: [used] });
	const { id, publicId } = await evaluated(`${JOB} Invented job marker.`);
	expect((await ask(id, "Invented question marker?")).status).toBe(200);
	expect(server.matches.show(id)).toMatchObject({
		state: "published",
		job_text: expect.stringContaining("Invented job marker."),
	});
	server.claims.delete(used.claim_id);
	expect(server.matches.show(publicId)).toMatchObject({
		match_id: id,
		public_id: publicId,
		state: "hidden",
		kind: "text",
		job_text: expect.stringContaining("Invented job marker."),
		messages: [
			{ role: "user", content: "Invented question marker?" },
			{ role: "assistant", content: "An answer." },
		],
	});
	const failed = server.matches.create(JOB, { kind: "text" });
	server.matches.fail(failed, "Invented model error.");
	expect(server.matches.show(failed)).toMatchObject({
		state: null,
		error: "Invented model error.",
		job_text: "",
		result: null,
	});
	expect(server.matches.show("missing")).toBeUndefined();
});

it.each([
	["delete", true, (c: Claim) => server.claims.delete(c.claim_id)],
	["attestation deletion", true, () => server.claims.deleteByAttestationLevel("self_attested")],
	[
		"stricter level",
		true,
		(c: Claim) => server.claims.insert({ ...c, visibility: "confidential" }),
	],
	[
		"value edit",
		false,
		(c: Claim) =>
			server.claims.update(c.claim_id, (row) => ({ ...row, value: { text: "Edited evidence." } })),
	],
	["new claim", false, () => server.claims.insert(claim("clm_new", "public"))],
	["same insert", false, (c: Claim) => server.claims.insert(c)],
	["more open level", false, (c: Claim) => server.claims.insert({ ...c, visibility: "public" })],
	[
		"unknown level",
		true,
		(c: Claim) => {
			server.claims.delete(c.claim_id);
			server.db.pragma("ignore_check_constraints = ON");
			try {
				server.db
					.prepare(
						"INSERT INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body) VALUES (?, ?, 'narrative', 'unknown', ?, ?, ?)",
					)
					.run(c.claim_id, c.subject, AT, AT, JSON.stringify(c));
			} finally {
				server.db.pragma("ignore_check_constraints = OFF");
			}
		},
	],
] as const)(
	"rechecks publication after %s and restores it when the claim returns",
	async (_name, hidden, mutate) => {
		const used = claim("clm_used", "permissioned");
		await start({ claims: [used] });
		const { id, publicId } = await evaluated();
		const row = () => server.matches.list().find((entry) => entry.match_id === id);
		expect(row()).toMatchObject({
			public_id: publicId,
			state: "published",
			status: "done",
			created_at: AT,
			title: llm.title,
			company: "Acme",
			score: 0,
			kind: "text",
			url: null,
			source_stored: true,
		});
		expect(server.matches.publishedWith(used.claim_id)).toBe(1);
		mutate(used);
		expect((await opened(publicId)).status).toBe(hidden ? 404 : 200);
		expect(await highscores()).toHaveLength(hidden ? 0 : 1);
		expect(row()?.state).toBe(hidden ? "hidden" : "published");
		expect(server.matches.publishedWith(used.claim_id)).toBe(hidden ? 0 : 1);
		server.claims.insert(used);
		expect((await opened(publicId)).status).toBe(200);
		expect(row()?.state).toBe("published");
		expect(server.matches.publishedWith(used.claim_id)).toBe(1);
		const running = server.matches.create(JOB, { kind: "text" });
		const failed = server.matches.create(JOB, { kind: "text" });
		server.matches.fail(failed, "Invented failure");
		expect(
			server.matches
				.list()
				.map(({ match_id, state, source_stored }) => ({ match_id, state, source_stored })),
		).toEqual([
			{ match_id: failed, state: null, source_stored: false },
			{ match_id: running, state: null, source_stored: true },
			{ match_id: id, state: "published", source_stored: true },
		]);
	},
);

it("publishes a new entry for the same job after an older one is hidden", async () => {
	const used = claim("clm_used", "public");
	await start({ claims: [used] });
	const old = await evaluated();
	server.claims.delete(used.claim_id);
	const next = await evaluated();
	expect((await opened(old.publicId)).status).toBe(404);
	expect((await opened(next.publicId)).status).toBe(200);
	expect(await highscores()).toMatchObject([{ id: next.publicId }]);
});

it.each(["demotion", "delete", "restoring the less visible level"])(
	"tracks claims used by questions after %s",
	async (change) => {
		const used = claim("clm_answer", "public");
		const existing = { ...used, visibility: "confidential" } as const;
		await start({ claims: change === "restoring the less visible level" ? [existing] : [] });
		const { id, publicId } = await evaluated();
		server.claims.insert(used);
		expect((await ask(id)).status).toBe(200);
		if (change === "delete") server.claims.delete(used.claim_id);
		else
			server.claims.insert({
				...used,
				visibility: change === "demotion" ? "private" : "confidential",
			});
		expect((await opened(publicId)).status).toBe(404);
		expect(await (await polled(id)).json()).toEqual(CHANGE);
		const priorCalls = llm.prompts.chat.length;
		expect((await ask(id)).status).toBe(404);
		expect(llm.prompts.chat).toHaveLength(priorCalls);
		server.claims.insert(used);
		expect((await opened(publicId)).status).toBe(200);
	},
);

it("preserves the more open recorded level when merging a question with an unknown level", async () => {
	const used = claim("clm_used", "permissioned");
	await start({ claims: [used] });
	const { id, publicId } = await evaluated();
	const futureLevel = "future_level" as Visibility;
	server.matches.addExchange(id, "What is your role?", "I maintain a service.", [
		[used.claim_id, futureLevel],
	]);
	expect(storedPairs(id)).toBe(JSON.stringify([[used.claim_id, used.visibility]]));
	expect((await opened(publicId)).status).toBe(200);
});

it("keeps all recruiter API data and model calls behind subject verification", async () => {
	const identity: Claim = {
		...claim("clm_identity", "public"),
		type: "identity",
		value: { name: "Alice Example", headline: "Engineer" },
	};
	await start({ claims: [identity] });
	const { id, publicId } = await evaluated();
	const priorCalls = llm.calls.length;
	server.db.prepare("UPDATE subjects SET verified = 0").run();
	const profile = await server.rawFetch("/api/profile");
	expect(profile.status).toBe(200);
	expect(await profile.json()).toEqual({ ready: false });
	for (const res of await Promise.all([
		server.rawFetch("/api/highscores"),
		opened(publicId),
		polled(id),
		submit(server, { text: JOB }),
		ask(id),
	])) {
		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({ error: "This profile is not set up yet." });
	}
	expect(llm.calls).toHaveLength(priorCalls);
	expect((await server.rawFetch("/")).status).toBe(200);
	expect((await server.rawFetch("/app.js")).status).toBe(200);
});

it("audits the assessment and question with their request ids and non-public claims only", async () => {
	await start({
		claims: [
			claim("clm_visible", "public"),
			claim("clm_secret", "confidential"),
			claim("clm_restricted", "permissioned"),
			claim("clm_excluded", "private"),
		],
	});
	const { id } = await evaluated();
	server.claims.insert(claim("clm_new_question", "permissioned"));
	expect((await ask(id)).status).toBe(200);
	const requests = server.logLines.filter(
		(line) => line.event === "request" && line.method === "POST",
	);
	expect(server.audit.list()).toEqual([
		{
			request_id: requests[0]?.request_id,
			timestamp: AT,
			tool: "match",
			token_id: null,
			claim_ids_returned: [],
			claim_ids_consulted: ["clm_restricted", "clm_secret"],
		},
		{
			request_id: requests[1]?.request_id,
			timestamp: AT,
			tool: "match_question",
			token_id: null,
			claim_ids_returned: [],
			claim_ids_consulted: ["clm_new_question", "clm_restricted", "clm_secret"],
		},
	]);
	for (const row of server.audit.list()) expect(row.request_id).toMatch(/^req_/);
});

it("keeps an unknown stored claim out of entry and audit claim lists", async () => {
	// Deleting a claim the page could never use must leave the entry public.
	const eligible = [claim("clm_restricted", "permissioned"), claim("clm_secret", "confidential")];
	await start({ claims: eligible });
	const unknown = { ...claim("clm_unknown", "private"), visibility: "Private" };
	server.db.pragma("ignore_check_constraints = ON");
	try {
		server.db
			.prepare(
				"INSERT INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body) VALUES (?, ?, ?, ?, ?, ?, ?)",
			)
			.run(
				unknown.claim_id,
				unknown.subject,
				unknown.type,
				unknown.visibility,
				unknown.created_at,
				unknown.updated_at,
				JSON.stringify(unknown),
			);
	} finally {
		server.db.pragma("ignore_check_constraints = OFF");
	}

	const response = await submit(server, { text: JOB });
	expect(response.status).toBe(202);
	const { id } = (await response.json()) as { id: string };
	const match = await finished(server, id);
	const expected = eligible.map(({ claim_id, visibility }) => [claim_id, visibility]);
	expect(storedPairs(id)).toBe(JSON.stringify(expected));
	expect(match.status).toBe("done");
	expect((await ask(id)).status).toBe(200);
	expect(storedPairs(id)).toBe(JSON.stringify(expected));
	expect(server.audit.list().map((row) => row.claim_ids_consulted)).toEqual([
		eligible.map((entry) => entry.claim_id),
		eligible.map((entry) => entry.claim_id),
	]);
	expect(server.matches.publishedWith(unknown.claim_id)).toBe(0);
	expect(server.claims.delete(unknown.claim_id)).toBe(true);
	expect((await opened(sourceId(id))).status).toBe(200);
});

it("exposes only the named result fields in both views and preserves requirement notes", async () => {
	await start();
	const { id, publicId } = await evaluated();
	const result = server.matches.get(id)!.result!;
	const expected = { ...result, requirements: result.requirements.map(({ claim_ids, ...r }) => r) };
	const changed = {
		...result,
		stored_only: "never disclose",
		categories: result.categories.map((r) => ({ ...r, stored_only: "never disclose" })),
		requirements: result.requirements.map((r) => ({ ...r, stored_only: "never disclose" })),
	};
	server.db
		.prepare("UPDATE matches SET result_json = ? WHERE match_id = ?")
		.run(JSON.stringify(changed), id);
	for (const res of [await opened(publicId), await polled(id)]) {
		expect(res.status).toBe(200);
		expect(((await res.json()) as { result: unknown }).result).toEqual(expected);
	}
});

it("announces immediate publication, the storage period and public questions before submitting", async () => {
	await start({ env: { MATCH_RETENTION_DAYS: "31" } });
	const html = await (await server.rawFetch("/")).text();
	expect(html).not.toContain("{{");
	const job = html.match(/<form id="job"[^>]*>([\s\S]*?)<\/form>/)?.[1] ?? "";
	const notice = job.match(/<p id="notice"[^>]*>(.*?)<\/p>/)?.[1] ?? "";
	expect(notice).toMatch(/public.*at once/i);
	expect(notice).toContain("31 days");
	expect(job).toMatch(/id="notice"[\s\S]*<button[^>]*aria-describedby="notice"/);
	expect(html).toMatch(/<textarea id="question-text"[^>]*aria-describedby="question-notice"/);
	expect(html).toMatch(/<p id="question-notice"[^>]*>.*question and answer.*public.*at once/i);
	expect(html).toContain("Jobs scored in the last 31 days.");
	expect(await (await server.rawFetch("/app.js")).text()).not.toContain("/pdf");
});

it("selects only highscore fields and records claim pairs in a stable order", async () => {
	const a = claim("clm_a", "public");
	const z = claim("clm_z", "permissioned");
	await start({ claims: [z, a] });
	const hidden = await evaluated();
	server.claims.delete(z.claim_id);
	const newest = await evaluated();
	const another = await evaluated();
	expect(storedPairs(newest.id)).toBe(storedPairs(another.id));
	expect(server.matches.published()).toEqual(
		[another, newest].map(({ publicId }) => ({
			id: publicId,
			title: llm.title,
			company: "Acme",
			score: 0,
		})),
	);
	expect((await opened(hidden.publicId)).status).toBe(404);
	const manual = server.matches.create(JOB, { kind: "text" });
	server.matches.finish(manual, RESULT, [
		[z.claim_id, z.visibility],
		[a.claim_id, a.visibility],
	]);
	expect(storedPairs(manual)).toBe(
		JSON.stringify([
			[a.claim_id, a.visibility],
			[z.claim_id, z.visibility],
		]),
	);
	server.claims.insert(z);
	expect(storedPairs(hidden.id)).toBe(storedPairs(manual));
	server.claims.delete(a.claim_id);
	server.claims.insert(a);
	const reordered = await evaluated();
	expect(storedPairs(reordered.id)).toBe(storedPairs(hidden.id));
});

it("backfills only finished matches and keeps them subject to later claim changes", () => {
	const step = "match-used-claims";
	const db = databaseBefore(step);
	try {
		const claims = new ClaimsRepo(db);
		for (const [id, visibility] of [
			["z", "public"],
			["a", "permissioned"],
			["b", "confidential"],
			["p", "private"],
		] as const) {
			claims.insert(claim(id, visibility));
		}
		const putMatch = db.prepare(
			"INSERT INTO matches (match_id, created_at, status, result_json, job_text) VALUES (?, ?, ?, ?, 'Invented job.')",
		);
		putMatch.run("old", AT, "done", JSON.stringify(RESULT));
		putMatch.run("running", AT, "running", null);
		db.exec(
			"INSERT INTO match_sources (match_id, public_id, kind) VALUES ('old', 'public-old', 'text')",
		);
		applyThrough(db, step);
		const query = db.prepare("SELECT used_claims_json FROM matches WHERE match_id = ?");
		expect(query.get("old")).toEqual({
			used_claims_json: JSON.stringify([
				["a", "permissioned"],
				["b", "confidential"],
				["z", "public"],
			]),
		});
		expect(query.get("running")).toEqual({ used_claims_json: null });
		expect(db.prepare("SELECT 1 FROM schema_migrations WHERE name = ?").get(step)).toBeDefined();
		const repo = new MatchesRepo(db, {
			retentionDays: 90,
			maxDbBytes: 1024 ** 2,
			now: () => Date.parse(AT),
		});
		expect(repo.getPublic("public-old")).toBeDefined();
		claims.update("z", (current) => ({ ...current, visibility: "private" }));
		expect(repo.getPublic("public-old")).toBeUndefined();
	} finally {
		db.close();
	}
});

it("refuses a finished entry without a stored claim list", async () => {
	await start();
	const { id, publicId } = await evaluated();
	expect(server.matches.get(id)?.status).toBe("done");
	server.db.prepare("UPDATE matches SET used_claims_json = NULL WHERE match_id = ?").run(id);
	expect(await highscores()).toEqual([]);
	expect((await opened(publicId)).status).toBe(404);
	expect((await polled(id)).status).toBe(404);
});

it.each(["delete", "demote"])(
	"closes the private link and refuses uncounted questions after a used claim changes by %s",
	async (change) => {
		const used = claim("clm_used", "permissioned");
		await start({ claims: [used] });
		const { id } = await evaluated();
		expect((await ask(id)).status).toBe(200);
		if (change === "delete") server.claims.delete(used.claim_id);
		else server.claims.insert({ ...used, visibility: "confidential" });
		const count = () =>
			server.db.prepare("SELECT count(*) AS n FROM ip_events WHERE kind = 'question'").get();
		const calls = llm.prompts.chat.length;
		const before = count();
		for (const res of [await polled(id), await ask(id)]) {
			expect(res.status).toBe(404);
			expect(await res.json()).toEqual(CHANGE);
		}
		expect(llm.prompts.chat).toHaveLength(calls);
		expect(count()).toEqual(before);
		server.claims.insert(used);
		expect((await polled(id)).status).toBe(200);
		expect((await ask(id)).status).toBe(200);
		server.claims.update(used.claim_id, (row) => ({
			...row,
			value: { text: "Edited evidence." },
			visibility: "public",
		}));
		server.claims.insert(claim("clm_new", "public"));
		expect((await polled(id)).status).toBe(200);
		expect((await ask(id)).status).toBe(200);
		const running = server.matches.create(JOB, { kind: "text" });
		expect(await (await polled(running)).json()).toMatchObject({ status: "running" });
		server.matches.fail(running, "Invented failure");
		expect(await (await polled(running)).json()).toMatchObject({
			status: "failed",
			error: "Invented failure",
		});
	},
);
