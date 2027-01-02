// The allow-lists for MCP and the anonymous recruiter page. Unknown levels allow neither use.
import type { Claim, Visibility } from "./types.js";

export interface AuthState {
	authenticated: boolean;
}

// Also drives the SQL filter used to paginate MCP results.
export function visibleLevels(auth: AuthState): Visibility[] {
	return auth.authenticated ? ["public", "permissioned"] : ["public"];
}

export function filterByVisibility(claims: Claim[], auth: AuthState): Claim[] {
	return claims.filter((c) => isVisible(c, auth));
}

export function isVisible(claim: Claim, auth: AuthState): boolean {
	return visibleLevels(auth).includes(claim.visibility);
}

// "full" allows the scoring and writing calls to read the value. "wording" gives the full value
// to scoring and only approved wording to the writing calls. "none" excludes the claim entirely.
type PageUse = "full" | "wording" | "none";

const PAGE_USE: Partial<Record<string, PageUse>> = {
	public: "full",
	permissioned: "wording",
	confidential: "wording",
};

export function pageUse(claim: Claim): PageUse {
	return (Object.hasOwn(PAGE_USE, claim.visibility) && PAGE_USE[claim.visibility]) || "none";
}

export type UsedClaim = [claimId: string, visibility: Visibility];

export function usedClaims(claims: Claim[]): UsedClaim[] {
	return claims
		.filter((claim) => pageUse(claim) !== "none")
		.map((claim) => [claim.claim_id, claim.visibility]);
}
