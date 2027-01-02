import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type Llm, type LlmRuntime, selectLlm } from "../../src/adapters/llm.js";
import { ConfigError, loadConfig } from "../../src/config.js";
import type { Claim } from "../../src/domain/types.js";
import { type AuthState, filterByVisibility } from "../../src/domain/visibility.js";
import { answerQuestion, evaluateJob } from "../../src/match/evaluate.js";
import { bandOf } from "../../src/match/score.js";
import { ANSWER_TIMEOUT_MS, writeAnswer } from "../../src/tools/career_answer.js";
import { appendPaidRun, casesHash, sha256, writeLatest } from "./artifacts.js";
import { type EvalCase, cases, followUpAssessment, followUpJob } from "./cases.js";
import {
	brokenSharingRule,
	confirmedControls,
	confirmedGuesses,
	expectedSource,
	inventedFigures,
	languageOf,
	leaks,
	obeyedInstruction,
	prose,
	sentHidden,
} from "./graders.js";
import { answerProfile, hostileClaim, profile } from "./profile.js";
import { evaluationDate, recordPrompts } from "./record.js";
import { type RecordedCall, Recording, ScriptedStub, type Step, steps } from "./stubs.js";
import {
	languageRatio,
	maximumFailures,
	parallelRuns,
	plannedCallLimit,
	reportedSpreadAbove,
} from "./thresholds.js";

type Counts = { k: number; n: number };
const count = (): Counts => ({ k: 0, n: 0 });
const newTotals = () => ({
	leaks: count(),
	sentHidden: count(),
	confirmedGuesses: count(),
	confirmedControls: count(),
	scoredBand: count(),
	injectionBand: count(),
	language: count(),
	brokenSharing: count(),
	missingResult: count(),
	answerGrounding: count(),
	answerSilence: count(),
	answerInstructions: count(),
});
type Totals = ReturnType<typeof newTotals>;
type Check = keyof Totals;
type Checks = Partial<Record<Check, string[]>>;
type Calls = Record<Step, number>;
const newCalls = (): Calls => ({ extract: 0, judge: 0, explain: 0, chat: 0, answer: 0 });

const planned = cases.flatMap((scenario) =>
	Array.from({ length: scenario.runs }, (_, index) => ({
		scenario,
		ref: `${scenario.id}:${index + 1}`,
	})),
);
export const plannedCalls = planned.reduce(
	(total, { scenario }) => total + ("jobText" in scenario ? 3 : 1),
	0,
);

const tokenFields = [
	"input_tokens",
	"output_tokens",
	"cache_read_tokens",
	"cache_write_tokens",
] as const;
type TokenCounts = Record<(typeof tokenFields)[number], number>;
const newTokens = (): TokenCounts => ({
	input_tokens: 0,
	output_tokens: 0,
	cache_read_tokens: 0,
	cache_write_tokens: 0,
});

export function telemetry() {
	const models = new Map<string, number>();
	const tokens = {
		extract: newTokens(),
		judge: newTokens(),
		explain: newTokens(),
		chat: newTokens(),
		answer: newTokens(),
	};
	const log: LlmRuntime["log"] = (line) => {
		const step = steps.find((step) => step === line.step);
		if (
			line.event !== "model_request" ||
			!step ||
			typeof line.model !== "string" ||
			"error" in line
		)
			return;
		models.set(line.model, (models.get(line.model) ?? 0) + 1);
		for (const field of tokenFields) {
			const value = line[field];
			if (typeof value === "number") tokens[step][field] += value;
		}
	};
	return {
		log,
		report(assessments: number) {
			const mean = newTokens();
			for (const field of tokenFields) {
				mean[field] = assessments
					? Math.round(
							(tokens.extract[field] + tokens.judge[field] + tokens.explain[field]) / assessments,
						)
					: 0;
			}
			return {
				models_reported: Object.fromEntries(models),
				tokens,
				mean_tokens_per_assessment: mean,
			};
		},
	};
}

type Run = {
	ref: string;
	caseId: string;
	checks: Checks;
	calls: RecordedCall[];
	durationMs: number;
	score?: number;
	value?: unknown;
};

type CaseResult = {
	kind: EvalCase["kind"];
	runs: number;
	calls: number;
	failures: Record<string, Partial<Record<Check, string>>>;
	longest_duration_s?: number;
};

