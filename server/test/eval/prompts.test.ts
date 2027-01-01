// The gate. WHY: the committed evaluation result says how a real model behaved with certain prompts.
// If a prompt or an output schema changes, that result no longer describes the code.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { recordPrompts } from "./record.js";

const file = (name: string) => new URL(name, import.meta.url);

describe("prompts of the recruiter page", () => {
	it("are the ones in the committed snapshot", async () => {
		expect(await recordPrompts()).toBe(readFileSync(file("./prompts.snapshot.txt"), "utf8"));
	});

	it("are the ones the committed evaluation result was measured with", () => {
		const result = JSON.parse(readFileSync(file("./results/latest.json"), "utf8"));
		const sha256 = createHash("sha256")
			.update(readFileSync(file("./prompts.snapshot.txt")))
			.digest("hex");
		expect(result.snapshot_sha256).toBe(sha256);
		expect(result.passed).toBe(true);
	});

	it("agree with the log of paid runs", () => {
		// WHY: a passed run says little if nobody can see how many runs came before it.
		const result = JSON.parse(readFileSync(file("./results/latest.json"), "utf8"));
		const passed = readFileSync(file("./results/paid-runs.jsonl"), "utf8")
			.split("\n")
			.filter((line) => line !== "")
			.map((line) => JSON.parse(line))
			.filter((run) => run.passed);
		expect(passed.at(-1)?.date ?? null).toBe(result.paid ? result.started_at : null);
	});
});
