// Writes a plain-text CV for one job text from stored claims, without a model.
// A claim is printed when it shares a word with the job text. Every entry comes from exactly one
// claim, and the list names exactly the claims that were printed.
import type { Claim } from "./types.js";
import { FUNCTION_WORDS, wordRuns } from "./word_runs.js";

type Value = Claim["value"];

const join = (separator: string, ...parts: unknown[]) => parts.filter(Boolean).join(separator);

// Endorsements, availability, preferences and compensation are left out on purpose: they are
// somebody else's words or belong in a conversation, not in a document that is passed on.
const SECTIONS: [type: string, heading: string, entry: (value: Value) => string][] = [
	["narrative", "Summary", (v) => `${v.text}`],
	[
		"employment",
		"Experience",
		(v) => join(": ", `${v.title}, ${v.employer} (${period(v)})`, v.summary),
	],
	["project", "Projects", (v) => join(": ", join(", ", v.name, v.role), v.summary)],
	["education", "Education", (v) => `${v.program}, ${v.institution} (${period(v)})`],
	[
		"credential",
		"Credentials",
		(v) =>
			join(
				", ",
				v.name,
				v.issuer,
				v.issued_at && `issued ${v.issued_at}`,
				v.expires_at && `expires ${v.expires_at}`,
			),
	],
	["publication", "Publications", (v) => join(", ", v.title, v.venue, v.year, v.url)],
	["skill", "Skills", (v) => `${v.name}`],
];

// Callers pass only claims that the reader of the CV may see.
export function writeCv(
	claims: Claim[],
	jobText: string,
): { cv_text: string; derived_from_claim_ids: string[] } {
	const jobWords = wordRuns(jobText, 1);
	const printed: Claim[] = [];
	const parts: string[] = [];
	for (const [type, heading, entry] of SECTIONS) {
		const matching = claims.filter((c) => c.type === type && sharesWord(c.value, jobWords));
		if (matching.length === 0) continue;
		printed.push(...matching);
		parts.push(`## ${heading}\n${matching.map((c) => `- ${entry(c.value)}`).join("\n")}`);
	}
	// A name alone is no CV, so it is added only when something matched.
	const identity = claims.find((c) => c.type === "identity");
	if (identity && printed.length > 0) {
		printed.unshift(identity);
		parts.unshift(join("\n", identity.value.name, identity.value.headline));
	}
	return { cv_text: parts.join("\n\n"), derived_from_claim_ids: printed.map((c) => c.claim_id) };
}

function sharesWord(value: Value, jobWords: Set<string>): boolean {
	// These fields hold codes, ids and addresses. Their words ("current", "https") match any job.
	const { status, evidence_claims, url, ...text } = value;
	return [...wordRuns(text, 1)].some((w) => jobWords.has(w) && !FUNCTION_WORDS.has(w));
}

function period({ status, start_date, end_date }: Value): string {
	if (status === "current") return `${start_date} to present`;
	// Without a stated end the CV must not suggest that the job goes on.
	if (status === "undisclosed" || !end_date) return `from ${start_date}`;
	return `${start_date} to ${end_date}`;
}