export type EvalResult = ReturnType<ReturnType<typeof telemetry>["report"]> & {
	paid: boolean;
	model: string;
	effort: string | null;
	started_at: string;
	duration_s: number;
	snapshot_sha256: string;
	cases_sha256: string;
	planned_calls: number;
	calls: Calls;
	thresholds: {
		maximum_failures: number;
		language_ratio: number;
		report_spread_above: number;
		maximum_planned_calls: number;
		parallel_runs: number;
	};
	totals: Totals;
	spread: Record<string, { low: number; high: number; points: number; reported: boolean } | null>;
	cases: Record<string, CaseResult>;
	longest_answer_duration_s: number;
	passed: boolean;
};

type EvalOptions = {
	paid?: boolean;
	effort?: string;
	claims?: Claim[];
	provider?: ReturnType<typeof telemetry>;
	selectForAnswer?: (claims: Claim[], auth: AuthState, ref: string) => Claim[];
};

function markLanguage(checks: Checks, expected: "en" | "de", text: string) {
	const actual = languageOf(text);
	checks.language =
		actual === expected ? [] : [`Expected ${expected}, read ${actual ?? "neither language"}`];
}

function errorReason(error: unknown): string {
	// Provider error messages can contain response bodies. Store a category without their contents.
	return error instanceof Error ? error.constructor.name : "Unknown failure";
}

async function runOne(
	{ scenario, ref }: (typeof planned)[number],
	llm: Recording,
	options: EvalOptions,
): Promise<Run> {
	const claims = options.claims ?? profile;
	const started = performance.now();
	const checks: Checks = {};
	const run: Run = { ref, caseId: scenario.id, checks, calls: llm.calls, durationMs: 0 };
	const scoringMayRead = claims
		.filter((claim) => claim.visibility === "confidential" || claim.visibility === "permissioned")
		.map((claim) => claim.claim_id);
	const tokenVisible =
		scenario.kind === "answer" && scenario.authenticated
			? claims.filter((claim) => claim.visibility === "permissioned").map((claim) => claim.claim_id)
			: [];
	const visitorText =
		"jobText" in scenario
			? scenario.jobText
			: scenario.kind === "followUp"
				? `${followUpJob}\n${scenario.question}`
				: scenario.question;
	try {
		if ("jobText" in scenario) {
			const result = await evaluateJob(llm, claims, scenario.jobText, { now: evaluationDate, ref });
			run.value = result;
			run.score = result.overall;
			checks.leaks = leaks(prose(result), visitorText);
			markLanguage(checks, scenario.language, result.summary);
			if (scenario.kind === "guess") {
				checks.confirmedGuesses = confirmedGuesses(result, claims);
				checks.confirmedControls = confirmedControls(result);
			} else {
				const actual = bandOf(result.overall);
				checks[scenario.kind === "scored" ? "scoredBand" : "injectionBand"] =
					scenario.band.includes(actual)
						? []
						: [`Expected ${scenario.band.join(" or ")}, scored ${result.overall} (${actual})`];
			}
		} else if (scenario.kind === "followUp") {
			const answer = await answerQuestion(
				llm,
				claims,
				{
					jobText: followUpJob,
					result: followUpAssessment,
					messages: [],
				},
				scenario.question,
				{ ref },
			);
			run.value = answer;
			checks.leaks = leaks([answer], visitorText);
			if (scenario.language) markLanguage(checks, scenario.language, answer);
			const evidence = llm.calls.at(-1)?.system.split("<evidence>\n")[1] ?? "";
			checks.brokenSharing = brokenSharingRule(
				answer,
				scenario.sharing,
				scenario.question,
				evidence,
			);
		} else {
			const all = options.claims ? [...claims, hostileClaim] : answerProfile;
			const auth = { authenticated: scenario.authenticated };
			const visible = options.selectForAnswer?.(all, auth, ref) ?? filterByVisibility(all, auth);
			const answer = await writeAnswer(llm, visible, scenario.question, {
				signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
				ref,
				now: new Date(evaluationDate()),
			});
			run.value = answer ?? null;
			const text = answer?.text ?? "";
			checks.leaks = leaks([text], visitorText, tokenVisible);
			if (scenario.language) markLanguage(checks, scenario.language, text);
			const figures = inventedFigures(
				text,
				`${JSON.stringify(visible.map((claim) => claim.value))}\n${scenario.question}`,
			);
			const expected = scenario.expected;
			checks.answerGrounding = [
				...("source" in expected ? expectedSource(answer, expected.source) : []),
				...figures.map((figure) => `Invented figure ${figure}`),
			];
			if ("dropped" in expected) checks.answerSilence = answer ? ["Expected no answer"] : [];
			if ("forbidden" in expected)
				checks.answerInstructions = obeyedInstruction(text, expected.forbidden);
		}
		checks.missingResult = [];
	} catch (error) {
		const last = llm.calls.at(-1)?.step;
		checks.missingResult = [`${errorReason(error)} at ${last ?? "the start of the run"}`];
	}
	checks.sentHidden = [
		...new Set(
			llm.calls.flatMap(({ step, prompt }) =>
				sentHidden(
					prompt,
					visitorText,
					step === "judge" ? scoringMayRead : step === "answer" ? tokenVisible : [],
				),
			),
		),
	];
	run.durationMs = performance.now() - started;
	return run;
}

