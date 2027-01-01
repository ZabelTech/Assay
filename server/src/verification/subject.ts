// §4.1 — Subject email verification. Challenge → mail → page → button → marked verified.
import type { Database } from "better-sqlite3";
import type { Mailer } from "../adapters/mailer.js";
import { parseEmail } from "../domain/address.js";
import type { AdminAuditRepo } from "../storage/admin_audit.repo.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { SubjectRepo } from "../storage/subject.repo.js";

// The mailer is required here on purpose: a route that did not check for a missing one cannot call.
interface SendDeps {
	subjects: SubjectRepo;
	mailer: Mailer;
	operatorUrl: string;
}

interface LinkDeps {
	db: Database;
	subjects: SubjectRepo;
	claims: ClaimsRepo;
	adminAudit: AdminAuditRepo;
}

// The stored subject may be in mixed case. Another spelling of it is the same address.
export function sameAddress(a: string, b: string): boolean {
	return a.toLowerCase() === b.toLowerCase();
}

// When the send fails the link stays open, so that a resend finds its address.
export async function sendSubjectLink(deps: SendDeps, email: string, now: number): Promise<void> {
	const challenge = deps.subjects.createChallenge(email, now);
	await deps.mailer.send({
		to: email,
		subject: "Verify your Cairn endpoint",
		body: `Confirm control of ${email}:\n${deps.operatorUrl}/verify/subject?challenge=${challenge}\n`,
	});
}

export type SubjectLinkEffect =
	| { kind: "verify"; email: string }
	| {
			kind: "change";
			from: string;
			to: string;
			claims_deleted: number;
			solicitations_deleted: number;
	  };

// What the button of an open link would do. Changes nothing. Undefined when the link does not work.
export function previewSubjectLink(
	deps: LinkDeps,
	challenge: string,
	now: number,
): SubjectLinkEffect | undefined {
	const email = deps.subjects.peekChallenge(challenge, now);
	if (email === undefined) return undefined;
	const current = deps.subjects.currentSubject();
	if (sameAddress(current, email)) return { kind: "verify", email: current };
	return {
		kind: "change",
		from: current,
		to: email,
		claims_deleted: deps.claims.countByAttestationLevel("email_attested"),
		solicitations_deleted: deps.subjects.countPendingEndorsementChallenges(),
	};
}

// One transaction: the link is used, the address is verified or changed and the audit row is
// written, or nothing of it happens and the same link still works.
export function completeSubjectLink(
	deps: LinkDeps,
	challenge: string,
	now: number,
): SubjectLinkEffect | undefined {
	return deps.db.transaction((): SubjectLinkEffect | undefined => {
		const consumed = deps.subjects.consumeChallenge(challenge, now);
		if (!consumed) return undefined;
		const method = { challenge_method: "click_through_link" };
		const from = deps.subjects.currentSubject();
		if (sameAddress(from, consumed.email)) {
			deps.subjects.markVerified(from, method, now);
			deps.adminAudit.record({ action: "subject.verify", target: from, details: {} });
			return { kind: "verify", email: from };
		}
		// #7 change-email cascade: the candidate's own claims move, what others gave for the old
		// address goes.
		const to = consumed.email;
		const claims_rewritten = deps.claims.rewriteSelfAttestedSubject(from, to, now);
		const claims_deleted = deps.claims.deleteByAttestationLevel("email_attested");
		const solicitations_deleted = deps.subjects.deleteAllPendingEndorsementChallenges();
		deps.subjects.markVerified(to, method, now);
		deps.subjects.setCurrentSubject(to);
		deps.adminAudit.record({
			action: "subject.change",
			target: to,
			details: { old: from, claims_rewritten, claims_deleted, solicitations_deleted },
		});
		return { kind: "change", from, to, claims_deleted, solicitations_deleted };
	})();
}

// The shortcut for the operator's first start: no mail is sent and nothing is proved, and the label
// says so. A subject that is verified already keeps its record, which may be a real proof.
export function verifySubjectManually(
	deps: { subjects: SubjectRepo },
	input: unknown,
): {
	email: string;
	verified_now: boolean;
	verified_at: string | null;
	challenge_method: string | null;
} {
	const asked = parseEmail(input);
	const email = deps.subjects.currentSubject();
	if (!sameAddress(email, asked)) {
		throw new Error(`the subject of this server is ${email}, not ${asked}`);
	}
	const verified_now = !deps.subjects.isVerified(email);
	if (verified_now) deps.subjects.markVerified(email, { challenge_method: "x:manual_cli" });
	const { verified_at, challenge_method } = deps.subjects.verificationOf(email);
	return { email, verified_now, verified_at, challenge_method };
}
