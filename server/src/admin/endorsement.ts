// #7 endorsement state model + verification gate. Two-state model only: `pending` and
// `completed`. No `expired` or `declined` per #7. An open request ends with its link.
//
// Solicitation requires completed subject verification (-32011 otherwise). The two routes of the
// mailed link are public: GET shows what will be recorded, POST records it.
import type { Database } from "better-sqlite3";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { type Mailer, requireMailer } from "../adapters/mailer.js";
import { CairnError } from "../domain/errors.js";
import type { AdminAuditRepo } from "../storage/admin_audit.repo.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { SubjectRepo } from "../storage/subject.repo.js";
import {
	CONFIRM_PAGE_HEADERS,
	type ConfirmPage,
	renderConfirmPage,
} from "../verification/confirm_page.js";
import {
	completeEndorsement,
	endorsementAudience,
	previewEndorsement,
	resolicitEndorsement,
	solicitEndorsement,
} from "../verification/endorser.js";
import { readJsonObject } from "./body.js";

export interface AdminEndorsementDeps {
	db: Database;
	subjects: SubjectRepo;
	claims: ClaimsRepo;
	adminAudit: AdminAuditRepo;
	// Undefined without mail settings. Only the routes that send check for it: a link that was mailed
	// earlier still works.
	mailer: Mailer | undefined;
	operatorUrl: string;
	now: () => number;
}

// The form holds one challenge and one choice. Anybody can post here, so the server reads no more.
const CONFIRM_MAX_BODY_BYTES = 10_000;

// The pages of a link that records nothing. Used, replaced, too old and unknown look the same: a
// stranger who tries links learns nothing.
const NOT_RECORDED: Record<"dead" | "refused", ConfirmPage> = {
	dead: {
		title: "This link no longer works",
		lines: [
			"It was used, replaced by a newer one, or is older than 30 days. Ask the sender for a new one.",
		],
	},
	refused: {
		title: "This endorsement could not be recorded",
		lines: ["Nothing was recorded. Ask the sender for a new request."],
	},
};

const confirmPage = (c: Context, status: 200 | 400, page: ConfirmPage): Response =>
	c.html(renderConfirmPage(page), status, CONFIRM_PAGE_HEADERS);

export function mountAdminEndorsementRoutes(app: Hono, deps: AdminEndorsementDeps): void {
	const requireVerifiedSubject = (): void => {
		const current = deps.subjects.currentSubject();
		if (!deps.subjects.isVerified(current)) {
			throw new CairnError(
				"precondition_failed_verification",
				"subject verification required before solicitation",
			);
		}
	};

	app.post("/admin/api/endorsement/solicit", async (c) => {
		const mailer = requireMailer(deps.mailer);
		requireVerifiedSubject();
		const body = await readJsonObject(c);
		const solicitation_id = await solicitEndorsement({ ...deps, mailer }, body, deps.now());
		c.var.audit({ action: "endorsement.solicit", target: solicitation_id });
		return c.json({ ok: true, solicitation_id }, 202);
	});

	app.get("/admin/api/endorsement", (c) => {
		const rows = deps.subjects.listEndorsementSolicitations();
		return c.json({
			solicitations: rows.map((r) => ({
				solicitation_id: r.solicitation_id,
				endorser_email: r.endorser_email,
				endorser_name: r.endorser_name ?? undefined,
				state: r.state,
				solicited_at: r.solicited_at,
				link_expires_at: r.state === "pending" ? r.link_expires_at : undefined,
			})),
		});
	});

	app.post("/admin/api/endorsement/:solicitation_id/resolicit", async (c) => {
		const mailer = requireMailer(deps.mailer);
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
		await resolicitEndorsement({ ...deps, mailer }, sol, deps.now());
		c.var.audit({ action: "endorsement.resolicit", target: id });
		return c.json({ ok: true }, 202);
	});

	// The mailed link. Public on purpose: the challenge is the credential (§7.2). The router answers
	// HEAD from the GET handler, so both change nothing.
	app.get("/verify/endorsement", (c) => {
		const challenge = c.req.query("challenge") ?? "";
		const preview = previewEndorsement(deps, challenge, deps.now());
		if (preview === "dead" || preview === "refused") {
			return confirmPage(c, 400, NOT_RECORDED[preview]);
		}
		return confirmPage(c, 200, {
			title: `Endorsement for ${preview.subject}`,
			lines: [
				"Nothing is recorded before you press the button.",
				`If you press it, the text below is recorded with your mail domain (${preview.domain}).`,
				endorsementAudience(preview.subject),
			],
			rows: preview.rows,
			form: {
				action: "/verify/endorsement",
				challenge,
				checkbox: {
					name: "disclose_local",
					label: `Also show the part of my address in front of @${preview.domain}`,
				},
			},
		});
	});

	// The page sends no referrer, so a browser posts its form with `Origin: null`. A check of the
	// origin would refuse every reader.
	app.post("/verify/endorsement", bodyLimit({ maxSize: CONFIRM_MAX_BODY_BYTES }), async (c) => {
		// Read as a form whatever the content type says: a body that is none holds no challenge.
		const form = new URLSearchParams(await c.req.text());
		const outcome = completeEndorsement(
			deps,
			{
				challenge: form.get("challenge") ?? "",
				discloseLocal: form.get("disclose_local") === "1",
			},
			deps.now(),
		);
		if (outcome !== "done") return confirmPage(c, 400, NOT_RECORDED[outcome]);
		return confirmPage(c, 200, {
			title: "Endorsement recorded",
			lines: ["Thank you. You can close this page."],
		});
	});
}
