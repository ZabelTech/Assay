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

type Step = "extract" | "judge" | "explain" | "chat" | "answer";

// What a call was told besides its texts. `kind` is what the stub saw, `step` what the caller named.
export interface StubCall {
	kind: Step;
	step?: string;
	ref?: string;
	signal?: AbortSignal;
}

export class StubLlm implements Llm {
	readonly model = "stub-model";
	readonly calls: StubCall[] = [];
	// This step gives no answer until its signal ends it, like a model that hangs.
	hangs?: Step;
	readonly prompts = {
		extract: [] as string[],
		judge: [] as string[],
		explain: [] as string[],
		chat: [] as string[],
		answer: [] as string[],
	};
	careerAnswer: (signal?: AbortSignal) => unknown = () => ({ claim_ids: [], text: "" });
	summary = "A solid fit.";
	note = "Has done that before.";
	betweenTheLines: (StubRequirement & { clue: string })[] = [];
	profileReading: string[] = [];
	answers: string[] = ["An answer."];
	isJob = true;
	title = "Staff Engineer";

	constructor(public requirements: StubRequirement[] = []) {}

	private async enter(kind: Step, { step, ref, signal }: Omit<StubCall, "kind">): Promise<void> {
		this.calls.push({ kind, step, ref, signal });
		if (this.hangs !== kind) return;
		await new Promise((_, reject) => {
			signal?.addEventListener("abort", () => reject(signal.reason));
		});
	}

	async json(req: { system: string; user: string } & Omit<StubCall, "kind">): Promise<any> {
		const seen = `${req.system}\n${req.user}`;
		if (req.step === "answer") {
			this.prompts.answer.push(seen);
			await this.enter("answer", req);
			return this.careerAnswer(req.signal);
		}
		if (req.system.startsWith("Extract")) {
			this.prompts.extract.push(seen);
			await this.enter("extract", req);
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
			await this.enter("judge", req);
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
		await this.enter("explain", req);
		return {
			summary: this.summary,
			category_notes: [],
			requirement_notes: [{ requirement_id: "r1", note: this.note }],
		};
	}

	async text(
		req: { system: string; messages: ChatMessage[] } & Omit<StubCall, "kind">,
	): Promise<string> {
		this.prompts.chat.push(`${req.system}\n${JSON.stringify(req.messages)}`);
		await this.enter("chat", req);
		return this.answers.length > 1 ? this.answers.shift()! : this.answers[0]!;
	}
}
