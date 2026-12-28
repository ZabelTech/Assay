// §9 — the only place visibility is enforced. Private and confidential claims are NEVER returned.
import type { Claim } from "./types.js";

export interface AuthState {
	authenticated: boolean;
}

export function filterByVisibility(claims: Claim[], auth: AuthState): Claim[] {
	return claims.filter((c) => isVisible(c, auth));
}

export function isVisible(claim: Claim, auth: AuthState): boolean {
	// Allow-list: `private`, `confidential` and anything unknown stay hidden.
	if (claim.visibility === "public") return true;
	return claim.visibility === "permissioned" && auth.authenticated;
}
