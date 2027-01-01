// Builds the recruiter evidence from the uses allowed by pageUse.
//
// Use       Scoring call          Writing calls
// full      Full value            Full value and public links
// wording   Full value, marked    Approved wording or a fixed sentence if none is available
// none      Omitted               Omitted
//
// Only verdicts and claim ids pass out of the scoring call. A verdict may still reveal whether a
// guess matches a hidden entry. The scoring prompt tells the model to ignore marked entries for
// such requirements, and the code bounds how many requirements one assessment can have judged.
import type { Claim } from "../domain/types.js";
import { pageUse } from "../domain/visibility.js";

export type { UsedClaim } from "../domain/visibility.js";

export const NO_WORDING = "Nothing may be said about this entry.";

// The scoring call may read these claims, and a verdict may cite only these claims.
export function scoredClaims(claims: Claim[]): Claim[] {
	return claims.filter((c) => pageUse(c) !== "none");
}

export function scoringEvidence(claims: Claim[]): string {
	return scoredClaims(claims)
		.map((c) =>
			entry(
				c.claim_id,
				{ type: c.type, ...c.value },
				pageUse(c) === "wording" ? "confidential" : undefined,
			),
		)
		.join("\n");
}

export function shareableEvidence(claims: Claim[]): string {
	return claims
		.flatMap((c) => {
			const use = pageUse(c);
			if (use === "full") {
				const links = (c.evidence ?? []).flatMap((e) => (e.type === "url" ? [e.url] : []));
				return entry(c.claim_id, { type: c.type, ...c.value, links }, "open");
			}
			if (use === "wording") {
				return entry(
					c.claim_id,
					{ approved_wording: c.disclosure ?? NO_WORDING },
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

