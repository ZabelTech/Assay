// Probe for the payload hash (planning only). Shows today's order for integer-like keys and the
// known answer a fixed serialiser must give. Run inside a copy of the tree with vitest.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalizeForHash } from "../../src/verification/endorser.js";

function jcs(v: unknown): string {
	if (v === null || typeof v !== "object") return JSON.stringify(v);
	if (Array.isArray(v)) return `[${v.map(jcs).join(",")}]`;
	const o = v as Record<string, unknown>;
	return `{${Object.keys(o)
		.sort()
		.map((k) => `${JSON.stringify(k)}:${jcs(o[k])}`)
		.join(",")}}`;
}
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

describe("payload hash probe", () => {
	it("prints today's result and the known answers", () => {
		const sample = { "10": "x", "2": "y", a: 1 };
		const expectedText = '{"10":"x","2":"y","a":1}';
		expect(jcs(sample)).toBe(expectedText);
		const ordinary = { summary: "s", endorser_name: "n", nested: { b: [1, { z: null, y: true }], a: "ä" } };
		console.log(
			JSON.stringify({
				sample_known_answer: sha(expectedText),
				sample_today: canonicalizeForHash(sample),
				sample_equal_today: canonicalizeForHash(sample) === sha(expectedText),
				ordinary_equal_today: canonicalizeForHash(ordinary) === sha(jcs(ordinary)),
				todays_text_hash: sha('{"2":"y","10":"x","a":1}'),
			}),
		);
	});
});
