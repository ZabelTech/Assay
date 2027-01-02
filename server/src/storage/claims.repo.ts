// Claim writes share validation and the §12 64 KiB cap.
import { isDeepStrictEqual } from "node:util";
import type { Database } from "better-sqlite3";
import { z } from "zod";
import { CairnError } from "../domain/errors.js";
import type { Claim } from "../domain/types.js";
import { parseClaim, parseSince } from "../domain/validators.js";

const MAX_CLAIM_BYTES = 64 * 1024;

export class ClaimsRepo {
	constructor(private db: Database) {}

	// Every rule of the write, without the write. Returns the claim as it would be stored. A caller
	// that asks somebody else to agree to a claim runs this first.
	check(input: Claim): Claim {
		const id = typeof input?.claim_id === "string" ? input.claim_id : undefined;
		const claimName = `claim ${id ?? "(no claim_id)"}`.replace(/[\r\n\u2028\u2029]+/g, " ");
		const stored = id === undefined ? undefined : this.get(id);
		if (
			stored?.attestation.level === "email_attested" &&
			!isDeepStrictEqual(input.value, stored.value)
		) {
			throw new CairnError(
				"immutable_field",
				`${claimName}: value is immutable on email_attested claims; delete and re-solicit to change`,
				{ claim_id: stored.claim_id, field: "value" },
			);
		}

		let claim: Claim;
		try {
			claim = parseClaim(input);
		} catch (err) {
			if (!(err instanceof z.ZodError)) throw err;
			const issues = err.issues
				.map((issue) => `${issue.path.join(".") || "claim"}: ${issue.message}`)
				.join("; ");
			const message = `${claimName}: ${issues}`;
			throw new CairnError("malformed_input", message.replace(/[\r\n\u2028\u2029]+/g, " "));
		}
		if (claim.attestation.level === "derived") {
			throw new CairnError(
				"malformed_input",
				`${claimName}: attestation.level: a derived claim is never stored`,
			);
		}
		const body = JSON.stringify(claim);
		const bytes = Buffer.byteLength(body);
		if (bytes > MAX_CLAIM_BYTES) {
			throw new CairnError(
				"malformed_input",
				`${claimName}: body: exceeds size limit (${bytes} > ${MAX_CLAIM_BYTES} bytes)`,
			);
		}
		// The rules of the table read the body with SQLite, which refuses more than 1000 levels.
		const json = this.db.prepare(`SELECT json_valid(?) AS readable`).get(body) as {
			readable: number;
		};
		if (json.readable !== 1) {
			throw new CairnError("malformed_input", `${claimName}: body: nested too deeply`);
		}
		return JSON.parse(body) as Claim;
	}

	insert(input: Claim): Claim {
		return this.db
			.transaction(() => {
				const claim = this.check(input);
				this.db
					.prepare(
						`INSERT OR REPLACE INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body)
						 VALUES (?, ?, ?, ?, ?, ?, ?)`,
					)
					.run(
						claim.claim_id,
						claim.subject,
						claim.type,
						claim.visibility,
						claim.created_at,
						claim.updated_at,
						JSON.stringify(claim),
					);
				return claim;
			})
			.immediate();
	}

	update(claim_id: string, mutate: (existing: Claim) => Claim): Claim | undefined {
		// Take the write lock before reading so a second connection cannot change the claim in between.
		return this.db
			.transaction(() => {
				const existing = this.get(claim_id);
				if (!existing) return undefined;
				return this.insert({ ...mutate(existing), claim_id });
			})
			.immediate();
	}

	get(claim_id: string): Claim | undefined {
		const row = this.db.prepare(`SELECT body FROM claims WHERE claim_id = ?`).get(claim_id) as
			| { body: string }
			| undefined;
		return row ? (JSON.parse(row.body) as Claim) : undefined;
	}

	delete(claim_id: string): boolean {
		const info = this.db.prepare(`DELETE FROM claims WHERE claim_id = ?`).run(claim_id);
		return info.changes > 0;
	}

