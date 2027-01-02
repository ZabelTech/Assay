// §7.2 — Endorser email verification. Request → mail → page → button → an email_attested endorsement
// claim with payload_hash.
import { createHash, randomBytes } from "node:crypto";
import type { Database } from "better-sqlite3";
import type { Mailer } from "../adapters/mailer.js";
import { parseEmail } from "../domain/address.js";
import { CairnError } from "../domain/errors.js";
import type { Claim, EmailAttestation } from "../domain/types.js";
import type { AdminAuditRepo } from "../storage/admin_audit.repo.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { SubjectRepo } from "../storage/subject.repo.js";

interface ClaimDeps {
	subjects: SubjectRepo;
	claims: ClaimsRepo;
	operatorUrl: string;
}

// The mailer is required here on purpose: a route that did not check for a missing one cannot call.
interface SendDeps extends ClaimDeps {
	mailer: Mailer;
}

interface LinkDeps extends ClaimDeps {
	db: Database;
	adminAudit: AdminAuditRepo;
}

interface EndorsementRequest {
	endorser_email: string;
	value: unknown;
}

const refusal = (message: string) => new CairnError("malformed_input", message);

const isRefusal = (err: unknown): boolean =>
	err instanceof CairnError && err.symbol === "malformed_input";

function plainAddress(input: unknown): string {
	try {
		return parseEmail(input);
	} catch {
		throw refusal("endorser_email must be one plain email address");
	}
}

// Who may read the endorsement. The candidate can change its visibility later without asking, so the
// endorser reads this before the button. The mails and the page take the text from here.
export function endorsementAudience(subject: string): string {
	return `${subject} may show this endorsement, with your name and mail domain, to people who hold an access token, or publicly to everyone. An AI service may read it to compare the profile with a job.`;
}

// One line for everything in the value that is stored and hashed. The mails and the page take their
// lines from here, so none of them can leave something out.
export function endorsementLines(value: unknown, path?: string): [label: string, text: string][] {
	const label = path ?? "";
	if (value === null || typeof value !== "object") return [[label, String(value)]];
	const entries = Object.entries(value);
	// Nothing below it, but its key is stored too, and a key can carry a text of its own.
	if (entries.length === 0) return [[label, Array.isArray(value) ? "[]" : "{}"]];
	return entries.flatMap(([key, inner]) =>
		endorsementLines(inner, path === undefined ? key : `${path}.${key}`),
	);
}

// The claim that a confirmation writes. #7 dynamic subject: it attaches to the current subject.
export function buildEndorsementClaim(
	deps: ClaimDeps,
	input: EndorsementRequest & { discloseLocal: boolean },
	now: number,
): Claim {
	const [local, domain] = plainAddress(input.endorser_email).split("@") as [string, string];
	const value = input.value as Record<string, unknown>;
	const at = new Date(now).toISOString();
	const attestation: EmailAttestation = {
		level: "email_attested",
		endorser_email_domain: domain,
		// The name that the endorser read. The check of the claim refuses a value without one.
		endorser_name: value.endorser_name as string,
		verification: {
			verification_id: `vfy_email_${randomBytes(6).toString("hex")}`,
			verified_at: at,
			verifier_url: deps.operatorUrl,
			verifier_is_subject_host: true,
			challenge_method: "click_through_link",
			payload_hash: `sha256:${canonicalizeForHash(value)}`,
		},
	};
	if (input.discloseLocal) attestation.endorser_email_local = local;
	return {
		claim_id: `clm_endorsement_${randomBytes(6).toString("hex")}`,
		subject: deps.subjects.currentSubject(),
		type: "endorsement",
		value,
		attestation,
		visibility: "permissioned",
		created_at: at,
		updated_at: at,
	};
}

// The dry run of a confirmation: the claim as it would be stored, or a refusal. It includes the local
// part of the address, because that claim is the larger of the two. Its value can differ from the
// one that came in, for example in a number that JSON cannot hold. What is shown and hashed is
// taken from here, so that it is what is stored.
function dryRun(deps: ClaimDeps, request: EndorsementRequest, now: number): Claim {
	try {
		// A solicitation persists its value as JSON before the button is pressed. Model that boundary
		// here so the hash is computed over the same value the later completion will read.
		const storedValue = JSON.parse(JSON.stringify(request.value)) as unknown;
		const stripPrototypeKeys = (value: unknown): unknown => {
			if (Array.isArray(value)) return value.map(stripPrototypeKeys);
			if (value === null || typeof value !== "object") return value;
			return Object.fromEntries(
				Object.entries(value)
					.filter(([key]) => key !== "__proto__")
					.map(([key, inner]) => [key, stripPrototypeKeys(inner)]),
			);
		};
		return deps.claims.check(
			buildEndorsementClaim(
				deps,
				{ ...request, value: stripPrototypeKeys(storedValue), discloseLocal: true },
				now,
			),
		);
	} catch (err) {
		// The stack ran out before a check could name the reason.
		if (err instanceof RangeError) throw refusal("value is nested too deeply");
		throw err;
	}
}

