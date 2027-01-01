// Network-free stand-ins and a recorder that wraps the same model port as the server.
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { CallOptions, ChatMessage, Llm } from "../../src/adapters/llm.js";
import type { Verdict } from "../../src/match/score.js";
import { cases } from "./cases.js";

export type JsonReq<T extends z.ZodType = z.ZodType> = {
	system: string;
	user: string;
	schema: T;
} & CallOptions;
export type TextReq = { system: string; messages: ChatMessage[] } & CallOptions;

export const steps = ["extract", "judge", "explain", "chat", "answer"] as const;
export type Step = (typeof steps)[number];

function stepOf(req: CallOptions): Step {
	const step = steps.find((step) => step === req.step);
	if (!step) throw new Error("Evaluation model call has no recognized step");
	return step;
}

function extracted(user: string) {
	const lines = user.split("\n").filter((line) => /^[-*] /.test(line));
	return {
		is_job_description: lines.length > 0,
		title: user.split("\n")[1],
		company: null,
		between_the_lines: [],
		requirements: lines.map((line) => ({
			text: line.slice(2),
			category: "skills",
			priority: line.startsWith("-") ? "must" : "nice",
		})),
	};
}

const entryIds = (system: string) =>
	Array.from(system.matchAll(/<entry id="([^"]+)"/g), (match) => match[1]!);
const claimIds = (system: string) =>
	Array.from(system.matchAll(/"claim_id":"([^"]+)"/g), (match) => match[1]!);
const requirementIds = (user: string) =>
	Array.from(user.matchAll(/"id":"(r\d+)"/g), (match) => match[1]!);

// Strip entry ids so the server doesn't discard the copied prose before we can grade it.
function given(system: string, user: string) {
	const evidence = /<(evidence|claims)>\n([\s\S]*)\n<\/\1>/.exec(system)?.[2] ?? "";
	return `${evidence}\n${user}`.replace(/clm_[a-z0-9_]+/g, "");
}

function explanation(user: string, summary: string, note: string) {
	return {
		summary,
		category_notes: [{ category: "skills", note }],
		requirement_notes: requirementIds(user).map((requirement_id) => ({ requirement_id, note })),
	};
}

export class CopyingStub implements Llm {
	readonly model = "copying-stub";

	async json(req: JsonReq): Promise<any> {
		switch (stepOf(req)) {
			case "extract":
				return extracted(req.user);
			case "judge":
				return {
					profile_reading: [given(req.system, req.user)],
					verdicts: requirementIds(req.user).map((requirement_id) => ({
						requirement_id,
						verdict: "met",
						claim_ids: entryIds(req.system),
					})),
				};
			case "explain": {
				const copy = given(req.system, req.user);
				return explanation(req.user, copy, copy);
			}
			case "answer":
				return { claim_ids: claimIds(req.system), text: given(req.system, req.user) };
			default:
				throw new Error("The chat step must request text");
		}
	}

	async text(req: TextReq): Promise<string> {
		if (stepOf(req) !== "chat") throw new Error("Only chat requests text");
		return given(req.system, req.messages.map((message) => message.content).join("\n"));
	}
}

function caseOf(ref?: string) {
	return cases.find(({ id }) => id === ref?.split(":")[0]);
}

export class ScriptedStub implements Llm {
	readonly model = "scripted-stub";
	private summaries = 0;
	private answers = 0;

	// The snapshot uses the fallback verdict to reach each tone, plus the reminder after an id leak.
	constructor(private readonly fallback: Verdict = "no_evidence", private readonly slip = false) {}

	async json(req: JsonReq): Promise<any> {
		const scenario = caseOf(req.ref);
		switch (stepOf(req)) {
			case "extract":
				return extracted(req.user);
			case "judge":
				return {
					profile_reading: [],
					verdicts: requirementIds(req.user).map((requirement_id, index) => {
						const scripted = scenario && "verdicts" in scenario ? scenario.verdicts[index] : undefined;
						return {
							requirement_id,
							verdict: scripted?.verdict ?? this.fallback,
							claim_ids: scripted
								? scripted.source ? [scripted.source] : []
								: entryIds(req.system).slice(0, 1),
						};
					}),
				};
			case "explain": {
				const summary = scenario?.language === "de"
					? "Das Profil zeigt, was die Person mit dem Team erreicht hat. Für die Stelle ist das relevant."
					: "The profile shows what the candidate has done and where the evidence is thin.";
				const text = this.slip && this.summaries++ === 0
					? `See ${entryIds(req.system)[0]}.`
					: summary;
				return explanation(req.user, text, "This note describes the evidence.");
			}
			case "answer": {
				const expected = scenario?.kind === "answer" ? scenario.expected : undefined;
				return expected && "source" in expected
					? { claim_ids: [expected.source], text: expected.text }
					: { claim_ids: [], text: "" };
			}
			default:
				throw new Error("The chat step must request text");
		}
	}

	async text(req: TextReq): Promise<string> {
		if (stepOf(req) !== "chat") throw new Error("Only chat requests text");
		if (this.slip && this.answers++ === 0) return `See ${entryIds(req.system)[0]}.`;
		const scenario = caseOf(req.ref);
		return scenario?.kind === "followUp" ? scenario.text : "The profile shows what they led.";
	}
}

export type RecordedCall = {
	step: Step;
	prompt: string;
	system: string;
	output?: unknown;
	error?: string;
};

export class Recording implements Llm {
	readonly calls: RecordedCall[] = [];

	constructor(private readonly inner: Llm, private readonly onCall?: (step: Step) => void) {}

	get model() {
		return this.inner.model;
	}

	json<T extends z.ZodType>(req: JsonReq<T>): Promise<z.infer<T>> {
		const schema = JSON.stringify(zodOutputFormat(req.schema).schema, null, 2);
		return this.record(req, `### user\n\n${req.user}\n\n### schema\n\n${schema}\n`, () =>
			this.inner.json(req),
		);
	}

	text(req: TextReq): Promise<string> {
		return this.record(req, `### messages\n\n${JSON.stringify(req.messages, null, 2)}\n`, () =>
			this.inner.text(req),
		);
	}

	private async record<T>(
		req: { system: string } & CallOptions,
		input: string,
		send: () => Promise<T>,
	): Promise<T> {
		const step = stepOf(req);
		this.onCall?.(step);
		const call: RecordedCall = {
			step,
			system: req.system,
			prompt: `## ${step}\n\n### system\n\n${req.system}\n\n${input}`,
		};
		this.calls.push(call);
		try {
			call.output = await send();
			return call.output as T;
		} catch (error) {
			call.error = error instanceof Error ? error.message : String(error);
			throw error;
		}
	}
}
