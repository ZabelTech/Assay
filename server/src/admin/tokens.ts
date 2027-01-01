// #7 admin token API — issue / list / revoke. Issuance gated on subject verification.
// List returns both active and revoked tokens (audit context). Default expiry 90 days,
// caller-overridable within the one rule in storage/tokens.repo.ts.
import type { Database } from "better-sqlite3";
import type { Hono } from "hono";
import { CairnError } from "../domain/errors.js";
import type { SubjectRepo } from "../storage/subject.repo.js";
import { type TokensRepo, tokenExpiryError } from "../storage/tokens.repo.js";
import { readJsonObject } from "./body.js";

export interface AdminTokenDeps {
	db: Database;
	subjects: SubjectRepo;
	tokens: TokensRepo;
	now: () => number;
}

const NINETY_DAYS_MS = 90 * 86400_000;

export function mountAdminTokenRoutes(app: Hono, deps: AdminTokenDeps): void {
	const requireVerifiedSubject = (): void => {
		const current = deps.subjects.currentSubject();
		if (!deps.subjects.isVerified(current)) {
			throw new CairnError(
				"precondition_failed_verification",
				"subject verification required before token issuance",
			);
		}
	};

	app.post("/admin/api/tokens", async (c) => {
		requireVerifiedSubject();
		const body = (await readJsonObject(c)) as {
			expires_at?: string;
			audience_hint?: string;
			purpose?: string;
		};
		for (const field of ["expires_at", "audience_hint", "purpose"] as const) {
			if (body[field] !== undefined && typeof body[field] !== "string") {
				throw new CairnError("malformed_input", `${field} must be a string`);
			}
		}
		const now = deps.now();
		const expires_at = body.expires_at ?? new Date(now + NINETY_DAYS_MS).toISOString();
		const problem = tokenExpiryError(Date.parse(expires_at), now);
		if (problem) throw new CairnError("malformed_input", problem);
		const opts = { expires_at, audience_hint: body.audience_hint, purpose: body.purpose };
		// The audit row comes last: when it cannot be written, no token is issued.
		const { token, token_id } = deps.db.transaction(() => {
			const issued = deps.tokens.issue(opts, now);
			c.var.audit({ action: "token.issue", target: issued.token_id, details: opts });
			return issued;
		})();
		return c.json(
			{
				token,
				token_id,
				expires_at,
				audience_hint: body.audience_hint,
				purpose: body.purpose,
			},
			201,
		);
	});

	app.get("/admin/api/tokens", (c) => {
		return c.json({ tokens: deps.tokens.list() });
	});

	app.delete("/admin/api/tokens/:token_id", (c) => {
		const token_id = c.req.param("token_id");
		// The audit row comes last: when it cannot be written, the token is not revoked.
		deps.db.transaction(() => {
			// "Revoked" for a mistyped id would leave the real token alive.
			if (!deps.tokens.revoke(token_id)) throw new CairnError("claim_not_found", "token not found");
			c.var.audit({ action: "token.revoke", target: token_id });
		})();
		return c.body(null, 204);
	});
}
