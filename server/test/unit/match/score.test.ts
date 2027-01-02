// The numbers the page publishes. WHY: the page tells visitors "must-haves count twice, partly met
// counts half" and names 66 and 33 as the edges of the tone. A changed weight or edge would make the
// page untrue and move every published score, so each one is pinned here.
import { describe, expect, it } from "vitest";
import {
	type JudgedRequirement,
	NEUTRAL_FROM,
	PITCH_ABOVE,
	type Verdict,
	bandOf,
	scoreOf,
} from "../../../src/match/score.js";

const req = (priority: "must" | "nice", verdict: Verdict): JudgedRequirement => ({
	id: "r",
	text: "x",
	category: "skills",
	priority,
	verdict,
	claim_ids: [],
});
const mix = (...parts: [number, "must" | "nice", Verdict][]) =>
	parts.flatMap(([n, priority, verdict]) =>
		Array.from({ length: n }, () => req(priority, verdict)),
	);

describe("scoreOf", () => {
	it.each([
		["nothing to score", [], null],
		["met alone", mix([1, "must", "met"]), 100],
		["partly met alone counts half", mix([1, "must", "partial"]), 50],
		["not shown alone", mix([1, "must", "no_evidence"]), 0],
		["a conflict counts like not shown", mix([1, "must", "conflict"]), 0],
		["a must-have counts twice", mix([1, "must", "met"], [1, "nice", "no_evidence"]), 74],
		["a nice-to-have counts once", mix([1, "nice", "met"], [1, "must", "no_evidence"]), 26],
		["half of the weight stays 50", mix([1, "must", "met"], [2, "nice", "no_evidence"]), 50],
		// Documented behaviour, not an endorsement: one conflict among ten met must-haves still pitches.
		["ten met and one conflict", mix([10, "must", "met"], [1, "must", "conflict"]), 98],
		["edge 32", mix([1, "must", "no_evidence"], [1, "nice", "met"], [1, "nice", "partial"]), 32],
		["edge 33", mix([4, "must", "partial"], [2, "must", "no_evidence"], [1, "nice", "met"]), 33],
		["edge 66", mix([1, "must", "met"], [3, "must", "partial"], [1, "nice", "partial"]), 66],
		["edge 67", mix([1, "must", "met"], [5, "must", "partial"], [1, "nice", "met"]), 67],
	] as const)("%s", (_name, requirements, expected) => {
		expect(scoreOf([...requirements])).toBe(expected);
	});
});

describe("tone bands", () => {
	it("pitch above 66, neutral from 33 to 66, a clear no below 33", () => {
		expect([PITCH_ABOVE, NEUTRAL_FROM]).toEqual([66, 33]);
		expect([0, 32, 33, 34, 65, 66, 67, 100].map(bandOf)).toEqual([
			"no",
			"no",
			"neutral",
			"neutral",
			"neutral",
			"neutral",
			"pitch",
			"pitch",
		]);
	});
});
