// #7 admin auth — `Authorization: Bearer <admin-token>` middleware for /admin/api/*.
// Strictly separate from MCP token auth: admin tokens MUST NOT authenticate /mcp requests, and
// MCP tokens (`?t=`, `/t/`, or `Authorization: Bearer` for an MCP token) MUST NOT authenticate here.
import type { Context, MiddlewareHandler } from "hono";
import { CairnError } from "../domain/errors.js";
import type { AdminTokensRepo } from "../storage/admin_tokens.repo.js";

// Local-dev escape hatch: when DEV_BYPASS_ADMIN_AUTH is truthy, the middleware
// admits every request without checking the bearer. Intended for running the
// web frontend at /app on a developer's machine; index.ts logs a loud warning
// at startup so this can't silently end up in a deployed config.
export function isAdminAuthBypassed(env: NodeJS.ProcessEnv = process.env): boolean {
	const v = env.DEV_BYPASS_ADMIN_AUTH;
	return v === "1" || v === "true";
}

export function requireAdmin(adminTokens: AdminTokensRepo): MiddlewareHandler {
	return async (c, next) => {
		if (isAdminAuthBypassed()) {
			await next();
			return;
		}
		const header = c.req.header("authorization") ?? "";
		const match = /^Bearer\s+(.+)$/i.exec(header);
		if (!match) return unauthorized(c, "missing admin bearer");
		const token = (match[1] ?? "").trim();
		const status = adminTokens.check(token);
		if (status !== "valid") return unauthorized(c, "admin token not accepted");
		await next();
	};
}

function unauthorized(c: Context, message: string) {
	const err = new CairnError("unauthorized_admin", message);
	return c.json({ error: err.toRpcError() }, 401);
}
