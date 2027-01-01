import type { Database } from "better-sqlite3";
// #7 admin subject lifecycle: start / resend / complete verification, GET current subject,
// and change-email with the §4 cascade (rewrite self_attested subjects, remove email_attested
// claims, remove pending endorsement solicitations).
import type { Hono } from "hono";
import type { Mailer } from "../adapters/mailer.js";
import { CairnError } from "../domain/errors.js";
import type { AdminAuditRecord } from "../storage/admin_audit.repo.js";
import type { AdminTokensRepo } from "../storage/admin_tokens.repo.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { SubjectRepo } from "../storage/subject.repo.js";
import { handleSubjectVerifyComplete, handleSubjectVerifyStart } from "../verification/subject.js";
import { requireAdmin } from "./auth.js";
import { readJsonObject } from "./body.js";

export interface AdminSubjectDeps {
	db: Database;
	subjects: SubjectRepo;
	claims: ClaimsRepo;
	adminTokens: AdminTokensRepo;
	mailer: Mailer;
	operatorUrl: string;
}

interface PendingTarget {
	email: string;
	method: "click_through_link" | "code_return";
}

export function mountAdminSubjectRoutes(app: Hono, deps: AdminSubjectDeps): void {
	const admin = requireAdmin(deps);

	// Per-app pending-challenge registry. Used by /resend (which needs to repeat the most
	// recent start) and tracked when /change-email kicks off a fresh challenge. Single-tenant
	// v0; one app == one candidate, so a flat map keyed by current subject is enough.
	const pendingByCurrent = new Map<string, PendingTarget>();

	app.get("/admin/api/subject", admin, (c) => {
		const email = deps.subjects.currentSubject();
		const verified = deps.subjects.isVerified(email);
		return c.json({ email, verified });
	});

	const currentKey = (): string => deps.subjects.currentSubject();

	const peekChallengeEmail = (body: { challenge?: string; email?: string; code?: string }):
		| string
		| undefined => {
		if (body.challenge) {
			const row = deps.db
				.prepare(`SELECT email FROM subject_challenges WHERE challenge = ? AND consumed = 0`)
				.get(body.challenge) as { email: string } | undefined;
			return row?.email;
		}
		if (body.email && body.code) {
			const row = deps.db
				.prepare(
					`SELECT email FROM subject_challenges WHERE email = ? AND code = ? AND consumed = 0
					 ORDER BY rowid DESC LIMIT 1`,
				)
				.get(body.email, body.code) as { email: string } | undefined;
			return row?.email;
		}
		return undefined;
	};

	const completeAndMaybeCascade = (
		body: { challenge?: string; email?: string; code?: string },
		audit: (record: AdminAuditRecord) => void,
	): boolean => {
		const verifyingEmail = peekChallengeEmail(body);
		if (!verifyingEmail) return false;
		const ok = handleSubjectVerifyComplete(deps, body);
		if (!ok) return false;

		const oldSubject = deps.subjects.getCurrentSubject();
		if (oldSubject && oldSubject !== verifyingEmail) {
			// #7 change-email cascade. Atomic across claim rewrites, claim deletions, pending
			// endorsement removal, the current_subject pointer update and the audit row, which comes last.
			const cascade = deps.db.transaction(() => {
				const claims_rewritten = deps.claims.rewriteSelfAttestedSubject(oldSubject, verifyingEmail);
				const claims_deleted = deps.claims.deleteByAttestationLevel("email_attested");
				const solicitations_deleted = deps.subjects.deleteAllPendingEndorsementChallenges();
				deps.subjects.setCurrentSubject(verifyingEmail);
				audit({
					action: "subject.change",
					target: verifyingEmail,
					details: { old: oldSubject, claims_rewritten, claims_deleted, solicitations_deleted },
				});
			});
			cascade();
			pendingByCurrent.delete(oldSubject);
		} else {
			if (!oldSubject) deps.subjects.setCurrentSubject(verifyingEmail);
			audit({ action: "subject.verify", target: verifyingEmail });
		}
		return true;
	};

	app.post("/admin/api/subject/verify/start", admin, async (c) => {
		const body = (await readJsonObject(c)) as {
			email?: string;
			method?: "click_through_link" | "code_return";
		};
		const email = body.email ?? deps.subjects.currentSubject();
		const method = body.method ?? "click_through_link";
		const result = await handleSubjectVerifyStart(deps, { email, method });
		if (!result.ok) throw new CairnError("malformed_input", "email and a known method required");
		pendingByCurrent.set(currentKey(), { email, method });
		c.var.audit({ action: "subject.verify_requested", target: email });
		return c.json(result, 202);
	});

	app.post("/admin/api/subject/verify/resend", admin, async (c) => {
		const pending = pendingByCurrent.get(currentKey());
		if (!pending) {
			throw new CairnError("malformed_input", "no pending verification");
		}
		const result = await handleSubjectVerifyStart(deps, pending);
		c.var.audit({ action: "subject.verify_requested", target: pending.email });
		return c.json(result, 202);
	});

	app.post("/admin/api/subject/change-email", admin, async (c) => {
		const body = (await readJsonObject(c)) as { new_email?: string };
		if (!body.new_email || typeof body.new_email !== "string") {
			throw new CairnError("malformed_input", "new_email required");
		}
		// Triggers a fresh challenge against the new address. Per #7 the change takes effect
		// only on successful verification — completion handler detects the email-mismatch and
		// runs the cascade.
		const method = "click_through_link" as const;
		const result = await handleSubjectVerifyStart(deps, { email: body.new_email, method });
		pendingByCurrent.set(currentKey(), { email: body.new_email, method });
		c.var.audit({ action: "subject.verify_requested", target: body.new_email });
		return c.json(result, 202);
	});

	// Completion endpoints — intentionally unauthenticated: the challenge is the credential
	// (per §7.2.1's click-through-link pattern, the candidate clicks from email).
	app.get("/admin/api/subject/verify/complete", (c) => {
		const challenge = c.req.query("challenge");
		const ok = completeAndMaybeCascade({ challenge }, c.var.audit);
		return c.json({ ok }, ok ? 200 : 400);
	});
	app.post("/admin/api/subject/verify/complete", async (c) => {
		const body = (await readJsonObject(c)) as { email?: string; code?: string };
		const ok = completeAndMaybeCascade(body, c.var.audit);
		return c.json({ ok }, ok ? 200 : 400);
	});
}
