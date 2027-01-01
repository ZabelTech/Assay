// §10.1.1 — Answer from the claims the caller can see, with keyword retrieval as a fallback.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { CairnError } from "../domain/errors.js";
import type { Claim } from "../domain/types.js";
import { filterByVisibility } from "../domain/visibility.js";
import { FUNCTION_WORDS, wordRuns } from "../domain/word_runs.js";
import { ANSWER_TIMEOUT_MS, writeAnswer } from "./career_answer.js";
import type { ToolContext } from "./context.js";

// A question is matched by its words, so its length is bounded like any other search box.
// tools/list advertises both limits from these constants.
export const MAX_QUERY_CHARS = 2000;
export const MAX_CLAIMS = 500;

// The words that name a type: its name and the plural with an s. §6.2 counts a talk as a publication.
function typeWords(type: string): string[] {
	const names = type === "publication" ? [type, "talk"] : [type];
	return names.flatMap((name) => [name, `${name}s`]);
}

// How many claims of each type there are. Callers pass claims that are visible to the requester.
function countByType(claims: Claim[]): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const { type } of claims) counts[type] = (counts[type] ?? 0) + 1;
	return counts;
}

// Keyword retrieval: a claim is selected when one of its text values holds a whole word of the
// question, or when a word of the question names its type. Nothing matched means no claim returned.
// No derived claim is written here: §7.3 wants one supported by its sources, and word matching
// cannot establish that.
export function selectByWords(question: string, visible: Claim[]): Claim[] {
	const terms = [...wordRuns(question, 1)].filter((t) => !FUNCTION_WORDS.has(t));
	return visible
		.map((claim) => {
			const words = wordRuns(claim.value, 1);
			for (const word of typeWords(claim.type)) words.add(word);
			return { claim, hits: terms.filter((t) => words.has(t)).length };
		})
		.filter((m) => m.hits > 0)
		.sort((a, b) => b.hits - a.hits)
		.map((m) => m.claim);
}

const ArgsZ = z.object({
	information_needed: z.string().min(1).max(MAX_QUERY_CHARS),
	client: z
		.object({
			audience_email: z.string().optional(),
			audience_hint: z.string().optional(),
			role_context: z.string().max(MAX_QUERY_CHARS).optional(),
		})
		.optional(),
	max_claims: z.number().int().positive().max(MAX_CLAIMS).optional(),
});

export async function handleQueryCareer(ctx: ToolContext, args: unknown) {
	const parsed = ArgsZ.safeParse(args);
	if (!parsed.success) {
		throw new CairnError("malformed_input", parsed.error.issues[0]?.message ?? "invalid input");
	}
	const { information_needed, max_claims } = parsed.data;

	const all = ctx.claims.list();
	const visible = filterByVisibility(all, { authenticated: ctx.auth.authenticated });

	const answer = await modelAnswer(ctx, visible, information_needed);
	const byWords = typeof answer === "string";
	const output = byWords ? selectByWords(information_needed, visible) : answer;
	const capped = output.slice(0, max_claims);

	ctx.audit.record({
		request_id: ctx.requestId,
		token_id: ctx.auth.token_id,
		audience_hint: ctx.auth.audience_hint,
		purpose: ctx.auth.purpose,
		timestamp: new Date(ctx.now()).toISOString(),
		tool: "query_career",
		// Only stored claims can be read back by id.
		claim_ids_returned: (byWords ? capped : capped.slice(1)).map((c) => c.claim_id),
		claim_ids_consulted: visible.map((c) => c.claim_id),
	});

	const selection = byWords ? { by: "keywords", reason: answer } : { by: "model" };
	// An agent reads a bare empty list as "there is nothing". The counts tell it what it can ask for.
	if (output.length === 0) {
		return { claims: [], visible_claims_by_type: countByType(visible), selection };
	}
	return { claims: capped, selection };
}

type Unanswered = "off" | "no_claims" | "daily_total" | "timeout" | "model_error" | "no_answer";

async function modelAnswer(
	ctx: ToolContext,
	visible: Claim[],
	question: string,
): Promise<Claim[] | Unanswered> {
	if (!ctx.answers) return "off";
	if (visible.length === 0) return "no_claims";
	const { llm, take, log, timeoutMs = ANSWER_TIMEOUT_MS } = ctx.answers;
	// A failure to record usage reaches the server's fault handler before any model work starts.
	if (!take(ctx.ip)) return "daily_total";

	const started = ctx.now();
	const signal = AbortSignal.timeout(timeoutMs);
	let answer: Claim[] | Unanswered;
	let error: string | undefined;
	try {
		const written = await writeAnswer(llm, visible, question, {
			signal,
			ref: ctx.requestId,
			now: new Date(started),
		});
		signal.throwIfAborted();
		answer = written
			? [derivedClaim(ctx, visible, written, llm.model), ...written.cited]
			: "no_answer";
	} catch (err) {
		answer = signal.aborted ? "timeout" : "model_error";
		error = err instanceof Error ? err.name : "unknown";
	}
	log({
		event: "answer",
		request_id: ctx.requestId,
		result: typeof answer === "string" ? answer : "model",
		error,
		duration_ms: ctx.now() - started,
	});
	return answer;
}

function derivedClaim(
	ctx: ToolContext,
	visible: Claim[],
	written: { text: string; cited: Claim[] },
	model: string,
): Claim {
	const now = new Date(ctx.now()).toISOString();
	return {
		claim_id: `clm_derived_${randomBytes(8).toString("hex")}`,
		subject: ctx.subject,
		type: "narrative",
		value: { text: written.text },
		attestation: {
			level: "derived",
			derived_by: ctx.operatorUrl,
			derived_at: now,
			method: `llm_answer:${model}`,
			derived_from: written.cited.map((c) => c.claim_id),
		},
		// The answer can reflect everything the model read, including uncited claims.
		visibility: visible.every((c) => c.visibility === "public") ? "public" : "permissioned",
		created_at: now,
		updated_at: now,
	};
}
