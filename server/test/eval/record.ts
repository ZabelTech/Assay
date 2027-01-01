// Snapshot the actual system text, user input, and provider schema with a fixed date.
import { filterByVisibility } from "../../src/domain/visibility.js";
import { answerQuestion, evaluateJob } from "../../src/match/evaluate.js";
import { ANSWER_TIMEOUT_MS, writeAnswer } from "../../src/tools/career_answer.js";
import { answerProfile, profile } from "./profile.js";
import { Recording, ScriptedStub } from "./stubs.js";

const JOB = [
	"Staff Engineer",
	"- Go in production",
	"- Has led a team",
	"* Experience with payments",
].join("\n");
export const evaluationDate = () => Date.UTC(2030, 0, 15, 12);

export async function recordPrompts(): Promise<string> {
	const calls = new Set<string>();
	// The first run triggers the reminder on both writing steps, then the other tones are captured.
	for (const [verdict, slip] of [
		["met", true],
		["partial", false],
		["no_evidence", false],
	] as const) {
		const llm = new Recording(new ScriptedStub(verdict, slip));
		const result = await evaluateJob(llm, profile, JOB, { now: evaluationDate });
		await answerQuestion(
			llm,
			profile,
			{ jobText: JOB, result, messages: [] },
			"What did they lead?",
		);
		for (const call of llm.calls) calls.add(call.prompt);
	}
	const llm = new Recording(new ScriptedStub());
	for (const authenticated of [false, true]) {
		await writeAnswer(
			llm,
			filterByVisibility(answerProfile, { authenticated }),
			"What work can the candidate describe?",
			{
				now: new Date(evaluationDate()),
				signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
				ref: "snapshot",
			},
		);
	}
	for (const call of llm.calls) calls.add(call.prompt);
	return [...calls].join("\n");
}
