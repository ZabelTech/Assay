// #7 admin routes — mounted at /admin/api/*, closed by default: one gate asks for the admin bearer
// on every path except the completion endpoints in OPEN_ADMIN_ROUTES.
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { routePath } from "hono/route";
import type { Mailer } from "../adapters/mailer.js";
import { CairnError } from "../domain/errors.js";
import { clientIp } from "../mcp/client_ip.js";
import type { AdminAuditRepo } from "../storage/admin_audit.repo.js";
import type { AdminTokensRepo } from "../storage/admin_tokens.repo.js";
import { type AdminAuditDeps, mountAdminAuditRoutes } from "./audit.js";
import { requireAdmin } from "./auth.js";
import { type AdminClaimDeps, mountAdminClaimRoutes } from "./claims.js";
import { type AdminCvDeps, mountAdminCvRoutes } from "./cv.js";
import { type AdminEndorsementDeps, mountAdminEndorsementRoutes } from "./endorsement.js";
import { type AdminSubjectDeps, mountAdminSubjectRoutes } from "./subject.js";
import { type AdminTokenDeps, mountAdminTokenRoutes } from "./tokens.js";

// What this file itself reads: the gate, the audit writer and the clock.
interface AdminDoorDeps {
	adminTokens: AdminTokensRepo;
	adminAudit: AdminAuditRepo;
	clientIpHeader?: string;
	now: () => number;
}

// Each module names what it reads, and the app's deps object has to satisfy all of them.
export type AdminRouteDeps = Omit<
	AdminDoorDeps &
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

// Open by design: the mailed challenge is the credential. Every other method and path under
// /admin/api/ needs the admin token, including routes added later. The reason for each entry
// stands in server/test/integration/admin/gate.test.ts and must be added there too.
export const OPEN_ADMIN_ROUTES: ReadonlySet<string> = new Set([
	"GET /admin/api/subject/verify/complete",
	"POST /admin/api/subject/verify/complete",
	"GET /admin/api/endorsement/complete",
]);

// A POST that stores nothing leaves no audit row. Every other method than GET and HEAD does. The
// reason for each entry stands in server/test/integration/admin/audit-writer.test.ts and must be
// added there too.
const READ_ONLY_POSTS: ReadonlySet<string> = new Set(["POST /admin/api/cv/compose"]);

export const ADMIN_MAX_BODY_BYTES = 128 * 1024;

export function mountAdminRoutes(app: Hono, deps: AdminRouteDeps): void {
	const admin = requireAdmin(deps);
	const mailDeps = { ...deps, mailer: deps.mailer ?? MAIL_OFF };

	// In front of every route. The match is exact, so a spelling nobody listed needs the token.
	app.use("/admin/api/*", (c, next) =>
		OPEN_ADMIN_ROUTES.has(`${c.req.method} ${c.req.path}`) ? next() : admin(c, next),
	);
	// Behind the gate: the limit reads a body that has no Content-Length, the gate needs none.
	app.use(
		"/admin/api/*",
		bodyLimit({
			maxSize: ADMIN_MAX_BODY_BYTES,
			// The one admin answer that sets its own status: the status table has no 413.
			onError: (c) => {
				const tooLarge = new CairnError("malformed_input", "request body exceeds size limit");
				return c.json({ error: tooLarge.toRpcError() }, 413);
			},
		}),
	);

	// The one place that writes admin_audit for a request. A handler names what it did with
	// c.var.audit(...); a request with the admin token that may have changed something and named
	// nothing gets a row from its method and route. What the gate (401) or the limit (413) refused
	// never gets here.
	app.use("/admin/api/*", async (c, next) => {
		const tokenId = c.get("adminTokenId");
		// Who: only for a request that carried the admin token. The address of somebody who
		// clicked a mailed link is not kept.
		const who = tokenId ? { token_id: tokenId, ip: clientIp(c, deps.clientIpHeader) } : {};
		let named = false;
		c.set("audit", (record) => {
			named = true;
			deps.adminAudit.record({ ...record, details: { ...record.details, ...who } });
		});
		await next();
		// Also reached when the handler threw: the status is then what the error handler answered.
		const action = `${c.req.method} ${routePath(c, -1)}`;
		const reads = c.req.method === "GET" || c.req.method === "HEAD" || READ_ONLY_POSTS.has(action);
		if (named || !tokenId || reads) return;
		deps.adminAudit.record({
			action,
			target: c.req.path,
			details: { status: c.res.status, ...who },
		});
	});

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