const domainOf = (claim: Claim): string =>
	(claim.attestation as EmailAttestation).endorser_email_domain;

// The first mail and the reminder hold the same text.
function endorsementMail(deps: SendDeps, claim: Claim, challenge: string): string {
	const text = endorsementLines(claim.value).map(([label, leaf]) => `${label}: ${leaf}`);
	return [
		`${claim.subject} asks you for an endorsement.`,
		"",
		`If you confirm, this is recorded with your mail domain (${domainOf(claim)}):`,
		"",
		...text,
		"",
		"This is the payload_hash recorded with the text above. You can keep this mail and compare it later.",
		(claim.attestation as EmailAttestation).verification.payload_hash,
		"",
		endorsementAudience(claim.subject),
		"",
		"Nothing is recorded before you press the button on this page:",
		`${deps.operatorUrl}/verify/endorsement?challenge=${challenge}`,
		"",
	].join("\n");
}

export async function solicitEndorsement(
	deps: SendDeps,
	body: Record<string, unknown>,
	now: number,
): Promise<string> {
	const endorser_email = plainAddress(body.endorser_email);
	if (typeof body.value !== "object" || body.value === null || Array.isArray(body.value)) {
		throw refusal("value must be an object");
	}
	const given = body.value as Record<string, unknown>;
	if (body.endorser_name !== undefined && body.endorser_name !== given.endorser_name) {
		throw refusal("endorser_name must equal value.endorser_name, the name that is published");
	}
	const claim = dryRun(deps, { endorser_email, value: given }, now);
	const { challenge, solicitation_id } = deps.subjects.createEndorsementChallenge(
		{
			endorser_email,
			endorser_name: claim.value.endorser_name as string,
			value: claim.value,
		},
		now,
	);
	try {
		await deps.mailer.send({
			to: endorser_email,
			subject: `Confirm endorsement for ${claim.subject}`,
			body: endorsementMail(deps, claim, challenge),
		});
	} catch (err) {
		// Nobody got the link, so the request must not stay listed as pending.
		deps.subjects.deletePendingEndorsementSolicitation(solicitation_id);
		throw err;
	}
	return solicitation_id;
}

// A new link for a pending request. When the send fails, the request stays pending with the new link.
export async function resolicitEndorsement(
	deps: SendDeps,
	pending: EndorsementRequest & { solicitation_id: string },
	now: number,
): Promise<void> {
	const ended = refusal("this request can no longer be completed; solicit again");
	let claim: Claim;
	try {
		claim = dryRun(deps, pending, now);
	} catch (err) {
		throw isRefusal(err) ? ended : err;
	}
	const challenge = deps.subjects.replaceEndorsementChallenge(pending.solicitation_id, now);
	if (challenge === undefined) throw ended;
	await deps.mailer.send({
		to: pending.endorser_email,
		subject: `Confirm endorsement for ${claim.subject} (reminder)`,
		body: endorsementMail(deps, claim, challenge),
	});
}

// What the button of an open link would record. Changes nothing. "dead" when the link does not work,
// "refused" when the claim could not be written.
export function previewEndorsement(
	deps: ClaimDeps,
	challenge: string,
	now: number,
): { subject: string; domain: string; rows: [label: string, text: string][] } | "dead" | "refused" {
	const request = deps.subjects.peekEndorsementChallenge(challenge, now);
	if (!request) return "dead";
	try {
		const claim = dryRun(deps, request, now);
		return {
			subject: claim.subject,
			domain: domainOf(claim),
			rows: endorsementLines(claim.value),
		};
	} catch (err) {
		if (isRefusal(err)) return "refused";
		throw err;
	}
}

// One transaction: the link is used, the claim and the audit row are written, or nothing of it
// happens and the request stays pending.
export function completeEndorsement(
	deps: LinkDeps,
	input: { challenge: string; discloseLocal: boolean },
	now: number,
): "done" | "dead" | "refused" {
	try {
		return deps.db.transaction((): "done" | "dead" => {
			const request = deps.subjects.consumeEndorsementChallenge(input.challenge, now);
			if (!request) return "dead";
			const { value } = dryRun(deps, request, now);
			const claim = deps.claims.insert(
				buildEndorsementClaim(
					deps,
					{ endorser_email: request.endorser_email, value, discloseLocal: input.discloseLocal },
					now,
				),
			);
			deps.adminAudit.record({
				action: "endorsement.complete",
				target: claim.claim_id,
				details: {},
			});
			return "done";
		})();
	} catch (err) {
		if (isRefusal(err)) return "refused";
		throw err;
	}
}

// The RFC 8785 text of a JSON value: no whitespace, keys sorted by UTF-16 code unit. It is written
// directly, because an object with sorted keys still lists keys that look like integers first.
export function canonicalJson(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	const object = value as Record<string, unknown>;
	const members = Object.keys(object)
		.sort()
		.map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`);
	return `{${members.join(",")}}`;
}

// Canonicalization for payload_hash: lower-case hex SHA-256 over the UTF-8 bytes of the RFC 8785 text.
export function canonicalizeForHash(value: unknown): string {
	return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}
