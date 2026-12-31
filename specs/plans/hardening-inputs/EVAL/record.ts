// Every text and output schema that the recruiter page can send to a model, as one text.
// The gate compares this text with the committed snapshot, and the result file of an evaluation run
// stores the hash of that snapshot: a prompt that changed has not been measured.
import { answerQuestion, evaluateJob } from "../../src/match/evaluate.js";
import { profile } from "./profile.js";
import { Recording, ScriptedStub } from "./stubs.js";

const JOB = [
	"Staff Engineer",
	"- Go in production",
	"- Has led a team",
	"* Experience with payments",
].join("\n");
// A fixed day: the scoring call is told today's date.
const NOW = () => Date.UTC(2030, 0, 15, 12);

export async function recordPrompts(): Promise<string> {
	// Each distinct call once: the extract and scoring calls are the same in every run.
	const calls = new Set<string>();
	// One run per tone: 100, 50 and 0 points. The first run also slips, so that the reminders of the
	// second attempts are recorded.
	for (const [verdict, slip] of [
		["met", true],
		["partial", false],
		["no_evidence", false],
	] as const) {
		const llm = new Recording(new ScriptedStub(verdict, slip));
		const result = await evaluateJob(llm, profile, JOB, { now: NOW });
		await answerQuestion(
			llm,
			profile,
			{ jobText: JOB, result, messages: [] },
			"What did they lead?",
		);
		for (const call of llm.calls) calls.add(call);
	}
	return [...calls].join("\n");
}
