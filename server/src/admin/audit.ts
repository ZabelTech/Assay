// #7 admin audit-log read (§9.4). The candidate's audit log is never exposed through
// any MCP tool/resource; this admin endpoint is the only read surface.
//
// Two logs are exposed here:
//   - GET /admin/api/audit        — the MCP request log (tool calls, claim_ids_returned).
//   - GET /admin/api/admin_audit  — the candidate's own control-plane actions
//                                   (token issue/revoke, claim CRUD, etc.).
import type { Context, Hono } from "hono";
import { CairnError } from "../domain/errors.js";
import type { AdminAuditRepo } from "../storage/admin_audit.repo.js";
import type { AuditRepo } from "../storage/audit.repo.js";

export interface AdminAuditDeps {
	audit: AuditRepo;
	adminAudit: AdminAuditRepo;
}

const PAGE_DEFAULT = 100;
const PAGE_MAX = 1000;

function pageParams(c: Context): { limit: number; cursor?: number } {
	const rawLimit = c.req.query("limit") ?? String(PAGE_DEFAULT);
	const limit = /^[0-9]+$/.test(rawLimit) ? Number(rawLimit) : 0;
	if (limit < 1 || limit > PAGE_MAX) {
		throw new CairnError("malformed_input", `limit must be a whole number from 1 to ${PAGE_MAX}`);
	}
	const rawCursor = c.req.query("cursor");
	if (rawCursor === undefined) return { limit };
	if (!/^[0-9]{1,15}$/.test(rawCursor)) {
		throw new CairnError("malformed_input", "cursor is not one this server issued");
	}
	return { limit, cursor: Number(rawCursor) };
}

export function mountAdminAuditRoutes(app: Hono, deps: AdminAuditDeps): void {
	app.get("/admin/api/audit", (c) => {
		return c.json(
			deps.audit.page({
				...pageParams(c),
				token_id: c.req.query("token_id"),
				since: c.req.query("since"),
				tool: c.req.query("tool"),
			}),
		);
	});

	app.get("/admin/api/admin_audit", (c) => {
		return c.json(
			deps.adminAudit.page({
				...pageParams(c),
				action: c.req.query("action"),
				since: c.req.query("since"),
			}),
		);
	});
}
