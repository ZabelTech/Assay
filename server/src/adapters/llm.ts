// LLM adapter for assessments and career answers. The interface is the pluggability point for another
// provider. LLM_MODEL picks the model and has no default: model ids age faster than this file.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { Config } from "../config.js";

export interface ChatMessage {
	role: "user" | "assistant";
	content: string;
}

export interface CallOptions {
	signal?: AbortSignal; // gives the request up, retries included
	// For the log only: what the call is for, and a short name for what it belongs to.
	step?: string;
	ref?: string;
}

export interface Llm {
	readonly model: string;
	json<T extends z.ZodType>(
		req: { system: string; user: string; schema: T } & CallOptions,
	): Promise<z.infer<T>>;
	text(req: { system: string; messages: ChatMessage[] } & CallOptions): Promise<string>;
}

// Where the log lines go, and the clock that measures a request.
export interface LlmRuntime {
	log: (line: { event: string } & Record<string, unknown>) => void;
	now: () => number;
}

export class LlmError extends Error {}

const MAX_TOKENS = 16_000;
const TIMEOUT_MS = 180_000;

type Effort = Anthropic.OutputConfig["effort"];

export class AnthropicLlm implements Llm {
	private readonly client: Anthropic;

	constructor(
		apiKey: string,
		readonly model: string,
		private readonly runtime: LlmRuntime,
		// Left out when unset: not every model accepts it.
		private readonly effort?: Effort,
	) {
		// docs/configuration.md counts three attempts for every request.
		this.client = new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: 2 });
	}

	async json<T extends z.ZodType>(
		req: { system: string; user: string; schema: T } & CallOptions,
	): Promise<z.infer<T>> {
		const format = zodOutputFormat(req.schema);
		const attempt = async (): Promise<z.infer<T> | undefined> => {
			const res = await this.send(req, {
				messages: [{ role: "user", content: req.user }],
				output_config: { format, ...this.effortParam() },
			});
			if (res.stop_reason === "refusal") throw new LlmError("the model declined this request");
			// Sent again, it would be cut off at the same place.
			if (res.stop_reason === "max_tokens") throw new LlmError("the model's answer was cut off");
			if (res.stop_reason !== "end_turn") return undefined;
			try {
				return format.parse(textOf(res));
			} catch {
				return undefined;
			}
		};
		// Schema enforcement can fail once and succeed on a resend.
		let parsed = await attempt();
		if (parsed === undefined) {
			console.warn("model answer did not fit the schema, sending the request again");
			parsed = await attempt();
		}
		if (parsed === undefined) throw new LlmError("the model returned no usable JSON");
		return parsed;
	}

	async text(req: { system: string; messages: ChatMessage[] } & CallOptions): Promise<string> {
		const res = await this.send(req, {
			messages: req.messages,
			...(this.effort ? { output_config: this.effortParam() } : {}),
		});
		const text = textOf(res).trim();
		if (res.stop_reason !== "end_turn" || !text) {
			throw new LlmError(`the model gave no complete answer (${res.stop_reason})`);
		}
		return text;
	}

	// The one place that asks the model. It leaves one line per request, whatever becomes of it, and
	// never a text: the texts hold a stranger's job description and confidential entries.
	private async send(
		{ system, signal, step, ref }: { system: string } & CallOptions,
		params: Pick<Anthropic.MessageCreateParamsNonStreaming, "messages" | "output_config">,
	): Promise<Anthropic.Message> {
		const started = this.runtime.now();
		const log = (model: string, outcome: Record<string, unknown>) =>
			this.runtime.log({
				event: "model_request",
				ref,
				step,
				model,
				duration_ms: this.runtime.now() - started,
				...outcome,
			});
		let res: Anthropic.Message;
		try {
			res = await this.client.messages.create(
				{ model: this.model, max_tokens: MAX_TOKENS, system: cached(system), ...params },
				{ signal },
			);
		} catch (err) {
			log(this.model, { error: err instanceof Error ? err.name : "unknown" });
			throw err;
		}
		log(res.model, {
			stop_reason: res.stop_reason,
			input_tokens: res.usage.input_tokens,
			output_tokens: res.usage.output_tokens,
			cache_read_tokens: res.usage.cache_read_input_tokens,
			cache_write_tokens: res.usage.cache_creation_input_tokens,
		});
		return res;
	}

	private effortParam(): { effort?: Effort } {
		return this.effort ? { effort: this.effort } : {};
	}
}

// The system prompt carries the candidate's evidence, which is the same for every recruiter.
function cached(text: string): Anthropic.TextBlockParam[] {
	return [{ type: "text", text, cache_control: { type: "ephemeral" } }];
}

function textOf(res: Anthropic.Message): string {
	return res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

export function selectLlm(
	{ apiKey, model, effort }: Config["llm"],
	runtime: LlmRuntime,
): Llm | undefined {
	return apiKey && model ? new AnthropicLlm(apiKey, model, runtime, effort) : undefined;
}
