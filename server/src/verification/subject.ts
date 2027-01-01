// §4.1 — Subject email verification. Challenge → email → response → marked verified.
import type { Mailer } from "../adapters/mailer.js";
import { parseEmail } from "../domain/address.js";
import type { SubjectRepo } from "../storage/subject.repo.js";

// Structural shape — accepts both the full BuildAppDeps (transport) and the focused
// AdminSubjectDeps (admin layer). Keeps the verification primitives reusable.
interface SubjectVerifyDeps {
	subjects: SubjectRepo;
	mailer: Mailer;
	operatorUrl: string;
}

export async function handleSubjectVerifyStart(
	deps: SubjectVerifyDeps,
	body: { email?: string; method?: string },
): Promise<{ ok: boolean }> {
	const email = body.email;
	const method = body.method;
	if (!email || (method !== "click_through_link" && method !== "code_return")) {
		return { ok: false };
	}
	const { challenge, code } = deps.subjects.createChallenge(email, method);
	const linkBody =
		method === "click_through_link"
			? `Confirm control of ${email}:\n${deps.operatorUrl}/admin/api/subject/verify/complete?challenge=${challenge}\n`
			: `Your verification code: ${code}\nEnter at: ${deps.operatorUrl}/admin\n`;
	await deps.mailer.send({
		to: email,
		subject: "Verify your Cairn endpoint",
		body: linkBody,
	});
	return { ok: true };
}

export function handleSubjectVerifyComplete(
	deps: SubjectVerifyDeps,
	input: { challenge?: string; email?: string; code?: string },
): boolean {
	const consumed = deps.subjects.consumeChallenge(input);
	if (!consumed) return false;
	deps.subjects.markVerified(consumed.email, { challenge_method: consumed.method });
	return true;
}

// The stored subject may be in mixed case. Another spelling of it is the same address.
export function sameAddress(a: string, b: string): boolean {
	return a.toLowerCase() === b.toLowerCase();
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
