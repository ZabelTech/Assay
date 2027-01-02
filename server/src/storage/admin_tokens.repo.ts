// #7 admin auth — bearer-token credential storage for the candidate-facing admin API.
// SHA-256 hashed at rest, mirrors the MCP TokensRepo pattern but stays on a separate surface:
// admin tokens MUST NOT authenticate /mcp requests and MCP tokens MUST NOT authenticate /admin/api.
import { createHash, randomBytes } from "node:crypto";
import type { Database } from "better-sqlite3";

// An admin token stops working 90 days after it was made. The end is derived from the
// creation time, so there is no second column that could disagree.
export const ADMIN_TOKEN_LIFETIME_MS = 90 * 86400_000;

export type AdminTokenStatus = "valid" | "invalid" | "revoked" | "expired";

// The one moment the token can be read: the table keeps its hash only.
export interface IssuedAdminToken {
	token: string;
	token_id: string;
	expires_at: string;
}

// What `list` shows of a token. Never the token and never the whole hash.
export interface AdminTokenInfo {
	token_id: string;
	created_at: string;
	expires_at: string | null; // null when the creation time cannot be read
	state: "active" | "expired" | "revoked";
}

export class AdminTokensRepo {
	constructor(private db: Database) {}

	issue(now = Date.now()): IssuedAdminToken {
		// 16 random bytes = 128 bits, base64url for header-safe transport.
		const token = randomBytes(16).toString("base64url");
		this.db
			.prepare(`INSERT INTO admin_tokens (token_hash, created_at, revoked) VALUES (?, ?, 0)`)
			.run(hashToken(token), new Date(now).toISOString());
		return {
			token,
			token_id: adminTokenId(token),
			expires_at: new Date(now + ADMIN_TOKEN_LIFETIME_MS).toISOString(),
		};
	}

	check(token: string, now = Date.now()): AdminTokenStatus {
		const row = this.db
			.prepare(`SELECT created_at, revoked FROM admin_tokens WHERE token_hash = ?`)
			.get(hashToken(token)) as { created_at: string; revoked: number } | undefined;
		if (!row) return "invalid";
		if (row.revoked === 1) return "revoked";
		return isAlive(row.created_at, now) ? "valid" : "expired";
	}

	list(now = Date.now()): AdminTokenInfo[] {
		const rows = this.db
			.prepare(
				`SELECT token_hash, created_at, revoked FROM admin_tokens ORDER BY created_at, token_hash`,
			)
			.all() as { token_hash: string; created_at: string; revoked: number }[];
		return rows.map((r) => {
			const end = endOf(r.created_at);
			return {
				token_id: r.token_hash.slice(0, 12),
				created_at: r.created_at,
				expires_at: Number.isNaN(end.getTime()) ? null : end.toISOString(),
				state: r.revoked === 1 ? "revoked" : isAlive(r.created_at, now) ? "active" : "expired",
			};
		});
	}

	// Replaces every admin token by one new token. Both happen or neither does.
	rotate(now = Date.now()): IssuedAdminToken & { revoked: number } {
		return this.db.transaction(() => {
			const revoked = this.revokeAll();
			return { ...this.issue(now), revoked };
		})();
	}

	// Returns how many tokens it revoked.
	revokeAll(): number {
		return this.db.prepare(`UPDATE admin_tokens SET revoked = 1 WHERE revoked = 0`).run().changes;
	}
}

// An invalid date when the creation time cannot be read.
function endOf(created_at: string): Date {
	return new Date(Date.parse(created_at) + ADMIN_TOKEN_LIFETIME_MS);
}

// The comparison is false for an invalid date, so such a token counts as expired.
function isAlive(created_at: string, now: number): boolean {
	return endOf(created_at).getTime() > now;
}

// What logs and audit rows may show of an admin token: the first 12 hex characters of its
// hash. It identifies the token and cannot be used to authenticate.
export function adminTokenId(token: string): string {
	return hashToken(token).slice(0, 12);
}

function hashToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}
