// The candidate's CV composer: a job text in, a plain-text CV from their own claims out.
// The page is /cv (web/cv.html, web/cv.js). The writer is domain/cv.ts; no model is involved.
import type { Context, Hono } from "hono";
import { writeCv } from "../domain/cv.js";
import { CairnError } from "../domain/errors.js";
import { filterByVisibility } from "../domain/visibility.js";
import type { AdminTokensRepo } from "../storage/admin_tokens.repo.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import { requireAdmin } from "./auth.js";

export interface AdminCvDeps {
	adminTokens: AdminTokensRepo;
	claims: ClaimsRepo;
}

export function mountAdminCvRoutes(app: Hono, deps: AdminCvDeps): void {
	const admin = requireAdmin(deps.adminTokens);

	app.post("/admin/api/cv/compose", admin, async (c) => {
		const body = (await c.req.json().catch(() => null)) as { job_description?: unknown } | null;
		const jobText = typeof body?.job_description === "string" ? body.job_description : "";
		if (!jobText.trim()) return malformed(c, "job_description required");

		// The candidate reads the text before it goes anywhere, so permissioned claims are in.
		// Private and confidential claims stay out: the text is made to be passed on.
		const visible = filterByVisibility(deps.claims.list(), { authenticated: true });
		const cv = writeCv(visible, jobText);
		if (cv.derived_from_claim_ids.length === 0) {
			return malformed(c, "no claim that a CV can show shares a word with this job description");
		}
		return c.json(cv);
	});
}

function malformed(c: Context, message: string) {
	const err = new CairnError("malformed_input", message);
	return c.json({ error: err.toRpcError() }, 400);
}
