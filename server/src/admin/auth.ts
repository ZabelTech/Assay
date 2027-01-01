// #7 admin auth — `Authorization: Bearer <admin-token>` middleware for /admin/api/*.
// Strictly separate from MCP token auth: admin tokens MUST NOT authenticate /mcp requests, and
// MCP tokens (`?t=`, `/t/`, or `Authorization: Bearer` for an MCP token) MUST NOT authenticate here.
import type { MiddlewareHandler } from "hono";
import { CairnError } from "../domain/errors.js";
import type { AdminTokensRepo } from "../storage/admin_tokens.repo.js";

export function requireAdmin(adminTokens: AdminTokensRepo): MiddlewareHandler {
	return async (c, next) => {
		const header = c.req.header("authorization") ?? "";
		const match = /^Bearer\s+(.+)$/i.exec(header);
		if (!match) throw new CairnError("unauthorized_admin", "missing admin bearer");
		const token = (match[1] ?? "").trim();
		const status = adminTokens.check(token);
		if (status !== "valid") {
			throw new CairnError("unauthorized_admin", "admin token not accepted");
		}
		await next();
	};
}
