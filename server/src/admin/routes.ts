// #7 admin routes — mounted at /admin/api/*, gated by the admin bearer middleware where
// appropriate. Completion endpoints (verify/complete, endorsement/complete) stay
// unauthenticated because the email-delivered challenge is the credential.
import type { Hono } from "hono";
import { type AdminAuditDeps, mountAdminAuditRoutes } from "./audit.js";
import { requireAdmin } from "./auth.js";
import { type AdminClaimDeps, mountAdminClaimRoutes } from "./claims.js";
import { type AdminCvDeps, mountAdminCvRoutes } from "./cv.js";
import { type AdminEndorsementDeps, mountAdminEndorsementRoutes } from "./endorsement.js";
import { type AdminSubjectDeps, mountAdminSubjectRoutes } from "./subject.js";
import { type AdminTokenDeps, mountAdminTokenRoutes } from "./tokens.js";

// Each module names what it reads, and the app's deps object has to satisfy all of them.
export type AdminRouteDeps = AdminSubjectDeps &
	AdminClaimDeps &
	AdminEndorsementDeps &
	AdminTokenDeps &
	AdminAuditDeps &
	AdminCvDeps;

export function mountAdminRoutes(app: Hono, deps: AdminRouteDeps): void {
	const admin = requireAdmin(deps.adminTokens);

	app.get("/admin/api/whoami", admin, (c) => {
		const current = deps.subjects.currentSubject();
		return c.json({
			subject: current,
			verified: deps.subjects.isVerified(current),
		});
	});

	mountAdminSubjectRoutes(app, deps);
	mountAdminClaimRoutes(app, deps);
	mountAdminEndorsementRoutes(app, deps);
	mountAdminTokenRoutes(app, deps);
	mountAdminAuditRoutes(app, deps);
	mountAdminCvRoutes(app, deps);
}
