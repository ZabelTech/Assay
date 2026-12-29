// Web frontend v2 — POST /admin/api/cv/compose and GET /cv.
// The compose endpoint is the trust boundary for §7.3 anti-fabrication:
// every claim_id in `derived_from_claim_ids` MUST be in the visible set.
// These tests verify that property with seeded claims; if a future
// synthesizer change ever lets fabricated ids slip through, this test fails.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

function selfAttestedClaim(
	claim_id: string,
	subject: string,
	type: string,
	value: Record<string, unknown>,
	visibility: "public" | "permissioned" | "private" = "public",
): Claim {
	return {
		claim_id,
		subject,
		type,
		value,
		attestation: { level: "self_attested" },
		visibility,
		created_at: "2026-01-01T00:00:00Z",
		updated_at: "2026-01-01T00:00:00Z",
	};
}

const SUBJECT = "alice@example.com";

const seedClaims = (): Claim[] => [
	selfAttestedClaim("clm_emp_stripe", SUBJECT, "employment", {
		employer: "Stripe",
		title: "Staff Platform Engineer",
		started_at: "2021-04",
		ended_at: "2024-09",
		summary: "Owned the distributed payments ledger.",
	}),
	selfAttestedClaim("clm_proj_ledger", SUBJECT, "project", {
		name: "Ledger replica",
		summary: "Replicated double-entry ledger across regions with idempotency keys.",
	}),
	selfAttestedClaim("clm_skill_distsys", SUBJECT, "skill", {
		name: "distributed systems",
	}),
	selfAttestedClaim("clm_skill_unrelated", SUBJECT, "skill", {
		name: "watercolor painting",
	}),
];

describe("#18 web frontend v2 — /cv", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ subjectVerified: true, claims: seedClaims() });
	});
	afterEach(() => server.close());

	describe("GET /cv", () => {
		it("returns an HTML page that posts to /admin/api/cv/compose", async () => {
			const res = await server.rawFetch("/cv", {});
			expect(res.status).toBe(200);
			expect(res.headers.get("content-type") ?? "").toMatch(/text\/html/);
			const html = await res.text();
			// Contract between the page and the backend: the form's three
			// required controls and the POST target.
			expect(html).toMatch(/<textarea[^>]*id="jd"/);
			expect(html).toMatch(/id="token"/);
			expect(html).toMatch(/\/admin\/api\/cv\/compose/);
		});

		it("is not gated by the admin bearer", async () => {
			// The page has to load so the user can paste the token into it.
			const res = await server.rawFetch("/cv", {});
			expect(res.status).toBe(200);
		});
	});

	describe("POST /admin/api/cv/compose", () => {
		it("rejects requests without an admin bearer (401)", async () => {
			const res = await server.adminFetch("/admin/api/cv/compose", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ job_description: "anything" }),
				noAuth: true,
			});
			expect(res.status).toBe(401);
		});

		it("rejects an empty job_description (400)", async () => {
			const res = await server.adminFetch("/admin/api/cv/compose", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ job_description: "   " }),
			});
			expect(res.status).toBe(400);
		});

		it("returns a CV anchored to seeded claims and obeys the §7.3 anti-fabrication invariant", async () => {
			// JD overlaps with claims on "distributed systems" and the Stripe
			// employment. StubSynthesizer keyword-matches by tokenizing the JD;
			// the resulting CV should reference at least one matched claim,
			// and every cited claim_id MUST be one we seeded.
			const jd =
				"Senior backend engineer for a payments team. Must have shipped distributed systems at scale. Stripe-style ledger experience is a plus.";
			const res = await server.adminFetch("/admin/api/cv/compose", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ job_description: jd }),
			});
			expect(res.status).toBe(201);
			const body = (await res.json()) as {
				cv_text: string;
				derived_from_claim_ids: string[];
				consulted_claim_ids: string[];
				wiki_slugs_used: string[];
				research_urls: string[];
			};

			const seededIds = new Set(seedClaims().map((c) => c.claim_id));

			// Anti-fabrication: every cited claim_id is in the seeded set.
			// This is the test that fails if a synthesizer fabricates.
			expect(body.derived_from_claim_ids.length).toBeGreaterThan(0);
			for (const id of body.derived_from_claim_ids) {
				expect(seededIds.has(id)).toBe(true);
			}

			// The CV should mention something concrete from a matched claim.
			expect(body.cv_text).toMatch(/Stripe|distributed systems|Ledger/i);
			// On-page audit footer: the derived ids appear in the prose itself.
			for (const id of body.derived_from_claim_ids) {
				expect(body.cv_text).toContain(id);
			}
			// Stub synthesizer never researches — even if research_enabled were
			// set, this stays empty. Research is a property of the LLM-backed
			// engine.
			expect(body.research_urls).toEqual([]);
		});

		it("passes research_allowed through to the synthesizer when research_enabled=true", async () => {
			// The stub returns [] for research_urls regardless. This test
			// confirms the request still succeeds with the flag set — i.e. the
			// route accepts the field and doesn't reject as malformed input.
			const res = await server.adminFetch("/admin/api/cv/compose", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					job_description: "Senior engineer at Stripe https://stripe.com",
					research_enabled: true,
				}),
			});
			expect(res.status).toBe(201);
			const body = (await res.json()) as { research_urls: string[] };
			expect(body.research_urls).toEqual([]);
		});

		it("returns 400 when the subject has no published claims", async () => {
			const empty = await buildTestServer({ subjectVerified: true, claims: [] });
			try {
				const res = await empty.adminFetch("/admin/api/cv/compose", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ job_description: "any role" }),
				});
				expect(res.status).toBe(400);
			} finally {
				empty.close();
			}
		});

		it("excludes private claims from the visible set (§9 hard rule)", async () => {
			const privateOnly = await buildTestServer({
				subjectVerified: true,
				claims: [
					selfAttestedClaim("clm_priv", SUBJECT, "skill", { name: "secret skill" }, "private"),
				],
			});
			try {
				const res = await privateOnly.adminFetch("/admin/api/cv/compose", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ job_description: "any role" }),
				});
				// With only private claims seeded, the visible set is empty and
				// the route refuses rather than letting the synthesizer invent.
				expect(res.status).toBe(400);
			} finally {
				privateOnly.close();
			}
		});
	});
});
