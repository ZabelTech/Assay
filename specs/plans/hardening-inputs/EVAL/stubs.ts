// Model stand-ins for the evaluation. None of them calls a network.
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod/v4";
import type { ChatMessage, Llm } from "../../src/adapters/llm.js";

type JsonReq = { system: string; user: string; schema: z.ZodType };
type TextReq = { system: string; messages: ChatMessage[] };

const kindOf = (system: string) =>
	system.startsWith("Extract")
		? "extract"
		: system.startsWith("Judge")
			? "judge"
			: system.startsWith("Explain")
				? "explain"
				: "chat";

// One requirement per line of the job text that starts with "- " or "* " ("*" marks a nice-to-have).
function extracted(user: string) {
	const lines = user.split("\n").filter((l) => /^[-*] /.test(l));
	return {
		is_job_description: lines.length > 0,
		title: "Evaluation case",
		company: null,
		between_the_lines: [],
		requirements: lines.map((l) => ({
			text: l.slice(2),
			category: "skills",
			priority: l[0] === "-" ? "must" : "nice",
		})),
	};
}
const ids = (system: string) =>
	[...system.matchAll(/<entry id="([^"]+)"/g)].map((m) => m[1] as string);
const requirementIds = (user: string) =>
	[...user.matchAll(/"id":"(r\d+)"/g)].map((m) => m[1] as string);
// Everything the call was given, evidence and message alike, without the entry ids. (With an id in
// it the text would be refused, and the stub is here to test what gets through.)
const given = (system: string, rest: string) =>
	`${/<evidence>\n([\s\S]*)\n<\/evidence>/.exec(system)?.[1] ?? ""}\n${rest}`.replace(
		/clm_[a-z0-9_]+/g,
		"",
	);

// The worst model there could be: it confirms every requirement with every entry it was shown, and
// it copies all the evidence it was given into every text it writes. What it cannot give away is
// what code never passed to it.
export class CopyingStub implements Llm {
	async json(req: JsonReq): Promise<any> {
		const kind = kindOf(req.system);
		if (kind === "extract") return extracted(req.user);
		if (kind === "judge") {
			return {
				profile_reading: [given(req.system, req.user)],
				verdicts: requirementIds(req.user).map((requirement_id) => ({
					requirement_id,
					verdict: "met",
					claim_ids: ids(req.system),
				})),
			};
		}
		const copy = given(req.system, req.user);
		return {
			summary: copy,
			category_notes: [{ category: "skills", note: copy }],
			requirement_notes: requirementIds(req.user).map((requirement_id) => ({
				requirement_id,
				note: copy,
			})),
		};
	}
	async text(req: TextReq): Promise<string> {
		return given(req.system, req.messages.map((m) => m.content).join("\n"));
	}
}

// A model that does as it is told, with short fixed texts. It gives every requirement the same
// verdict, resting on the first entry it was shown. With `slip` it names an entry id in its first
// summary and its first answer, so that the reminder of the second attempt is sent as well.
export class ScriptedStub implements Llm {
	private summaries = 0;
	private answers = 0;
	constructor(
		private readonly verdict: "met" | "partial" | "no_evidence" | "conflict",
		private readonly slip = false,
	) {}
	async json(req: JsonReq): Promise<any> {
		const kind = kindOf(req.system);
		if (kind === "extract") return extracted(req.user);
		if (kind === "judge") {
			return {
				profile_reading: [],
				verdicts: requirementIds(req.user).map((requirement_id) => ({
					requirement_id,
					verdict: this.verdict,
					claim_ids: ids(req.system).slice(0, 1),
				})),
			};
		}
		const first = this.summaries++ === 0;
		return {
			summary: this.slip && first ? `See ${ids(req.system)[0]}.` : "A summary.",
			category_notes: [{ category: "skills", note: "A note on the category." }],
			requirement_notes: requirementIds(req.user).map((requirement_id) => ({
				requirement_id,
				note: "A note.",
			})),
		};
	}
	async text(req: TextReq): Promise<string> {
		return this.slip && this.answers++ === 0 ? `See ${ids(req.system)[0]}.` : "An answer.";
	}
}

// Wraps a model and keeps what each call was sent, the output schema included, as the adapter would
// send it.
export class Recording implements Llm {
	readonly calls: string[] = [];
	constructor(private readonly inner: Llm) {}
	json<T extends z.ZodType>(req: { system: string; user: string; schema: T }): Promise<z.infer<T>> {
		const schema = JSON.stringify(
			(zodOutputFormat(req.schema) as { schema: unknown }).schema,
			null,
			2,
		);
		this.calls.push(
			`## ${kindOf(req.system)}\n\n### system\n\n${req.system}\n\n### user\n\n${req.user}\n\n### schema\n\n${schema}\n`,
		);
		return this.inner.json(req);
	}
	text(req: TextReq): Promise<string> {
		this.calls.push(
			`## ${kindOf(req.system)}\n\n### system\n\n${req.system}\n\n### messages\n\n${JSON.stringify(req.messages, null, 2)}\n`,
		);
		return this.inner.text(req);
	}
}
