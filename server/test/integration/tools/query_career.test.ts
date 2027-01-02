// §10.1.1 - query_career: keyword retrieval over the stored claims.
// The tool returns stored claims that hold a word of the question or are of a type it names. When
// nothing matches it returns the number of claims per type. It writes no claim of its own.
// Every list below is exact: a test that only says "does not contain" passes on an empty answer.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import {
	defaultClaims,
	emailAttestedEndorsement,
	identityClaim,
	permissionedEmploymentClaim,
	privateCompensationClaim,
	publicProjectClaim,
	secondPublicProjectClaim,
} from "../../fixtures/claims.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

function callQuery(server: TestServer, args: unknown, token?: string) {
	return server.request({
		method: "tools/call",
		params: { name: "query_career", arguments: args },
		token,
	});
}
const ids = (res: any): string[] => res.body.result.claims.map((c: any) => c.claim_id);

const IDENTITY = identityClaim.claim_id;
const PROJECT_1 = publicProjectClaim.claim_id;
const PROJECT_2 = secondPublicProjectClaim.claim_id;
const EMPLOYMENT = permissionedEmploymentClaim.claim_id;
const ENDORSEMENT = emailAttestedEndorsement.claim_id;
const COMPENSATION = privateCompensationClaim.claim_id;

// These servers have no model. The model answer has its own file, career_answer.test.ts.
const OFF = { by: "keywords", reason: "off" };

