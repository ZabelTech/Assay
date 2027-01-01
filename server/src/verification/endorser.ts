// §7.2 — Endorser email verification. Yields an email_attested endorsement claim with payload_hash.
import { createHash, randomBytes } from "node:crypto";
import type { Mailer } from "../adapters/mailer.js";
import type { Claim, EmailAttestation } from "../domain/types.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { SubjectRepo } from "../storage/subject.repo.js";

// Structural deps so both BuildAppDeps and admin-layer deps can call in.
interface EndorserDeps {
	subjects: SubjectRepo;
	claims: ClaimsRepo;
	mailer: Mailer;
	operatorUrl: string;
}

export async function handleEndorsementStart(
	deps: EndorserDeps,
	body: { endorser_email?: string; endorser_name?: string; value?: unknown },
): Promise<{ ok: boolean; solicitation_id?: string }> {
	if (!body.endorser_email || typeof body.value !== "object" || body.value == null) {
		return { ok: false };
	}
	const { challenge, solicitation_id } = deps.subjects.createEndorsementChallenge({
		endorser_email: body.endorser_email,
		endorser_name: body.endorser_name,
		value: body.value,
	});
	const valueAny = body.value as Record<string, unknown>;
	const summary = typeof valueAny.summary === "string" ? valueAny.summary : "";
	const currentSubject = deps.subjects.currentSubject();
	const link = `${deps.operatorUrl}/admin/api/endorsement/complete?challenge=${challenge}`;
	await deps.mailer.send({
		to: body.endorser_email,
		subject: `Confirm endorsement for ${currentSubject}`,
		body: `You have been asked to endorse ${currentSubject}. The endorsement text reads:\n\n${summary}\n\nConfirm: ${link}\n`,
	});
	return { ok: true, solicitation_id };
}

// Returns the id of the new claim, or undefined when nothing was completed.
export function handleEndorsementComplete(
	deps: EndorserDeps,
	input: { challenge?: string; discloseLocal?: boolean },
): string | undefined {
	if (!input.challenge) return undefined;
	const consumed = deps.subjects.consumeEndorsementChallenge(input.challenge);
	if (!consumed) return undefined;

	const [local, domain] = consumed.endorser_email.split("@");
	if (!local || !domain) return undefined;
	const value = consumed.value as Record<string, unknown>;
	const claim_id = `clm_endorsement_${randomBytes(6).toString("hex")}`;
	const payload_hash = `sha256:${canonicalizeForHash(value)}`;
	const now = new Date().toISOString();
	// #7 dynamic subject: endorsements attach to the current subject email at completion time.
	const currentSubject = deps.subjects.currentSubject();

	const attestation: EmailAttestation = {
		level: "email_attested",
		endorser_email_domain: domain,
		endorser_name: consumed.endorser_name ?? undefined,
		verification: {
			verification_id: `vfy_email_${randomBytes(6).toString("hex")}`,
			verified_at: now,
			verifier_url: deps.operatorUrl,
			verifier_is_subject_host: true,
			challenge_method: "click_through_link",
			payload_hash,
		},
	};
	if (input.discloseLocal) {
		attestation.endorser_email_local = local;
	}

	const claim: Claim = {
		claim_id,
		subject: currentSubject,
		type: "endorsement",
		value: value as Record<string, unknown>,
		attestation,
		visibility: "permissioned",
		created_at: now,
		updated_at: now,
	};
	deps.claims.insert(claim);
	return claim_id;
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
