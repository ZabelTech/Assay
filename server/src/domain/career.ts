import type { Career, Claim } from "./types.js";
import { CAIRN_V0_CONTEXT, parseCareer } from "./validators.js";
import { filterByVisibility } from "./visibility.js";

export type CareerLevel = "public" | "permissioned";

export function buildCareer(
	subject: string,
	claims: Claim[],
	level: CareerLevel,
	now: number,
): Career {
	const shown = filterByVisibility(claims, { authenticated: level === "permissioned" });
	const newest = shown.reduce(
		(latest, claim) => Math.max(latest, Date.parse(claim.updated_at)),
		Number.NEGATIVE_INFINITY,
	);
	return parseCareer({
		"@context": ["https://schema.org", CAIRN_V0_CONTEXT],
		schema_version: "cairn/0.1",
		subject,
		updated_at: new Date(shown.length === 0 ? now : newest).toISOString(),
		claims: shown,
	});
}