	rewriteSelfAttestedSubject(oldEmail: string, newEmail: string, now = Date.now()): number {
		// #7 change-email cascade: `self_attested` claim subjects are rewritten atomically.
		// A reader that asks for changes since a date must see them, so `updated_at` moves too.
		// Returns the number of claims rewritten.
		// `email_attested` claims are bound to the subject at endorsement time (§4) and
		// must be removed via deleteByAttestationLevel("email_attested") instead.
		return this.db
			.transaction(() => {
				const rows = this.db.prepare(`SELECT body FROM claims WHERE subject = ?`).all(oldEmail) as {
					body: string;
				}[];
				const claims = rows
					.map((row) => JSON.parse(row.body) as Claim)
					.filter((claim) => claim.attestation.level === "self_attested");
				const updated_at = new Date(now).toISOString();
				for (const claim of claims) this.insert({ ...claim, subject: newEmail, updated_at });
				return claims.length;
			})
			.immediate();
	}

	// How many claims deleteByAttestationLevel would remove.
	countByAttestationLevel(level: "self_attested" | "email_attested" | "derived"): number {
		const row = this.db
			.prepare(
				`SELECT COUNT(*) AS n FROM claims WHERE json_extract(body, '$.attestation.level') = ?`,
			)
			.get(level) as { n: number };
		return row.n;
	}

	deleteByAttestationLevel(level: "self_attested" | "email_attested" | "derived"): number {
		// #7 change-email cascade: remove every claim whose attestation level matches.
		// Walks all rows because attestation is stored only inside `body` JSON.
		const rows = this.db.prepare(`SELECT claim_id, body FROM claims`).all() as {
			claim_id: string;
			body: string;
		}[];
		const toDelete: string[] = [];
		for (const row of rows) {
			const claim = JSON.parse(row.body) as Claim;
			if (claim.attestation.level === level) toDelete.push(row.claim_id);
		}
		const stmt = this.db.prepare(`DELETE FROM claims WHERE claim_id = ?`);
		const tx = this.db.transaction((ids: string[]) => {
			for (const id of ids) stmt.run(id);
		});
		tx(toDelete);
		return toDelete.length;
	}

	list(
		opts: {
			type?: string;
			since?: string;
			limit?: number;
			cursor?: string;
			visibility?: string[];
		} = {},
	): Claim[] {
		const clauses: string[] = [];
		const params: unknown[] = [];
		if (opts.type) {
			clauses.push("type = ?");
			params.push(opts.type);
		}
		if (opts.since !== undefined) {
			clauses.push("updated_at >= ?");
			try {
				params.push(parseSince(opts.since));
			} catch (err) {
				if (!(err instanceof z.ZodError)) throw err;
				throw new CairnError(
					"malformed_input",
					"since must be an ISO 8601 date or a datetime with Z or an offset",
				);
			}
		}
		if (opts.cursor) {
			const decoded = decodeCursor(opts.cursor);
			clauses.push("(created_at > ? OR (created_at = ? AND claim_id > ?))");
			params.push(decoded.created_at, decoded.created_at, decoded.claim_id);
		}
		if (opts.visibility && opts.visibility.length > 0) {
			const placeholders = opts.visibility.map(() => "?").join(",");
			clauses.push(`visibility IN (${placeholders})`);
			params.push(...opts.visibility);
		}
		if (opts.limit !== undefined && !(Number.isSafeInteger(opts.limit) && opts.limit > 0)) {
			throw new CairnError("malformed_input", "limit must be a positive whole number");
		}
		const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
		const limitClause = opts.limit === undefined ? "" : "LIMIT ?";
		if (opts.limit !== undefined) params.push(opts.limit);
		const rows = this.db
			.prepare(`SELECT body FROM claims ${where} ORDER BY created_at, claim_id ${limitClause}`)
			.all(...params) as { body: string }[];
		return rows.map((r) => JSON.parse(r.body) as Claim);
	}
}

export function encodeCursor(claim: Claim): string {
	return Buffer.from(`${claim.created_at}|${claim.claim_id}`).toString("base64url");
}

export function decodeCursor(cursor: string): { created_at: string; claim_id: string } {
	const decoded = Buffer.from(cursor, "base64url").toString("utf8");
	const idx = decoded.indexOf("|");
	if (idx === -1) throw new CairnError("malformed_input", "invalid cursor");
	return { created_at: decoded.slice(0, idx), claim_id: decoded.slice(idx + 1) };
}
