// LLM adapter for the recruiter match module. The interface is the pluggability point for another
// provider. LLM_MODEL picks the model and has no default: model ids age faster than this file.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod/v4";

export interface ChatMessage {
	role: "user" | "assistant";
	content: string;
}

export interface Llm {
	json<T extends z.ZodType>(req: { system: string; user: string; schema: T }): Promise<z.infer<T>>;
	text(req: { system: string; messages: ChatMessage[] }): Promise<string>;
}

export class LlmError extends Error {}

const MAX_TOKENS = 16_000;
const TIMEOUT_MS = 180_000;

type Effort = Anthropic.OutputConfig["effort"];

export class AnthropicLlm implements Llm {
	private readonly client: Anthropic;

	constructor(
		apiKey: string,
		private readonly model: string,
		// Left out when unset: not every model accepts it.
		private readonly effort?: Effort,
	) {
		this.client = new Anthropic({ apiKey, timeout: TIMEOUT_MS });
	}

	async json<T extends z.ZodType>(req: { system: string; user: string; schema: T }): Promise<
		z.infer<T>
	> {
		const attempt = async (): Promise<z.infer<T> | undefined> => {
			try {
				const res = await this.client.messages.parse({
					model: this.model,
					max_tokens: MAX_TOKENS,
					system: cached(req.system),
					messages: [{ role: "user", content: req.user }],
					output_config: { format: zodOutputFormat(req.schema), ...this.effortParam() },
				});
				if (res.stop_reason === "refusal") throw new LlmError("the model declined this request");
				return res.stop_reason === "end_turn" ? (res.parsed_output ?? undefined) : undefined;
			} catch (err) {
				// parse() throws on JSON that was cut short; API errors are the SDK's to retry.
				if (err instanceof Anthropic.APIError || err instanceof LlmError) throw err;
				return undefined;
			}
		};
		// Schema enforcement can fail once and succeed on a resend.
		const parsed = (await attempt()) ?? (await attempt());
		if (parsed === undefined) throw new LlmError("the model returned no usable JSON");
		return parsed;
	}

	async text(req: { system: string; messages: ChatMessage[] }): Promise<string> {
		const res = await this.client.messages.create({
			model: this.model,
			max_tokens: MAX_TOKENS,
			system: cached(req.system),
			messages: req.messages,
			...(this.effort ? { output_config: this.effortParam() } : {}),
		});
		const text = res.content
			.flatMap((b) => (b.type === "text" ? [b.text] : []))
			.join("")
			.trim();
		if (res.stop_reason !== "end_turn" || !text) {
			throw new LlmError(`the model gave no complete answer (${res.stop_reason})`);
		}
		return text;
	}

	private effortParam(): { effort?: Effort } {
		return this.effort ? { effort: this.effort } : {};
	}
}

// The system prompt carries the candidate's evidence, which is the same for every recruiter.
function cached(text: string): Anthropic.TextBlockParam[] {
	return [{ type: "text", text, cache_control: { type: "ephemeral" } }];
}

export function selectLlm(env: NodeJS.ProcessEnv = process.env): Llm | undefined {
	if (!env.ANTHROPIC_API_KEY || !env.LLM_MODEL) return undefined;
	return new AnthropicLlm(
		env.ANTHROPIC_API_KEY,
		env.LLM_MODEL,
		(env.LLM_EFFORT || undefined) as Effort,
	);
}
