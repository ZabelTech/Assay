// #7 admin routes — mounted at /admin/api/*, gated by the admin bearer middleware where
// appropriate. Completion endpoints (verify/complete, endorsement/complete) stay
// unauthenticated because the email-delivered challenge is the credential.
import type { Hono } from "hono";
import type { Mailer } from "../adapters/mailer.js";
import { type AdminAuditDeps, mountAdminAuditRoutes } from "./audit.js";
import { requireAdmin } from "./auth.js";
import { type AdminClaimDeps, mountAdminClaimRoutes } from "./claims.js";
import { type AdminCvDeps, mountAdminCvRoutes } from "./cv.js";
import { type AdminEndorsementDeps, mountAdminEndorsementRoutes } from "./endorsement.js";
import { type AdminSubjectDeps, mountAdminSubjectRoutes } from "./subject.js";
import { type AdminTokenDeps, mountAdminTokenRoutes } from "./tokens.js";

// Each module names what it reads, and the app's deps object has to satisfy all of them.
export type AdminRouteDeps = Omit<
	AdminSubjectDeps &
		AdminClaimDeps &
		AdminEndorsementDeps &
		AdminTokenDeps &
		AdminAuditDeps &
		AdminCvDeps,
	"mailer"
> & { mailer: Mailer | undefined };

// Stands in for the mailer of the routes that send, when none is wired. It fails: a send that
// resolved would let them report a mail that nobody receives.
const MAIL_OFF: Mailer = {
	async send() {
		throw new Error("Mail is off: set MAILER=smtp and SMTP_HOST");
	},
};

export function mountAdminRoutes(app: Hono, deps: AdminRouteDeps): void {
	const admin = requireAdmin(deps.adminTokens);
	const mailDeps = { ...deps, mailer: deps.mailer ?? MAIL_OFF };

	app.get("/admin/api/whoami", admin, (c) => {
		const current = deps.subjects.currentSubject();
		return c.json({
			subject: current,
			verified: deps.subjects.isVerified(current),
		});
	});

	mountAdminSubjectRoutes(app, mailDeps);
	mountAdminClaimRoutes(app, deps);
	mountAdminEndorsementRoutes(app, mailDeps);
	mountAdminTokenRoutes(app, deps);
	mountAdminAuditRoutes(app, deps);
	mountAdminCvRoutes(app, deps);
}