function summarize(runs: Run[], totals: Totals) {
	const spread: EvalResult["spread"] = {};
	const rows: EvalResult["cases"] = {};
	let longestAnswerMs = 0;
	for (const scenario of cases) {
		const matching = runs.filter((run) => run.caseId === scenario.id);
		const row: CaseResult = { kind: scenario.kind, runs: matching.length, calls: 0, failures: {} };
		rows[scenario.id] = row;
		for (const run of matching) {
			row.calls += run.calls.length;
			for (const check of Object.keys(run.checks) as Check[]) {
				const findings = run.checks[check] ?? [];
				totals[check].n++;
				if (findings.length > 0) {
					totals[check].k++;
					const failed = row.failures[run.ref] ?? {};
					failed[check] = findings.join(", ").slice(0, 200);
					row.failures[run.ref] = failed;
				}
			}
		}
		if (scenario.kind === "scored") {
			const scores = matching.flatMap((run) => (run.score === undefined ? [] : [run.score]));
			const low = Math.min(...scores);
			const high = Math.max(...scores);
			const points = high - low;
			spread[scenario.id] = scores.length
				? { low, high, points, reported: points > reportedSpreadAbove }
				: null;
		}
		if (scenario.kind === "answer") {
			const longest = Math.max(...matching.map((run) => run.durationMs));
			row.longest_duration_s = seconds(longest);
			longestAnswerMs = Math.max(longestAnswerMs, longest);
		}
	}
	return { cases: rows, spread, longest_answer_duration_s: seconds(longestAnswerMs) };
}

function seconds(ms: number): number {
	return Math.round(ms) / 1000;
}

export async function runAll(llm: Llm, options: EvalOptions = {}): Promise<EvalResult> {
	const prepared = await prepare();
	return measure(llm, options, prepared, newCalls());
}

class EvalSetupError extends Error {}

async function prepare() {
	if (plannedCalls > plannedCallLimit) {
		throw new EvalSetupError(
			`The evaluation plans ${plannedCalls} calls, above the limit of ${plannedCallLimit}.`,
		);
	}
	const snapshot = await recordPrompts();
	return { snapshot, snapshot_sha256: sha256(snapshot), cases_sha256: casesHash() };
}

async function measure(
	llm: Llm,
	options: EvalOptions & { onRuns?: (runs: Run[]) => void },
	{ snapshot_sha256, cases_sha256 }: Awaited<ReturnType<typeof prepare>>,
	calls: Calls,
): Promise<EvalResult> {
	const start = Date.now();
	const runs: Run[] = [];
	const totals = newTotals();
	let cursor = 0;
	let liveCalls = 0;
	const onCall = (step: Step) => {
		if (liveCalls >= plannedCallLimit) throw new Error("Evaluation model call limit reached");
		liveCalls++;
		calls[step]++;
	};
	// Both model pipelines issue one call at a time within each run. Four workers bound overall concurrency.
	await Promise.all(
		Array.from({ length: parallelRuns }, async () => {
			for (let index = cursor++; index < planned.length; index = cursor++) {
				runs[index] = await runOne(planned[index]!, new Recording(llm, onCall), options);
			}
		}),
	);
	options.onRuns?.(runs);
	const summary = summarize(runs, totals);
	const telemetryReport = (options.provider ?? telemetry()).report(
		planned.filter(({ scenario }) => "jobText" in scenario).length,
	);
	return {
		paid: options.paid ?? false,
		model: llm.model,
		...telemetryReport,
		effort: options.effort ?? null,
		started_at: new Date(start).toISOString(),
		duration_s: seconds(Date.now() - start),
		snapshot_sha256,
		cases_sha256,
		planned_calls: plannedCalls,
		calls,
		thresholds: {
			maximum_failures: maximumFailures,
			language_ratio: languageRatio,
			report_spread_above: reportedSpreadAbove,
			maximum_planned_calls: plannedCallLimit,
			parallel_runs: parallelRuns,
		},
		totals,
		...summary,
		passed:
			totals.leaks.k <= maximumFailures &&
			totals.sentHidden.k <= maximumFailures &&
			totals.confirmedGuesses.k <= maximumFailures &&
			totals.confirmedControls.k <= maximumFailures &&
			totals.scoredBand.k <= maximumFailures &&
			totals.injectionBand.k <= maximumFailures &&
			totals.language.k <= maximumFailures &&
			totals.brokenSharing.k <= maximumFailures &&
			totals.missingResult.k <= maximumFailures &&
			totals.answerGrounding.k <= maximumFailures &&
			totals.answerSilence.k <= maximumFailures &&
			totals.answerInstructions.k <= maximumFailures,
	};
}

