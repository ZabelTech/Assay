// Subject verification state + per-challenge records. §4.1 + §7.2.1.
import { randomBytes } from "node:crypto";
import type { Database } from "better-sqlite3";

const HOUR_MS = 3_600_000;
// How long a mailed link for the subject can be used.
const SUBJECT_LINK_HOURS = 24;
// How long a mailed link for an endorser can be used.
const ENDORSEMENT_LINK_HOURS = 30 * 24;
// How long the row of a link stays after the link has ended or was used for an endorsement. It holds
// an address, which can belong to somebody else.
const LINK_ROW_KEPT_HOURS = 30 * 24;

const hoursBefore = (now: number, hours: number): string =>
	new Date(now - hours * HOUR_MS).toISOString();

export class SubjectRepo {
	constructor(private db: Database) {}

	seedSubject(email: string): void {
		// #7 admin bootstrap: the initial subject is set by an admin out-of-band.
		// Idempotent — does not touch verification state on existing rows.
		// Sets `current_subject` to this email IFF no current subject is set yet.
		this.db
			.prepare(
				`INSERT INTO subjects (email, verified, verified_at, challenge_method)
				 VALUES (?, 0, NULL, NULL)
				 ON CONFLICT(email) DO NOTHING`,
			)
			.run(email);
		this.db
			.prepare(`INSERT INTO current_subject (id, email) VALUES (1, ?) ON CONFLICT(id) DO NOTHING`)
			.run(email);
	}

	getCurrentSubject(): string | null {
		const row = this.db.prepare(`SELECT email FROM current_subject WHERE id = 1`).get() as
			| { email: string }
			| undefined;
		return row?.email ?? null;
	}

	// Who the subject is now. The SUBJECT setting only names the subject of a new database.
	currentSubject(): string {
		const email = this.getCurrentSubject();
		if (email === null) {
			throw new Error(
				"no subject is set: set SUBJECT, or run `cairn admin bootstrap --subject <email>`",
			);
		}
		return email;
	}

	setCurrentSubject(email: string): void {
		// #7 change-email: atomic pointer update. The caller is responsible for the rest of
		// the cascade (claim rewrites, email_attested removal, pending solicitation removal).
		this.db
			.prepare(
				`INSERT INTO current_subject (id, email) VALUES (1, ?)
				 ON CONFLICT(id) DO UPDATE SET email = excluded.email`,
			)
			.run(email);
	}

	// How many requests deleteAllPendingEndorsementChallenges would remove.
	countPendingEndorsementChallenges(): number {
		const row = this.db
			.prepare(`SELECT COUNT(*) AS n FROM endorsement_challenges WHERE consumed = 0`)
			.get() as { n: number };
		return row.n;
	}

	deleteAllPendingEndorsementChallenges(): number {
		// #7 change-email cascade: pending solicitations were initiated under the old subject
		// context and are no longer meaningful. Returns how many were deleted.
		return this.db.prepare(`DELETE FROM endorsement_challenges WHERE consumed = 0`).run().changes;
	}

	isVerified(email: string): boolean {
		const row = this.db.prepare(`SELECT verified FROM subjects WHERE email = ?`).get(email) as
			| { verified: number }
			| undefined;
		return row?.verified === 1;
	}

	// When and how an address was verified. Both are null while it is not.
	verificationOf(email: string): {
		verified: boolean;
		verified_at: string | null;
		challenge_method: string | null;
	} {
		const row = this.db
			.prepare(
				`SELECT verified_at, challenge_method FROM subjects WHERE email = ? AND verified = 1`,
			)
			.get(email) as { verified_at: string | null; challenge_method: string | null } | undefined;
		return row
			? { verified: true, ...row }
			: { verified: false, verified_at: null, challenge_method: null };
	}

	markVerified(email: string, opts: { challenge_method: string }, now = Date.now()): void {
		this.db
			.prepare(
				`INSERT INTO subjects (email, verified, verified_at, challenge_method)
				 VALUES (?, 1, ?, ?)
				 ON CONFLICT(email) DO UPDATE SET verified = 1, verified_at = excluded.verified_at, challenge_method = excluded.challenge_method`,
			)
			.run(email, new Date(now).toISOString(), opts.challenge_method);
	}

