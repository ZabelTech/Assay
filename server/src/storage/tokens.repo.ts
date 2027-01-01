// Opaque token storage. 128-bit entropy on issue; status check returns valid/expired/revoked/invalid.
import { createHash, randomBytes } from "node:crypto";
import type { Database } from "better-sqlite3";
import { CairnError } from "../domain/errors.js";
import type { TokenRecord, TokenStatus } from "../domain/types.js";

// A token expiring more than a year out is almost always a misconfiguration —
// recipients should re-engage the candidate for fresh permission. Tightening the
// upper bound also limits damage from a leaked token.
export const MAX_TOKEN_LIFETIME_MS = 365 * 86400_000;

// The one rule for the life of a reader token: what is wrong with an expiry, or nothing.
// Every entry asks it before it issues.
export function tokenExpiryError(expiresAtMs: number, nowMs: number): string | undefined {
	if (Number.isNaN(expiresAtMs)) return "expires_at must be an ISO 8601 timestamp";
	if (expiresAtMs <= nowMs) return "expires_at must be in the future";
	if (expiresAtMs - nowMs > MAX_TOKEN_LIFETIME_MS) {
		return `expires_at must be within ${MAX_TOKEN_LIFETIME_MS / 86400_000} days`;
	}
	return undefined;
}

export class TokensRepo {
	constructor(private db: Database) {}

	issue(
		opts: { expires_at: string; audience_hint?: string; purpose?: string },
		now = Date.now(),
	): { token: string; token_id: string } {
		// Whoever calls: no row may outlive the rule. A time in the past is allowed here, because
		// such a token opens nothing; the entries refuse it themselves.
		const expiresAtMs = Date.parse(opts.expires_at);
		const problem = expiresAtMs <= now ? undefined : tokenExpiryError(expiresAtMs, now);
		if (problem) throw new CairnError("malformed_input", problem);
		// 16 random bytes = 128 bits, encoded base64url for URL-safe transport.
		const token = randomBytes(16).toString("base64url");
		const token_id = randomBytes(8).toString("hex");
		const token_hash = hashToken(token);
		this.db
			.prepare(
				`INSERT INTO tokens (token_id, token_hash, expires_at, audience_hint, purpose, revoked, created_at)
				 VALUES (?, ?, ?, ?, ?, 0, ?)`,
			)
			.run(
				token_id,
				token_hash,
				opts.expires_at,
				opts.audience_hint ?? null,
				opts.purpose ?? null,
				new Date(now).toISOString(),
			);
		return { token, token_id };
	}

	// Returns false when no token has this id. A token that is already revoked counts as found.
	revoke(token_id: string): boolean {
		return (
			this.db.prepare(`UPDATE tokens SET revoked = 1 WHERE token_id = ?`).run(token_id).changes > 0
		);
	}

	// #7 admin list: returns all rows (active + revoked) so the candidate has audit context
	// over previously-issued tokens, not only currently-valid ones.
	list(): TokenRecord[] {
		const rows = this.db
			.prepare(
				`SELECT token_id, expires_at, audience_hint, purpose, revoked, created_at
				 FROM tokens ORDER BY created_at, token_id`,
			)
			.all() as Array<{
			token_id: string;
			expires_at: string;
			audience_hint: string | null;
			purpose: string | null;
			revoked: number;
			created_at: string;
		}>;
		return rows.map((r) => ({
			token_id: r.token_id,
			expires_at: r.expires_at,
			audience_hint: r.audience_hint ?? undefined,
			purpose: r.purpose ?? undefined,
			revoked: r.revoked === 1,
			created_at: r.created_at,
		}));
	}

	check(token: string): TokenStatus {
		const row = this.db
			.prepare(
				`SELECT token_id, expires_at, audience_hint, purpose, revoked, created_at
				 FROM tokens WHERE token_hash = ?`,
			)
			.get(hashToken(token)) as
			| {
					token_id: string;
					expires_at: string;
					audience_hint: string | null;
					purpose: string | null;
					revoked: number;
					created_at: string;
			  }
			| undefined;
		if (!row) return { kind: "invalid" };
		const record: TokenRecord = {
			token_id: row.token_id,
			expires_at: row.expires_at,
			audience_hint: row.audience_hint ?? undefined,
			purpose: row.purpose ?? undefined,
			revoked: row.revoked === 1,
			created_at: row.created_at,
		};
		if (record.revoked) return { kind: "revoked", record };
		// An expiry that cannot be read counts as passed.
		if (!(new Date(record.expires_at).getTime() > Date.now())) return { kind: "expired", record };
		return { kind: "valid", record };
	}
}

function hashToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}
