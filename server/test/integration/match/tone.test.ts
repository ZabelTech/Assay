// The tone of the text follows the score, and the page says so in the same numbers.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import { NEUTRAL_FROM, PITCH_ABOVE, type Verdict } from "../../../src/match/score.js";
import { JOB, finished, submit } from "../../helpers/match.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";
import { StubLlm, type StubRequirement } from "../../helpers/stub_llm.js";

const achievement = (id: string, subject: string): Claim => ({
	claim_id: id,
	subject,
	type: "narrative",
	value: { text: `Achievement ${id}`, scope: "personal achievement" },
	attestation: { level: "self_attested" },
	visibility: "public",
	created_at: "2024-01-01T00:00:00Z",
	updated_at: "2024-01-01T00:00:00Z",
});
const mix = (...parts: [number, "must" | "nice", Verdict][]): StubRequirement[] =>
	parts.flatMap(([n, priority, verdict]) =>
		Array.from({ length: n }, () => ({
			text: "x",
			category: "skills",
			priority,
			verdict,
			claim_ids: ["clm_a"],
		})),
	);

const OLD_PREVIEW = "750053bd2bb9715645e4110e3543caac9020869f65ec506e2879540a6cd017ca";

let server: TestServer | undefined;
afterEach(() => {
	server?.close();
	server = undefined;
});

describe("tone at the edges", () => {
	it.each([
		[
			32,
			"a clear no",
			false,
			mix([1, "must", "no_evidence"], [1, "nice", "met"], [1, "nice", "partial"]),
		],
		[
			33,
			"neutral",
			false,
			mix([4, "must", "partial"], [2, "must", "no_evidence"], [1, "nice", "met"]),
		],
		[66, "neutral", false, mix([1, "must", "met"], [3, "must", "partial"], [1, "nice", "partial"])],
		[67, "a pitch", true, mix([1, "must", "met"], [5, "must", "partial"], [1, "nice", "met"])],
	] as const)("%i points: %s", async (overall, tone, achievements, requirements) => {
		// WHY: one point decides whether the text argues for the candidate. Page and README name these edges.
		const llm = new StubLlm([...requirements]);
		server = await buildTestServer({ llm, subjectVerified: true });
		server.claims.insert(achievement("clm_a", server.subject));
		server.claims.insert(achievement("clm_b", server.subject));
		const submission = await submit(server, { text: JOB });
		expect(submission.status).toBe(202);
		const { id } = (await submission.json()) as { id: string };
		const match = await finished(server, id);
		expect(match.status).toBe("done");
		expect(match.result.overall).toBe(overall);
		expect(llm.prompts.explain[0]).toContain(`Tone: ${tone}.`);
		expect(llm.prompts.explain[0]!.includes("this is mandatory")).toBe(achievements);
		const answer = await server.rawFetch(`/api/match/${id}/questions`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ question: "Would it work out?" }),
		});
		expect(answer.status).toBe(200);
		expect(llm.prompts.chat[0]).toContain(`Tone: ${tone}.`);
	});
});

describe("what the page tells the visitor", () => {
	const web = (file: string) =>
		readFileSync(new URL(`../../../../web/${file}`, import.meta.url), "utf8");

	it("states the tone rule with the numbers the code uses", async () => {
		server = await buildTestServer({ subjectVerified: true });
		const response = await server.rawFetch("/");
		expect(response.status).toBe(200);
		const page = await response.text();
		const rule = /<p[^>]*id="tone-rule"[^>]*>([^<]+)<\/p>/.exec(page)?.[1] ?? "";
		expect(rule).toMatch(/tone/i);
		expect(new Set(rule.match(/\d+/g)?.map(Number))).toEqual(new Set([NEUTRAL_FROM, PITCH_ABOVE]));
	});

	it("colours scores by the same two numbers", () => {
		const level =
			/const level = \(score\) => \(score > (\d+) \? "high" : score >= (\d+) \? "mid" : "low"\);/.exec(
				web("app.js"),
			);
		expect(level?.slice(1).map(Number)).toEqual([PITCH_ABOVE, NEUTRAL_FROM]);
	});

	it("no longer promises a text without spin", () => {
		expect(web("index.html")).not.toMatch(/spin/i);
	});

	it("serves the updated preview at the advertised size", async () => {
		// A picture cannot be searched for text, so the image that showed the line `"spin": null` is
		// named by its hash. The owner confirms the new one by eye.
		server = await buildTestServer({ subjectVerified: true });
		const response = await server.rawFetch("/og.png");
		expect(response.status).toBe(200);
		const png = Buffer.from(await response.arrayBuffer());
		expect(createHash("sha256").update(png).digest("hex")).not.toBe(OLD_PREVIEW);
		// Width and height as the page's link-preview tags state them.
		expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 627]);
		expect(web("index.html")).toContain('<meta property="og:image:width" content="1200">');
		expect(web("index.html")).toContain('<meta property="og:image:height" content="627">');
	});
});
