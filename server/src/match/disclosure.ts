// Who sees what, per visibility level.
//
//               scoring call        calls whose text reaches the recruiter
// public        full                full
// permissioned  full                full, marked "paraphrase only" + verbatim check on the output
// confidential  full, marked        only the candidate-approved `disclosure`
// private       never               never
//
// Nothing but verdicts and claim ids is used from the scoring call; its notes on what the profile
// implies are dropped on arrival (see evaluate.ts). So confidential text has no path to the page: no injected instruction can bring out what the writing model never
// received. What remains is guessing: a made-up job that "requires" work for a certain client could
// have the guess confirmed by a "met". The scoring prompt tells the model to ignore confidential
// entries for such requirements. That is an instruction, not a guarantee.
import type { Claim } from "../domain/types.js";

export function scoringEvidence(claims: Claim[]): string {
	return claims
		.filter((c) => c.visibility !== "private")
		.map((c) =>
			entry(
				c.claim_id,
				{ type: c.type, ...c.value },
				c.visibility === "confidential" ? "confidential" : undefined,
			),
		)
		.join("\n");
}

export function shareableEvidence(claims: Claim[]): string {
	return claims
		.flatMap((c) => {
			if (c.visibility === "public") {
				const links = (c.evidence ?? []).flatMap((e) => (e.type === "url" ? [e.url] : []));
				return entry(c.claim_id, { type: c.type, ...c.value, links }, "open");
			}
			if (c.visibility === "permissioned") {
				return entry(c.claim_id, { type: c.type, ...c.value }, "paraphrase_only");
			}
			if (c.visibility === "confidential") {
				return entry(
					c.claim_id,
					{ approved_wording: c.disclosure ?? "Nothing may be said about this entry." },
					"confidential",
				);
			}
			return [];
		})
		.join("\n");
}

function entry(id: string, content: Record<string, unknown>, sharing?: string): string {
	return `<entry id="${id}"${sharing ? ` sharing="${sharing}"` : ""}>${JSON.stringify(content)}</entry>`;
}

const QUOTE_WORDS = 8;

// True if `text` repeats a run of words from a permissioned claim that no public claim contains.
export function quotesPermissioned(text: string, claims: Claim[]): boolean {
	const of = (visibility: Claim["visibility"]) =>
		claims.filter((c) => c.visibility === visibility).map((c) => c.value);
	const open = wordRuns(of("public"), QUOTE_WORDS);
	const said = wordRuns(text, QUOTE_WORDS);
	return [...wordRuns(of("permissioned"), QUOTE_WORDS)].some((run) => said.has(run) && !open.has(run));
}

// Every run of `n` consecutive words inside any single string of `value`.
export function wordRuns(value: unknown, n: number): Set<string> {
	if (typeof value === "string") {
		const words = value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
		const runs = new Set<string>();
		for (let i = 0; i + n <= words.length; i++) runs.add(words.slice(i, i + n).join(" "));
		return runs;
	}
	if (value === null || typeof value !== "object") return new Set();
	return new Set(Object.values(value).flatMap((v) => [...wordRuns(v, n)]));
}
