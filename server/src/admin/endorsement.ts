// #7 endorsement state model + verification gate. Two-state model only: `pending` and
// `completed`. No `expired` or `declined` per #7.
//
// Solicitation requires completed subject verification (-32011 otherwise). Completion is
// unauthenticated — the emailed challenge token is the credential.
import type { Hono } from "hono";
import type { Mailer } from "../adapters/mailer.js";
import { CairnError } from "../domain/errors.js";
import type { AdminTokensRepo } from "../storage/admin_tokens.repo.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { SubjectRepo } from "../storage/subject.repo.js";
import { handleEndorsementComplete, handleEndorsementStart } from "../verification/endorser.js";
import { requireAdmin } from "./auth.js";
import { readJsonObject } from "./body.js";

export interface AdminEndorsementDeps {
	adminTokens: AdminTokensRepo;
	subjects: SubjectRepo;
	claims: ClaimsRepo;
	mailer: Mailer;
	operatorUrl: string;
}

export function mountAdminEndorsementRoutes(app: Hono, deps: AdminEndorsementDeps): void {
	const admin = requireAdmin(deps);

	const requireVerifiedSubject = (): void => {
		const current = deps.subjects.currentSubject();
		if (!deps.subjects.isVerified(current)) {
			throw new CairnError(
				"precondition_failed_verification",
				"subject verification required before solicitation",
			);
		}
	};

	app.post("/admin/api/endorsement/solicit", admin, async (c) => {
		requireVerifiedSubject();
		const body = (await readJsonObject(c)) as {
			endorser_email?: string;
			endorser_name?: string;
			value?: unknown;
		};
		const result = await handleEndorsementStart(deps, body);
		if (!result.ok) {
			throw new CairnError("malformed_input", "endorser_email and value required");
		}
		c.var.audit({ action: "endorsement.solicit", target: result.solicitation_id });
		return c.json(result, 202);
	});

	app.get("/admin/api/endorsement", admin, (c) => {
		const rows = deps.subjects.listEndorsementSolicitations();
		return c.json({
			solicitations: rows.map((r) => ({
				solicitation_id: r.solicitation_id,
				endorser_email: r.endorser_email,
				endorser_name: r.endorser_name ?? undefined,
				state: r.state,
				solicited_at: r.solicited_at,
			})),
		});
	});

	app.post("/admin/api/endorsement/:solicitation_id/resolicit", admin, async (c) => {
		const id = c.req.param("solicitation_id");
		const sol = deps.subjects.findEndorsementSolicitation(id);
		if (!sol) {
			throw new CairnError("claim_not_found", "solicitation not found");
		}
		if (sol.state === "completed") {
			throw new CairnError(
				"malformed_input",
				"cannot re-solicit a completed endorsement; delete the claim and solicit anew",
			);
		}
		const currentSubject = deps.subjects.currentSubject();
		const link = `${deps.operatorUrl}/admin/api/endorsement/complete?challenge=${sol.challenge}`;
		await deps.mailer.send({
			to: sol.endorser_email,
			subject: `Confirm endorsement for ${currentSubject} (reminder)`,
			body: `Reminder: you have been asked to endorse ${currentSubject}.\n\nConfirm: ${link}\n`,
		});
		c.var.audit({ action: "endorsement.resolicit", target: id });
		return c.json({ ok: true }, 202);
	});

	// Unauthenticated completion — the challenge in the URL is the credential. Preserved
	// from the original transport.ts wiring; same handler.
	app.get("/admin/api/endorsement/complete", (c) => {
		const challenge = c.req.query("challenge");
		const discloseLocal = c.req.query("disclose_local") === "1";
		const claim_id = handleEndorsementComplete(deps, { challenge, discloseLocal });
		if (claim_id) c.var.audit({ action: "endorsement.complete", target: claim_id });
		return c.json({ ok: Boolean(claim_id) }, claim_id ? 200 : 400);
	});
}