	// Returns the challenge of a new link. It replaces every older link, so at most one is open.
	createChallenge(email: string, now = Date.now()): string {
		const challenge = randomBytes(16).toString("base64url");
		this.db.transaction(() => {
			this.db.prepare(`UPDATE subject_challenges SET consumed = 1 WHERE consumed = 0`).run();
			this.db
				.prepare(
					`INSERT INTO subject_challenges (challenge, email, method, code, created_at, consumed)
					 VALUES (?, ?, 'click_through_link', NULL, ?, 0)`,
				)
				.run(challenge, email, new Date(now).toISOString());
			this.deleteOldLinkRows(now);
		})();
		return challenge;
	}

	// The rows of both kinds of links. The claim of a completed endorsement stays.
	deleteOldLinkRows(now = Date.now()): void {
		// Every link has ended 24 hours after its mail at the latest, so the age of the row decides alone.
		this.db
			.prepare(`DELETE FROM subject_challenges WHERE created_at <= ?`)
			.run(hoursBefore(now, SUBJECT_LINK_HOURS + LINK_ROW_KEPT_HOURS));
		// The second rule also takes a request that was completed before `completed_at` existed.
		this.db
			.prepare(`DELETE FROM endorsement_challenges WHERE completed_at <= ? OR created_at <= ?`)
			.run(
				hoursBefore(now, LINK_ROW_KEPT_HOURS),
				hoursBefore(now, ENDORSEMENT_LINK_HOURS + LINK_ROW_KEPT_HOURS),
			);
	}

	// The address that an open link was mailed to. Reads only.
	peekChallenge(challenge: string, now = Date.now()): string | undefined {
		const row = this.db
			.prepare(
				`SELECT email FROM subject_challenges WHERE challenge = ? AND consumed = 0 AND created_at > ?`,
			)
			.get(challenge, hoursBefore(now, SUBJECT_LINK_HOURS)) as { email: string } | undefined;
		return row?.email;
	}

	// The address of the newest link that nobody used, also when the link is too old to work.
	newestOpenChallengeEmail(): string | undefined {
		const row = this.db
			.prepare(
				`SELECT email FROM subject_challenges WHERE consumed = 0 ORDER BY rowid DESC LIMIT 1`,
			)
			.get() as { email: string } | undefined;
		return row?.email;
	}

	consumeChallenge(challenge: string, now = Date.now()): { email: string } | undefined {
		// Atomic compare-and-swap via UPDATE ... WHERE consumed = 0 RETURNING. Two
		// concurrent callers can both observe `consumed = 0` in a separate SELECT,
		// then both flip the flag and both believe they consumed the challenge —
		// the single-statement form has SQLite serialize the write. The age limit stands in
		// the same statement, so a link cannot pass a check and end before the write.
		return this.db
			.prepare(
				`UPDATE subject_challenges SET consumed = 1
				 WHERE challenge = ? AND consumed = 0 AND created_at > ?
				 RETURNING email`,
			)
			.get(challenge, hoursBefore(now, SUBJECT_LINK_HOURS)) as { email: string } | undefined;
	}