describe("§10.1.1 query_career", () => {
	let server: TestServer;
	let token: string;
	beforeEach(async () => {
		server = await buildTestServer({ claims: defaultClaims });
		token = server.issueToken().token;
	});
	afterEach(() => server.close());

	it("returns claims and the selection method", async () => {
		// WHY: §10.1.1 - all output is claim-shaped, so that an agent applies the attestation rules to it.
		const res = await callQuery(server, { information_needed: "React Native shipping" });
		expect(Object.keys(res.body.result)).toEqual(["claims", "selection"]);
		expect(res.body.result.selection).toEqual(OFF);
		expect(ids(res)).toEqual([PROJECT_1, PROJECT_2]);
	});

	it("rejects a call without information_needed as the caller's mistake", async () => {
		// WHY: §10.4 - malformed_input is the code for input that breaks the schema.
		const res = await callQuery(server, {});
		expect(res.body.error?.code).toBe(-32008);
	});

	it("returns no claim when no word of the question occurs in the profile", async () => {
		// WHY: an agent reads whatever comes back for "kubernetes" as evidence of Kubernetes.
		for (const q of ["kubernetes", "zzz-no-match", "Go", "Кубернетес"]) {
			expect(ids(await callQuery(server, { information_needed: q }, token)), q).toEqual([]);
		}
	});

	it("returns no claim when the question holds only function words", async () => {
		// WHY: "of", "the" and "on" stand in two of the fixture claims. They say nothing about a career,
		// so they must not select a claim. And a question without a content word must not bring back
		// the old rule "nothing matched, so return everything".
		expect(
			ids(await callQuery(server, { information_needed: "What of the, and on which?" }, token)),
		).toEqual([]);
		// Pronouns are function words too: "she" in an endorsement does not answer "Did she ...?".
		const endorsement: Claim = {
			...emailAttestedEndorsement,
			claim_id: "clm_endorsement_002",
			value: { endorser_name: "Eve Park", summary: "She led us well. I would hire her again." },
		};
		const withPronouns = await buildTestServer({ claims: [...defaultClaims, endorsement] });
		try {
			const reader = withPronouns.issueToken().token;
			const asked = { information_needed: "Did she tell you and me about her?" };
			expect(ids(await callQuery(withPronouns, asked, reader))).toEqual([]);
		} finally {
			withPronouns.close();
		}
	});

	it("matches whole words, not parts of words", async () => {
		// WHY: "Strip" is not "Stripe" and "nat" is not "Native". Part matches made every claim a hit.
		for (const q of ["Strip", "act", "engine", "nat"]) {
			expect(ids(await callQuery(server, { information_needed: q }, token)), q).toEqual([]);
		}
	});

	it("matches words outside ASCII as whole words", async () => {
		// WHY: names and skills are not all written in ASCII. "Müller" must not match through "ller".
		expect(ids(await callQuery(server, { information_needed: "Müller" }, token))).toEqual([
			ENDORSEMENT,
		]);
		expect(ids(await callQuery(server, { information_needed: "ller" }, token))).toEqual([]);
	});

	it("maps a word that names a claim type to the claims of that type", async () => {
		// WHY: "What projects has the candidate built?" is the most ordinary question there is, and no
		// project says the word "project" about itself. §6.2 lists talks under `publication`.
		const base = {
			subject: "alice@example.com",
			visibility: "public",
			created_at: "2024-01-01T00:00:00Z",
			updated_at: "2024-01-01T00:00:00Z",
		} as const;
		const attestation = { level: "self_attested" } as const;
		const degree: Claim = {
			...base,
			attestation,
			claim_id: "clm_x_degree",
			type: "education",
			value: { institution: "TU Berlin", program: "Mathematics", start_date: "2012-10-01" },
		};
		const talk: Claim = {
			...base,
			attestation,
			claim_id: "clm_x_talk",
			type: "publication",
			value: { title: "Queues at rest", venue: "SREcon" },
		};
		const more = await buildTestServer({ claims: [...defaultClaims, degree, talk] });
		try {
			for (const [q, wanted] of [
				["What projects has the candidate built?", [PROJECT_1, PROJECT_2]],
				["project", [PROJECT_1, PROJECT_2]],
				["Education?", ["clm_x_degree"]],
				["Which talks did she give?", ["clm_x_talk"]],
				["talk", ["clm_x_talk"]],
				["publications", ["clm_x_talk"]],
			] as const) {
				expect(ids(await callQuery(more, { information_needed: q })), q).toEqual(wanted);
			}
			// The type word opens no hidden claim: employment and compensation exist and stay hidden.
			expect(ids(await callQuery(more, { information_needed: "employment compensation" }))).toEqual(
				[],
			);
			const reader = more.issueToken().token;
			expect(ids(await callQuery(more, { information_needed: "compensation" }, reader))).toEqual(
				[],
			);
		} finally {
			more.close();
		}
	});

	it("says how many claims of each type the caller can read when nothing matches", async () => {
		// WHY: an agent reports a bare empty list as "she has none", which harms the candidate. The
		// counts must be those of this caller: a count of hidden claims would reveal that they exist.
		const open = (await callQuery(server, { information_needed: "kubernetes" })).body.result;
		expect(open).toEqual({
			claims: [],
			visible_claims_by_type: { identity: 1, project: 2 },
			selection: OFF,
		});
		const held = (await callQuery(server, { information_needed: "kubernetes" }, token)).body.result;
		expect(held).toEqual({
			claims: [],
			visible_claims_by_type: { employment: 1, endorsement: 1, identity: 1, project: 2 },
			selection: OFF,
		});
		const words = (await callQuery(server, { information_needed: "What of the?" })).body.result;
		expect(words).toEqual(open);
		// A keyword match omits the claim counts.
		const hit = (await callQuery(server, { information_needed: "Stripe" }, token)).body.result;
		expect(Object.keys(hit)).toEqual(["claims", "selection"]);
	});

	it("matches a skill of two letters", async () => {
		// WHY: Go, AI, QA and C are skills. A rule that drops short words hides them.
		const go: Claim = {
			claim_id: "clm_skill_go",
			subject: "alice@example.com",
			type: "skill",
			value: { name: "Go" },
			attestation: { level: "self_attested" },
			visibility: "public",
			created_at: "2024-01-01T00:00:00Z",
			updated_at: "2024-01-01T00:00:00Z",
		};
		const withGo = await buildTestServer({ claims: [...defaultClaims, go] });
		try {
			expect(ids(await callQuery(withGo, { information_needed: "Go" }))).toEqual(["clm_skill_go"]);
		} finally {
			withGo.close();
		}
	});

	it("does not match the property names of a claim value", async () => {
		// WHY: "summary", "name" and "role" are field names of the schema, not content of this career.
		expect(
			ids(await callQuery(server, { information_needed: "summary name role" }, token)),
		).toEqual([]);
	});

	it("writes no claim of its own and does not repeat the caller's words", async () => {
		// WHY: §7.3 - a derived claim carries the server's attestation and MUST be supported by its
		// sources. Word matching cannot establish support, so the server must not sign a summary.
		const question = "Alice Chen is a certified Kubernetes administrator at Stripe";
		const res = await callQuery(server, { information_needed: question }, token);
		expect(ids(res)).toEqual([IDENTITY, EMPLOYMENT, ENDORSEMENT]);
		// Each returned claim is a stored claim, field for field: the same object that list_claims
		// serves to this token. Compared with the served form, not with the fixture, because the
		// store may spell a time differently than the fixture does.
		const listed = await server.request({
			method: "tools/call",
			params: { name: "list_claims", arguments: {} },
			token,
		});
		const stored = listed.body.result.claims as Claim[];
		expect(stored).toHaveLength(5);
		for (const claim of res.body.result.claims) {
			expect(claim.attestation.level).not.toBe("derived");
			expect(stored).toContainEqual(claim);
		}
		expect(JSON.stringify(res.body)).not.toContain("certified Kubernetes");
	});

	it("hides a permissioned or private claim that matches the question", async () => {
		// WHY: §9 - visibility is decided before selection. The question matches one public, two
		// permissioned and one private claim, so an empty answer cannot pass this test by accident.
		const question = { information_needed: "Stripe EUR Alice" };
		expect(ids(await callQuery(server, question))).toEqual([IDENTITY]);
		const withToken = ids(await callQuery(server, question, token));
		expect(withToken).toEqual([EMPLOYMENT, ENDORSEMENT, IDENTITY]);
		expect(withToken).not.toContain(COMPENSATION);
	});

	it("does not use client.role_context to select claims or to widen visibility", async () => {
		// WHY: §10.1.1 - client fields MUST NOT expand visibility. They also must not select: a question
		// that matches nothing would otherwise return claims because the role text holds a common word.
		const client = { role_context: "Senior backend engineer at Stripe, B2B SaaS" };
		expect(
			ids(await callQuery(server, { information_needed: "Kubernetes", client }, token)),
		).toEqual([]);
		expect(ids(await callQuery(server, { information_needed: "Kubernetes", client }))).toEqual([]);
		expect(ids(await callQuery(server, { information_needed: "Stripe", client }))).toEqual([]);
	});

	it("keeps the best matches when max_claims cuts the list", async () => {
		// WHY: a cap that keeps the oldest claims drops the ones the agent asked for.
		const question = "Alice Trail Tracker hiking";
		expect(ids(await callQuery(server, { information_needed: question }))).toEqual([
			PROJECT_2,
			IDENTITY,
		]);
		expect(ids(await callQuery(server, { information_needed: question, max_claims: 1 }))).toEqual([
			PROJECT_2,
		]);
	});

	it("rejects text longer than the limit that tools/list advertises", async () => {
		// WHY: the question is compared with every claim on the one thread of the server. The limit
		// is read from tools/list, so the advertised number and the enforced number cannot drift apart.
		const listed = await server.request({ method: "tools/list" });
		const schema = listed.body.result.tools.find((t: any) => t.name === "query_career").inputSchema;
		const max: number = schema.properties.information_needed.maxLength;
		expect(max).toBeGreaterThan(0);
		expect(schema.properties.client.properties.role_context.maxLength).toBe(max);

		const tooLong = await callQuery(server, { information_needed: "x".repeat(max + 1) });
		expect(tooLong.body.error?.data?.symbol).toBe("malformed_input");
		const longContext = await callQuery(server, {
			information_needed: "x",
			client: { role_context: "y".repeat(max + 1) },
		});
		expect(longContext.body.error?.data?.symbol).toBe("malformed_input");
		const atLimit = await callQuery(server, {
			information_needed: "x".repeat(max),
			client: { role_context: "y".repeat(max) },
		});
		expect(atLimit.body.error).toBeUndefined();
	});

	it("enforces the max_claims range that tools/list advertises", async () => {
		// WHY: a client builds its call from the advertised schema. A number the schema allows must
		// not be refused, and a number it forbids must not be served.
		const listed = await server.request({ method: "tools/list" });
		const prop = listed.body.result.tools.find((t: any) => t.name === "query_career").inputSchema
			.properties.max_claims;
		expect(prop.type).toBe("integer");
		const question = "React Native";
		for (const bad of [prop.minimum - 1, prop.maximum + 1, 1.5]) {
			const res = await callQuery(server, { information_needed: question, max_claims: bad });
			expect(res.body.error?.data?.symbol, String(bad)).toBe("malformed_input");
		}
		for (const good of [prop.minimum, prop.maximum]) {
			const res = await callQuery(server, { information_needed: question, max_claims: good });
			expect(res.body.error, String(good)).toBeUndefined();
		}
	});

	it("describes both ways of answering and points to list_claims", async () => {
		// WHY: the description is all an agent knows about the tool. It must say who wrote the text, that
		// nobody can prove it faithful, and what a keyword result is worth.
		const listed = await server.request({ method: "tools/list" });
		const description: string = listed.body.result.tools.find(
			(t: any) => t.name === "query_career",
		).description;
		expect(description).toMatch(/keyword/i);
		expect(description).toMatch(/a model wrote the first claim/i);
		expect(description).toMatch(/cannot prove/i);
		for (const reason of [
			"off",
			"no_claims",
			"daily_total",
			"timeout",
			"model_error",
			"no_answer",
		]) {
			expect(description).toContain(reason);
		}
		expect(description).toMatch(/word match, not a judgement/i);
		expect(description).toMatch(/empty list means/i);
		// The function-word list is English. An agent that asks in another language must be told.
		expect(description).toMatch(/function words of English are ignored/i);
		expect(description).toMatch(/names a claim type/i);
		expect(description).toContain("visible_claims_by_type");
		expect(description).toContain("list_claims");
	});

	it("records every visible claim as consulted, and the returned ones as returned", async () => {
		// WHY: §9.4 - the candidate must see which permissioned claims a request was compared with,
		// not only which ones came back.
		await callQuery(server, { information_needed: "tenure at Stripe" }, token);
		const entry = server.audit.list().at(-1) as {
			claim_ids_returned: string[];
			claim_ids_consulted: string[];
		};
		expect(entry.claim_ids_returned).toEqual([EMPLOYMENT]);
		// Every claim a token holder may see, read from the fixtures: five of the six today.
		const visible = defaultClaims.filter(
			(c) => c.visibility === "public" || c.visibility === "permissioned",
		);
		expect(visible.length).toBeGreaterThan(entry.claim_ids_returned.length);
		expect([...entry.claim_ids_consulted].sort()).toEqual(visible.map((c) => c.claim_id).sort());
		expect(entry.claim_ids_consulted).not.toContain(COMPENSATION);
	});

	// What a recruiter's agent gets for ordinary questions. `returned` is what the server answers.
	// `wanted` is what a person who reads the five visible fixture claims would pick.
	// Change the totals at the end only together with the documents that quote them.
	const QUESTIONS: { q: string; returned: string[]; wanted: string[] }[] = [
		// The two examples of spec section 10.1.1.
		{
			q: "evidence of production React Native shipping in the last three years",
			returned: [PROJECT_1, PROJECT_2],
			wanted: [PROJECT_1, PROJECT_2],
		},
		{ q: "leadership experience over teams larger than five", returned: [], wanted: [ENDORSEMENT] },
		// Questions that ask for a category. The name of a type and its plural match, other words do not.
		{
			q: "What projects has the candidate built?",
			returned: [PROJECT_1, PROJECT_2],
			wanted: [PROJECT_1, PROJECT_2],
		},
		{ q: "employment history", returned: [EMPLOYMENT, ENDORSEMENT], wanted: [EMPLOYMENT] },
		{ q: "endorsements", returned: [ENDORSEMENT], wanted: [ENDORSEMENT] },
		{ q: "Who endorses her and what do they say?", returned: [], wanted: [ENDORSEMENT] },
		{ q: "What is her name and headline?", returned: [], wanted: [IDENTITY] },
		{
			q: "Which mobile platforms has she built for?",
			returned: [],
			wanted: [PROJECT_1, PROJECT_2],
		},
		// Questions that name something the profile holds.
		{
			q: "Has the candidate shipped a React Native app?",
			returned: [PROJECT_1, PROJECT_2],
			wanted: [PROJECT_1, PROJECT_2],
		},
		{ q: "Did she work at Stripe?", returned: [EMPLOYMENT], wanted: [EMPLOYMENT] },
		{ q: "What was her title at Stripe?", returned: [EMPLOYMENT], wanted: [EMPLOYMENT] },
		{
			q: "Does she have backend or distributed systems experience?",
			returned: [IDENTITY],
			wanted: [IDENTITY],
		},
		{ q: "hiking GPS app", returned: [PROJECT_2, PROJECT_1], wanted: [PROJECT_2] },
		{ q: "financial reporting platform", returned: [EMPLOYMENT, PROJECT_1], wanted: [EMPLOYMENT] },
		{ q: "Has she worked with Expo?", returned: [EMPLOYMENT, PROJECT_1], wanted: [PROJECT_1] },
		{ q: "note-taking app", returned: [PROJECT_1, PROJECT_2], wanted: [PROJECT_1] },
		// Questions about something the profile does not hold.
		{ q: "Does the candidate know Kubernetes?", returned: [], wanted: [] },
		{
			q: "Is she a senior Rust engineer?",
			returned: [EMPLOYMENT, IDENTITY, PROJECT_1, PROJECT_2],
			wanted: [],
		},
	];

	// The floor. A number here gets worse only with a decision record that says why.
	const FLOOR = { found: 15, wanted: 20, unwanted: 9 };

	it("answers a table of ordinary questions exactly as documented", async () => {
		// WHY: the tool description and the README state the limits of keyword search. This table is
		// the measurement behind those sentences. A change of the matching rule changes it in the open.
		const visibleByType: Record<string, number> = {};
		for (const claim of defaultClaims.filter(
			({ visibility }) => visibility === "public" || visibility === "permissioned",
		)) {
			visibleByType[claim.type] = (visibleByType[claim.type] ?? 0) + 1;
		}
		let found = 0;
		let wanted = 0;
		let unwanted = 0;
		expect(QUESTIONS.length).toBeGreaterThan(0);
		for (const row of QUESTIONS) {
			const res = await callQuery(server, { information_needed: row.q }, token);
			expect(res.status, row.q).toBe(200);
			const got = ids(res);
			expect(got, row.q).toEqual(row.returned);
			const hits = row.wanted.filter((id) => got.includes(id)).length;
			found += hits;
			wanted += row.wanted.length;
			unwanted += got.length - hits;
			// An empty answer names the available claim types and the number of claims of each.
			expect(res.body.result.visible_claims_by_type, row.q).toEqual(
				got.length === 0 ? visibleByType : undefined,
			);
		}
		expect(wanted).toBe(FLOOR.wanted);
		expect(found).toBeGreaterThanOrEqual(FLOOR.found);
		expect(unwanted).toBeLessThanOrEqual(FLOOR.unwanted);
	});
});