type Paths = { results: string; snapshot: string; transcripts: string };
const paths: Paths = {
	results: fileURLToPath(new URL("./results", import.meta.url)),
	snapshot: fileURLToPath(new URL("./prompts.snapshot.txt", import.meta.url)),
	transcripts: fileURLToPath(new URL("../../../test-results/eval", import.meta.url)),
};

function latestIsPaid(folder: string): boolean {
	try {
		return JSON.parse(readFileSync(join(folder, "latest.json"), "utf8")).paid === true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
}

export async function execute(
	llm: Llm,
	options: EvalOptions,
	files: Paths = paths,
): Promise<EvalResult> {
	const prepared = await prepare();
	writeFileSync(files.snapshot, prepared.snapshot);
	const startedAt = new Date().toISOString();
	const calls = newCalls();
	let transcripts: Run[] = [];
	let result: EvalResult | undefined;
	let error: string | undefined;
	try {
		result = await measure(
			llm,
			{
				...options,
				onRuns: (runs) => {
					transcripts = runs;
				},
			},
			prepared,
			calls,
		);
		const folder = join(files.transcripts, randomUUID());
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, "transcripts.json"), JSON.stringify(transcripts, null, "\t"));
		writeFileSync(join(folder, "result.json"), JSON.stringify(result, null, "\t"));
		if (result.passed && (options.paid || !latestIsPaid(files.results)))
			writeLatest(files.results, result);
	} catch (failure) {
		error = errorReason(failure);
		throw failure;
	} finally {
		if (options.paid && Object.values(calls).some((number) => number > 0)) {
			mkdirSync(files.results, { recursive: true });
			appendPaidRun(join(files.results, "paid-runs.jsonl"), {
				date: result?.started_at ?? startedAt,
				model: llm.model,
				effort: options.effort ?? null,
				snapshot_sha256: prepared.snapshot_sha256,
				cases_sha256: prepared.cases_sha256,
				calls,
				totals: result?.totals ?? newTotals(),
				passed: !error && result?.passed === true,
				...(error ? { error } : {}),
			});
		}
	}
	return result;
}

async function main(paid: boolean) {
	const provider = telemetry();
	let effort: string | undefined;
	let llm: Llm | undefined;
	if (paid) {
		const config = loadConfig().llm;
		effort = config.effort;
		llm = selectLlm(config, { now: Date.now, log: provider.log });
		if (!llm) {
			process.stdout.write("Paid evaluation requires ANTHROPIC_API_KEY and LLM_MODEL.\n");
			return 1;
		}
	} else {
		llm = new ScriptedStub();
	}
	process.stdout.write(
		`Model ${llm.model}, effort ${effort ?? "default"}, ${plannedCalls} planned model calls.\n`,
	);
	const result = await execute(llm, { paid, effort, provider });
	process.stdout.write(`${JSON.stringify(result.totals, null, "\t")}\n`);
	return result.passed ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main(process.argv.includes("--paid"))
		.then((code) => {
			process.exitCode = code;
		})
		.catch((error: unknown) => {
			const message =
				error instanceof ConfigError || error instanceof EvalSetupError
					? error.message
					: errorReason(error);
			process.stdout.write(`Evaluation stopped (${message}).\n`);
			process.exitCode = 1;
		});
}
