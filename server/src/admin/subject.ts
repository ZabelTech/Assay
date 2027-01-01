import type { Database } from "better-sqlite3";
// #7 admin subject lifecycle: start and resend verification, GET current subject, change-email, and
// the two public routes of the mailed link: GET shows a page, POST verifies or changes the address.
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { type Mailer, requireMailer } from "../adapters/mailer.js";
import { parseEmail } from "../domain/address.js";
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
	completeSubjectLink,
	previewSubjectLink,
	sameAddress,
	sendSubjectLink,
} from "../verification/subject.js";
import { readJsonObject } from "./body.js";

export interface AdminSubjectDeps {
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

// The form holds one challenge. Anybody can post here, so the server reads no more than this.
const CONFIRM_MAX_BODY_BYTES = 10_000;

// Used, replaced, too old and unknown look the same: a stranger who tries links learns nothing.
const DEAD_LINK: ConfirmPage = {
	title: "This link no longer works",
	lines: [
		"It was used, replaced by a newer one, or is older than 24 hours.",
		"The admin API sends a new one: verify/start for the current address, change-email for another address.",
	],
};

const confirmPage = (c: Context, status: 200 | 400, page: ConfirmPage): Response =>
	c.html(renderConfirmPage(page), status, CONFIRM_PAGE_HEADERS);

export function mountAdminSubjectRoutes(app: Hono, deps: AdminSubjectDeps): void {
	// Also deleted with every new link. A server that sends none still forgets old addresses.
	deps.subjects.deleteOldLinkRows(deps.now());

	app.get("/admin/api/subject", (c) => {
		const email = deps.subjects.currentSubject();
		return c.json({ email, ...deps.subjects.verificationOf(email) });
	});

	// Verifies the current subject and nothing else, so that only change-email can start the removal
	// of endorsements.
	app.post("/admin/api/subject/verify/start", async (c) => {
		const mailer = requireMailer(deps.mailer);
		const { email, method } = await readJsonObject(c);
		if (method !== undefined && method !== "click_through_link") {
			throw new CairnError("malformed_input", "the only verification method is click_through_link");
		}
		const current = deps.subjects.currentSubject();
		if (email !== undefined && !(typeof email === "string" && sameAddress(email, current))) {
			throw new CairnError(
				"malformed_input",
				"verify/start verifies the current subject only; use /admin/api/subject/change-email for another address",
			);
		}
		await sendSubjectLink({ ...deps, mailer }, current, deps.now());
		c.var.audit({ action: "subject.verify_requested", target: current });
		return c.json({ ok: true }, 202);
	});

	app.post("/admin/api/subject/verify/resend", async (c) => {
		const mailer = requireMailer(deps.mailer);
		const pending = deps.subjects.newestOpenChallengeEmail();
		if (pending === undefined) {
			throw new CairnError("malformed_input", "no pending verification");
		}
		await sendSubjectLink({ ...deps, mailer }, pending, deps.now());
		c.var.audit({ action: "subject.verify_requested", target: pending });
		return c.json({ ok: true }, 202);
	});

	// The change takes effect only when the link mailed to the new address is confirmed (#7).
	app.post("/admin/api/subject/change-email", async (c) => {
		const mailer = requireMailer(deps.mailer);
		const { new_email } = await readJsonObject(c);
		let asked: string;
		try {
			asked = parseEmail(new_email);
		} catch {
			throw new CairnError("malformed_input", "new_email must be one plain email address");
		}
		const current = deps.subjects.currentSubject();
		// The subject in another spelling is no change: its link only verifies.
		const target = sameAddress(asked, current) ? current : asked;
		await sendSubjectLink({ ...deps, mailer }, target, deps.now());
		c.var.audit({ action: "subject.verify_requested", target });
		return c.json({ ok: true }, 202);
	});

	// The mailed link. Public on purpose: the challenge is the credential (§7.2.1). The router answers
	// HEAD from the GET handler, so both change nothing.
	app.get("/verify/subject", (c) => {
		const challenge = c.req.query("challenge") ?? "";
		const effect = previewSubjectLink(deps, challenge, deps.now());
		if (!effect) return confirmPage(c, 400, DEAD_LINK);
		const form = { action: "/verify/subject", challenge };
		if (effect.kind === "verify") {
			return confirmPage(c, 200, {
				title: "Confirm your address",
				lines: [`Press the button to confirm that you control ${effect.email}.`],
				form,
			});
		}
		return confirmPage(c, 200, {
			title: "Confirm the change of address",
			lines: [
				`Press the button to change the address of this profile from ${effect.from} to ${effect.to}.`,
				`This removes ${effect.claims_deleted} endorsements and ${effect.solicitations_deleted} pending endorsement requests.`,
			],
			form,
		});
	});

	// The page sends no referrer, so a browser posts its form with `Origin: null`. A check of the
	// origin would refuse every reader.
	app.post("/verify/subject", bodyLimit({ maxSize: CONFIRM_MAX_BODY_BYTES }), async (c) => {
		// Read as a form whatever the content type says: a body that is none holds no challenge.
		const challenge = new URLSearchParams(await c.req.text()).get("challenge") ?? "";
		let effect: ReturnType<typeof completeSubjectLink>;
		try {
			effect = completeSubjectLink(deps, challenge, deps.now());
		} catch (err) {
			// The claim store refused a stored claim. Its message can quote the claim, and the reader of
			// the mail may be somebody else, so the page shows a sentence of its own.
			if (!(err instanceof CairnError) || err.symbol !== "malformed_input") throw err;
			return confirmPage(c, 400, {
				title: "The address could not be changed",
				lines: [
					"Nothing was changed, because a stored claim must be repaired first. This link still works after that.",
				],
			});
		}
		if (!effect) return confirmPage(c, 400, DEAD_LINK);
		if (effect.kind === "verify") {
			return confirmPage(c, 200, {
				title: "Address confirmed",
				lines: [`${effect.email} is confirmed.`],
			});
		}
		return confirmPage(c, 200, {
			title: "Address changed",
			lines: [`The address of this profile is now ${effect.to}.`],
		});
	});
}
