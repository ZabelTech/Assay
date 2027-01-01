// §10.1.1 — query_career. Returns stored Claim[] (no answer/confidence), selected by keyword.
import { z } from "zod";
import { CairnError } from "../domain/errors.js";
import type { Claim } from "../domain/types.js";
import { filterByVisibility } from "../domain/visibility.js";
import { FUNCTION_WORDS, wordRuns } from "../domain/word_runs.js";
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

	const output = selectByWords(information_needed, visible);
	const capped = max_claims ? output.slice(0, max_claims) : output;

	ctx.audit.record({
		request_id: ctx.requestId,
		token_id: ctx.auth.token_id,
		audience_hint: ctx.auth.audience_hint,
		purpose: ctx.auth.purpose,
		timestamp: new Date().toISOString(),
		tool: "query_career",
		claim_ids_returned: capped.map((c) => c.claim_id),
		claim_ids_consulted: visible.map((c) => c.claim_id),
	});

	// An agent reads a bare empty list as "there is nothing". The counts tell it what it can ask for.
	if (output.length === 0) return { claims: [], visible_claims_by_type: countByType(visible) };
	return { claims: capped };
}
