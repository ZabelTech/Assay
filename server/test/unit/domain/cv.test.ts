// The CV writer prints stored claims for one job text.
// WHY: the candidate sends this text to employers under their own name. An ended job shown as
// current, a claim that is cited but not printed, or one that is printed but not cited is a false
// statement in an application.
import { describe, expect, it } from "vitest";
import { writeCv } from "../../../src/domain/cv.js";
import type { Claim } from "../../../src/domain/types.js";
import { parseClaim } from "../../../src/domain/validators.js";
import { emailAttestedEndorsement } from "../../fixtures/claims.js";

// Built through the validator, so that no test can seed a shape the product refuses.
function claim(claim_id: string, type: string, value: Record<string, unknown>): Claim {
	return parseClaim({
		claim_id,
		subject: "alice@example.com",
		type,
		value,
		attestation: { level: "self_attested" },
		visibility: "public",
		created_at: "2026-01-01T00:00:00Z",
		updated_at: "2026-01-01T00:00:00Z",
	});
}

const job = (over: Record<string, unknown>) =>
	claim("clm_job", "employment", {
		employer: "Acme",
		title: "Platform Engineer",
		start_date: "2021-03",
		...over,
	});

describe("writeCv", () => {
	it.each([
		["ended", { status: "ended", end_date: "2024-08" }, "(2021-03 to 2024-08)"],
		["current", { status: "current" }, "(2021-03 to present)"],
		["undisclosed", { status: "undisclosed" }, "(from 2021-03)"],
		["undisclosed with a date", { status: "undisclosed", end_date: "2024-08" }, "(from 2021-03)"],
	])("states the dates of a job as stored: %s", (_, over, dates) => {
		expect(writeCv([job(over)], "Platform team").cv_text).toBe(
			`## Experience\n- Platform Engineer, Acme ${dates}`,
		);
	});

	it("prints every type that belongs in a CV, in a fixed order, and cites each entry once", () => {
		const claims = [
			claim("clm_skill", "skill", { name: "Kafka" }),
			claim("clm_pub", "publication", { title: "Kafka in anger", venue: "QCon", year: 2023 }),
			claim("clm_cred", "credential", {
				name: "Kafka Administrator",
				issuer: "Confluent",
				issued_at: "2022-05",
				expires_at: "2024-05",
			}),
			claim("clm_edu", "education", {
				institution: "TU Berlin",
				program: "MSc, thesis on Kafka",
				start_date: "2015-10",
				end_date: "2018-03",
			}),
			claim("clm_proj", "project", { name: "Relay", role: "Lead", summary: "A Kafka bridge" }),
			job({ status: "current", summary: "Runs Kafka" }),
			claim("clm_text", "narrative", { text: "I like Kafka." }),
			claim("clm_id", "identity", { name: "Alice Example", headline: "Engineer" }),
		];
		expect(writeCv(claims, "We need Kafka")).toEqual({
			cv_text: `Alice Example
Engineer

## Summary
- I like Kafka.

## Experience
- Platform Engineer, Acme (2021-03 to present): Runs Kafka

## Projects
- Relay, Lead: A Kafka bridge

## Education
- MSc, thesis on Kafka, TU Berlin (2015-10 to 2018-03)

## Credentials
- Kafka Administrator, Confluent, issued 2022-05, expires 2024-05

## Publications
- Kafka in anger, QCon, 2023

## Skills
- Kafka`,
			derived_from_claim_ids: [
				"clm_id",
				"clm_text",
				"clm_job",
				"clm_proj",
				"clm_edu",
				"clm_cred",
				"clm_pub",
				"clm_skill",
			],
		});
	});

	it("neither prints nor cites a claim that does not belong in a CV", () => {
		// Salary wishes and somebody else's words must not travel in a document that is passed on.
		const left_out = [
			claim("clm_pay", "compensation", {
				type: "target_total",
				currency: "EUR",
				structure_notes: "Kafka bonus",
			}),
			claim("clm_avail", "availability", { status: "Kafka jobs only" }),
			claim("clm_pref", "preference", { stack: "Kafka" }),
			parseClaim({
				...emailAttestedEndorsement,
				claim_id: "clm_end",
				value: { endorser_name: "Bob", summary: "Great with Kafka" },
			}),
			claim("clm_x", "x:award", { name: "Kafka prize" }),
		];
		expect(writeCv(left_out, "Kafka")).toEqual({ cv_text: "", derived_from_claim_ids: [] });
	});

	it("takes only the claims that share a word with the job text", () => {
		const claims = [
			claim("clm_id", "identity", { name: "Alice Example" }),
			claim("clm_go", "skill", { name: "Go" }),
			claim("clm_paint", "skill", { name: "Watercolour" }),
		];
		// "Go" has two letters, and "Google" does not name it.
		expect(writeCv(claims, "You write Go.").derived_from_claim_ids).toEqual(["clm_id", "clm_go"]);
		expect(writeCv(claims, "Google").derived_from_claim_ids).toEqual([]);
		expect(writeCv(claims, "...").derived_from_claim_ids).toEqual([]);
	});

	it("finds no match in function words, field names, codes, claim ids or addresses", () => {
		// Each of these words occurs in most job texts and would make every CV hold every claim.
		const claims = [
			job({ status: "current", summary: "Payments for the web" }),
			claim("clm_skill", "skill", { name: "Kafka", evidence_claims: ["clm_employment_1"] }),
			claim("clm_pub", "publication", { title: "Streams", url: "https://example.com/careers" }),
		];
		const text =
			"The current title and employer for a summary, employment, https://careers.example.org";
		expect(writeCv(claims, text).derived_from_claim_ids).toEqual([]);
	});
});
