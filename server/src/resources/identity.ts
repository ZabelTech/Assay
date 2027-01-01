// §10.2.1 — identity resource.
import { CairnError } from "../domain/errors.js";
import { filterByVisibility } from "../domain/visibility.js";
import type { ToolContext } from "../tools/context.js";

export function readIdentityResource(ctx: ToolContext) {
	const claim = filterByVisibility(ctx.claims.list({ type: "identity" }), ctx.auth)[0];
	if (!claim) {
		throw new CairnError("malformed_input", "no identity claim published");
	}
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