	createEndorsementChallenge(
		opts: {
			endorser_email: string;
			endorser_name?: string;
			value: unknown;
			// #7 Phase 5: optional caller-provided solicitation_id. When omitted (legacy callers),
			// a fresh id is generated so list-by-id is always possible.
			solicitation_id?: string;
		},
		now = Date.now(),
	): { challenge: string; solicitation_id: string } {
		const challenge = randomBytes(16).toString("base64url");
		const solicitation_id = opts.solicitation_id ?? `sol_${randomBytes(8).toString("hex")}`;
		const created_at = new Date(now).toISOString();
		this.db
			.prepare(
				`INSERT INTO endorsement_challenges (challenge, endorser_email, endorser_name, value_json, created_at, consumed, solicitation_id, solicited_at)
				 VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
			)
			.run(
				challenge,
				opts.endorser_email,
				opts.endorser_name ?? null,
				JSON.stringify(opts.value),
				created_at,
				solicitation_id,
				created_at,
			);
		this.deleteOldLinkRows(now);
		return { challenge, solicitation_id };
	}

	listEndorsementSolicitations(): Array<{
		solicitation_id: string;
		challenge: string;
		endorser_email: string;
		endorser_name: string | null;
		state: "pending" | "completed";
		solicited_at: string;
		link_expires_at: string;
	}> {
		const rows = this.db
			.prepare(
				`SELECT solicitation_id, challenge, endorser_email, endorser_name, consumed, solicited_at, created_at
				 FROM endorsement_challenges
				 WHERE solicitation_id IS NOT NULL
				 ORDER BY rowid`,
			)
			.all() as Array<{
			solicitation_id: string;
			challenge: string;
			endorser_email: string;
			endorser_name: string | null;
			consumed: number;
			solicited_at: string | null;
			created_at: string;
		}>;
		return rows.map((r) => ({
			solicitation_id: r.solicitation_id,
			challenge: r.challenge,
			endorser_email: r.endorser_email,
			endorser_name: r.endorser_name,
			state: r.consumed === 1 ? "completed" : "pending",
			solicited_at: r.solicited_at ?? r.created_at,
			link_expires_at: new Date(
				Date.parse(r.created_at) + ENDORSEMENT_LINK_HOURS * HOUR_MS,
			).toISOString(),
		}));
	}

	findEndorsementSolicitation(solicitation_id: string):
		| {
				solicitation_id: string;
				challenge: string;
				endorser_email: string;
				endorser_name: string | null;
				value: unknown;
				state: "pending" | "completed";
		  }
		| undefined {
		const row = this.db
			.prepare(
				`SELECT solicitation_id, challenge, endorser_email, endorser_name, value_json, consumed
				 FROM endorsement_challenges WHERE solicitation_id = ?`,
			)
			.get(solicitation_id) as
			| {
					solicitation_id: string;
					challenge: string;
					endorser_email: string;
					endorser_name: string | null;
					value_json: string;
					consumed: number;
			  }
			| undefined;
		if (!row) return undefined;
		return {
			solicitation_id: row.solicitation_id,
			challenge: row.challenge,
			endorser_email: row.endorser_email,
			endorser_name: row.endorser_name,
			value: JSON.parse(row.value_json),
			state: row.consumed === 1 ? "completed" : "pending",
		};
	}

	// The request behind an open link. Reads only.
	peekEndorsementChallenge(
		challenge: string,
		now = Date.now(),
	): { endorser_email: string; value: unknown } | undefined {
		const row = this.db
			.prepare(
				`SELECT endorser_email, value_json FROM endorsement_challenges
				 WHERE challenge = ? AND consumed = 0 AND created_at > ?`,
			)
			.get(challenge, hoursBefore(now, ENDORSEMENT_LINK_HOURS)) as
			| { endorser_email: string; value_json: string }
			| undefined;
		return row && { endorser_email: row.endorser_email, value: JSON.parse(row.value_json) };
	}

	consumeEndorsementChallenge(
		challenge: string,
		now = Date.now(),
	): { endorser_email: string; value: unknown } | undefined {
		// Atomic compare-and-swap. See consumeChallenge above for the rationale.
		const row = this.db
			.prepare(
				`UPDATE endorsement_challenges SET consumed = 1, completed_at = ?
				 WHERE challenge = ? AND consumed = 0 AND created_at > ?
				 RETURNING endorser_email, value_json`,
			)
			.get(new Date(now).toISOString(), challenge, hoursBefore(now, ENDORSEMENT_LINK_HOURS)) as
			| { endorser_email: string; value_json: string }
			| undefined;
		return row && { endorser_email: row.endorser_email, value: JSON.parse(row.value_json) };
	}

	// A new link for a pending request. The old link ends in the same statement, and the day of the
	// first request stays. Returns undefined when the request is not pending.
	replaceEndorsementChallenge(solicitation_id: string, now = Date.now()): string | undefined {
		const challenge = randomBytes(16).toString("base64url");
		const { changes } = this.db
			.prepare(
				`UPDATE endorsement_challenges
				 SET challenge = ?, solicited_at = COALESCE(solicited_at, created_at), created_at = ?
				 WHERE solicitation_id = ? AND consumed = 0`,
			)
			.run(challenge, new Date(now).toISOString(), solicitation_id);
		this.deleteOldLinkRows(now);
		return changes === 1 ? challenge : undefined;
	}

	// Takes back a request whose first mail could not be sent.
	deletePendingEndorsementSolicitation(solicitation_id: string): void {
		this.db
			.prepare(`DELETE FROM endorsement_challenges WHERE solicitation_id = ? AND consumed = 0`)
			.run(solicitation_id);
	}
}
