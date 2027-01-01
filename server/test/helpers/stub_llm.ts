// Scripted Llm that records every prompt, so tests can assert what each call was allowed to see.
import type { ChatMessage, Llm } from "../../src/adapters/llm.js";
import type { Verdict } from "../../src/match/score.js";

export interface StubRequirement {
	text: string;
	category: string;
	priority: "must" | "nice";
	verdict: Verdict;
	claim_ids: string[];
}

export class StubLlm implements Llm {
	readonly prompts = {
		extract: [] as string[],
		judge: [] as string[],
		explain: [] as string[],
		chat: [] as string[],
	};
	summary = "A solid fit.";
	note = "Has done that before.";
	betweenTheLines: (StubRequirement & { clue: string })[] = [];
	profileReading: string[] = [];
	answers: string[] = ["An answer."];
	isJob = true;
	title = "Staff Engineer";

	constructor(public requirements: StubRequirement[] = []) {}

	async json(req: { system: string; user: string }): Promise<any> {
		const seen = `${req.system}\n${req.user}`;
		if (req.system.startsWith("Extract")) {
			this.prompts.extract.push(seen);
			return {
				is_job_description: this.isJob,
				title: this.title,
				company: "Acme",
				language: "English",
				between_the_lines: this.betweenTheLines.map(({ verdict, claim_ids, ...r }) => r),
				requirements: this.requirements.map(({ text, category, priority }) => ({
					text,
					category,
					priority,
				})),
			};
		}
		if (req.system.startsWith("Judge")) {
			this.prompts.judge.push(seen);
			return {
				profile_reading: this.profileReading,
				verdicts: [...this.requirements, ...this.betweenTheLines].map(
					({ verdict, claim_ids }, i) => ({
						requirement_id: `r${i + 1}`,
						verdict,
						claim_ids,
					}),
				),
			};
		}
		this.prompts.explain.push(seen);
		return {
			summary: this.summary,
			category_notes: [],
			requirement_notes: [{ requirement_id: "r1", note: this.note }],
		};
	}

	async text(req: { system: string; messages: ChatMessage[] }): Promise<string> {
		this.prompts.chat.push(`${req.system}\n${JSON.stringify(req.messages)}`);
		return this.answers.length > 1 ? this.answers.shift()! : this.answers[0]!;
	}
}
