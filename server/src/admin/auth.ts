// #7 admin auth — `Authorization: Bearer <admin-token>` middleware for /admin/api/*.
// Strictly separate from MCP token auth: admin tokens MUST NOT authenticate /mcp requests, and
// MCP tokens (`?t=`, `/t/`, or `Authorization: Bearer` for an MCP token) MUST NOT authenticate here.
import type { MiddlewareHandler } from "hono";
import { CairnError } from "../domain/errors.js";
import type { AdminAuditRecord } from "../storage/admin_audit.repo.js";
import { type AdminTokensRepo, adminTokenId } from "../storage/admin_tokens.repo.js";

declare module "hono" {
	interface ContextVariableMap {
		// Set by requireAdmin when the token is accepted. The id of the token, never the token.
		adminTokenId?: string;
		// Set by the audit writer in routes.ts. A handler calls it at the place of the change,
		// as the last statement of its transaction if it has one, to name what it did.
		audit: (record: AdminAuditRecord) => void;
	}
}

export function requireAdmin(deps: {
	adminTokens: AdminTokensRepo;
	now: () => number;
}): MiddlewareHandler {
	return async (c, next) => {
		const header = c.req.header("authorization") ?? "";
		const match = /^Bearer\s+(.+)$/i.exec(header);
		if (!match) throw new CairnError("unauthorized_admin", "missing admin bearer");
		const token = (match[1] ?? "").trim();
		const status = deps.adminTokens.check(token, deps.now());
		if (status === "expired") {
			throw new CairnError("unauthorized_admin", "admin token expired; run cairn admin rotate");
		}
		if (status !== "valid") {
			throw new CairnError("unauthorized_admin", "admin token not accepted");
		}
		c.set("adminTokenId", adminTokenId(token));
		await next();
	};
}
