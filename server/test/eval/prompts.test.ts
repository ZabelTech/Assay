import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { type PaidRun, casesHash, readPaidRuns, sha256 } from "./artifacts.js";
import { recordPrompts } from "./record.js";
import type { EvalResult } from "./run.js";

const file = (name: string) => new URL(name, import.meta.url);
const snapshot = () => readFileSync(file("./prompts.snapshot.txt"), "utf8");
const latest = (): EvalResult => JSON.parse(readFileSync(file("./results/latest.json"), "utf8"));
const log = () => readPaidRuns(file("./results/paid-runs.jsonl"));
const remedy = () =>
	latest().paid
		? "The prompts or evaluation cases changed after the paid result. Renew it with npm run eval:paid."
		: "The prompts or evaluation cases changed. Renew the stub result with npm run eval.";

function checkCasesHistory(rows: PaidRun[], decisions: string[]) {
	for (const [index, row] of rows.entries()) {
		const before = rows[index - 1];
		if (before && before.cases_sha256 !== row.cases_sha256) {
			expect(
				decisions.some((record) => record.includes(row.cases_sha256)),
				`Record the reason in docs/decisions/ for changing the evaluation cases to ${row.cases_sha256}.`,
			).toBe(true);
		}
	}
}

describe("prompts and schemas used for the committed evaluation", () => {
	it("match the committed snapshot", async () => {
		expect(await recordPrompts(), remedy()).toBe(snapshot());
	});

	it.each([1, 400])("match the snapshot with the system date moved by %i days", async (days) => {
		const date = new Date();
		date.setUTCDate(date.getUTCDate() + days);
		vi.useFakeTimers({ toFake: ["Date"] });
		try {
			vi.setSystemTime(date);
			expect(await recordPrompts(), remedy()).toBe(snapshot());
		} finally {
			vi.useRealTimers();
		}
	});

	it("match the hashes of the snapshot and the cases in a passing result", () => {
		const result = latest();
		expect(result.snapshot_sha256, remedy()).toBe(sha256(snapshot()));
		expect(result.cases_sha256, remedy()).toBe(casesHash());
		expect(result.passed, "The committed evaluation must have passed.").toBe(true);
	});

	it("agree with the last passing run in the paid log", () => {
		const result = latest();
		const passed = log()
			.filter((row) => row.passed)
			.at(-1);
		if (result.paid) {
			expect(passed, "The committed paid result must come from the last passing paid run.").toEqual(
				{
					date: result.started_at,
					model: result.model,
					effort: result.effort,
					snapshot_sha256: result.snapshot_sha256,
					cases_sha256: result.cases_sha256,
					calls: result.calls,
					totals: result.totals,
					passed: true,
				},
			);
		} else {
			expect(passed, "A passing paid run must be committed as the latest result.").toBeUndefined();
		}
	});

	it("have a written reason for each change of cases hash between paid runs", () => {
		const dir = file("../../../docs/decisions/");
		const decisions = readdirSync(dir)
			.filter((name) => name.endsWith(".md") && name !== "README.md")
			.map((name) => readFileSync(new URL(name, dir), "utf8"));
		const rows = log();
		checkCasesHistory(rows, decisions);
		expect(rows.every((row) => /^[a-f0-9]{64}$/.test(row.cases_sha256))).toBe(true);
	});

	it("requires a decision record when consecutive paid runs use different cases", () => {
		const folder = mkdtempSync(join(tmpdir(), "assay-eval-log-"));
		try {
			const path = join(folder, "runs.jsonl");
			const { started_at, model, effort, snapshot_sha256, calls, totals } = latest();
			const oldHash = sha256("old");
			const newHash = sha256("new");
			const before: PaidRun = {
				date: started_at,
				model,
				effort,
				snapshot_sha256,
				calls,
				totals,
				cases_sha256: oldHash,
				passed: false,
			};
			const after: PaidRun = { ...before, cases_sha256: newHash };
			writeFileSync(path, `${JSON.stringify(before)}\n${JSON.stringify(after)}\n`);
			const rows = readPaidRuns(path);
			expect(() => checkCasesHistory(rows, [])).toThrow(newHash);
			expect(() =>
				checkCasesHistory(rows, [
					`The case changed because its question was ambiguous. ${newHash}`,
				]),
			).not.toThrow();
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
});
