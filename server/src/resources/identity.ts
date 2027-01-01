// §10.2.1 — identity resource.
import { CairnError } from "../domain/errors.js";
import { filterByVisibility } from "../domain/visibility.js";
import type { ToolContext } from "../tools/context.js";

export function readIdentityResource(ctx: ToolContext) {
	const stored = ctx.claims.list({ type: "identity" });
	const claim = filterByVisibility(stored, ctx.auth)[0];
	if (!claim) {
		// The same pair of answers as get_claim: hidden is not missing.
		if (stored.length > 0) {
			throw new CairnError(
				"claim_not_visible",
				"the identity claim is not visible to this requester",
			);
		}
		throw new CairnError("claim_not_found", "no identity claim published");
	}

	// §9.4 — before the claim is returned, so that a read that cannot be recorded fails.
	ctx.audit.record({
		request_id: ctx.requestId,
		token_id: ctx.auth.token_id,
		audience_hint: ctx.auth.audience_hint,
		purpose: ctx.auth.purpose,
		timestamp: new Date().toISOString(),
		tool: "resource:identity",
		claim_ids_returned: [claim.claim_id],
	});

	return {
		contents: [
			{
				uri: "cairn://identity",
				mimeType: "application/json",
				text: JSON.stringify(claim),
			},
		],
	};
}
