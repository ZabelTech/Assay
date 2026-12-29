// Synthesizer adapter. Two responsibilities:
//   * `select` — query-side derived narratives for the MCP query_career tool.
//   * `composeCv` — admin-side: assemble a tailored plain-text CV from the
//     subject's published claims, anchored only to real claim_ids (§7.3
//     anti-fabrication invariant carries over from `select`).
//
// v0 ships StubSynthesizer (deterministic, no LLM) and CodexCliSynthesizer
// (LLM-backed via the Codex CLI, billed against a ChatGPT subscription).
import type { Claim, DerivedAttestation } from "../domain/types.js";
import type { WikiKind } from "../wiki/reader.js";
import { CodexCliSynthesizer } from "./codex_cli_synthesizer.js";

export interface SynthesisRequest {
	information_needed: string;
	visible_claims: Claim[];
	subject: string;
	derived_by: string;
	role_context?: string;
}

export interface SynthesisResult {
	selected_claim_ids: string[];
	derived: Claim[];
	consulted_claim_ids: string[];
}

export interface WikiExcerpt {
	slug: string;
	kind: WikiKind;
	body: string;
}

export interface CvComposeRequest {
	job_description: string;
	visible_claims: Claim[];
	wiki_excerpts: WikiExcerpt[];
	// When true, the synthesizer is permitted to research the company on
	// its own — typically by having the LLM agent fetch URLs in the JD via
	// its built-in tools. The server does NOT extract or fetch URLs itself;
	// what to look at and how deep is the synthesizer's decision. When
	// false (default), the synthesizer uses only the supplied claims + wiki
	// excerpts. StubSynthesizer ignores this flag (no LLM = no research).
	research_allowed: boolean;
	subject: string;
	derived_by: string;
}

export interface CvComposeResult {
	cv_text: string;
	derived_from_claim_ids: string[];
	consulted_claim_ids: string[];
	// URLs the synthesizer reports having consulted during research. Only
	// populated when the underlying engine actually does research (codex
	// with research_allowed=true); empty for the stub. Self-reported by
	// the LLM — the server doesn't verify these were actually fetched.
	research_urls: string[];
}

export interface Synthesizer {
	select(req: SynthesisRequest): SynthesisResult;
	composeCv(req: CvComposeRequest): Promise<CvComposeResult>;
}

// StubSynthesizer: deterministic keyword-match selection + a single derived narrative claim summarizing
// the matched claims. derived_from is validated against the visible set — anything not visible is dropped
// (this is the §7.3 "no fabricated content" guarantee).
export class StubSynthesizer implements Synthesizer {
	select(req: SynthesisRequest): SynthesisResult {
		const terms = tokenize(req.information_needed).concat(tokenize(req.role_context ?? ""));
		const consulted: string[] = [];
		const matches: Claim[] = [];
		for (const claim of req.visible_claims) {
			consulted.push(claim.claim_id);
			const haystack = JSON.stringify(claim.value).toLowerCase();
			if (terms.some((t) => haystack.includes(t))) {
				matches.push(claim);
			}
		}

		// If nothing matched on terms, return all visible claims so the agent gets useful output;
		// agents can still inspect attestation levels per claim and weight accordingly.
		const selected = matches.length > 0 ? matches : req.visible_claims;
		const visibleIds = new Set(req.visible_claims.map((c) => c.claim_id));

		const derived: Claim[] = [];
		if (selected.length > 0) {
			const sourceIds = selected.map((c) => c.claim_id).filter((id) => visibleIds.has(id));
			if (sourceIds.length > 0) {
				const summary = summarize(req.information_needed, selected);
				const att: DerivedAttestation = {
					level: "derived",
					derived_by: req.derived_by,
					derived_at: new Date().toISOString(),
					method: "stub_keyword_match",
					derived_from: sourceIds,
				};
				derived.push({
					claim_id: `clm_derived_${cryptoIsh()}`,
					subject: req.subject,
					type: "narrative",
					value: { text: summary, scope: "synthesis" },
					attestation: att,
					visibility: "public",
					created_at: att.derived_at,
					updated_at: att.derived_at,
				});
			}
		}

		return {
			selected_claim_ids: selected.map((c) => c.claim_id),
			derived,
			consulted_claim_ids: consulted,
		};
	}

	// Deterministic CV composer used by tests and by dev runs without a Codex
	// login. Builds a fixed plain-text skeleton (Summary / Experience /
	// Projects / Skills) populated only from claims whose values match
	// keywords in the JD. Every cited claim_id is, by construction, in the
	// input visible set — the same §7.3 invariant the real synthesizer must
	// hold.
	async composeCv(req: CvComposeRequest): Promise<CvComposeResult> {
		const terms = tokenize(req.job_description);
		const consulted = req.visible_claims.map((c) => c.claim_id);
		const matches: Claim[] = [];
		for (const claim of req.visible_claims) {
			const haystack = JSON.stringify(claim.value).toLowerCase();
			if (terms.length === 0 || terms.some((t) => haystack.includes(t))) {
				matches.push(claim);
			}
		}

		const byType = (t: string) => matches.filter((c) => c.type === t);
		const employment = byType("employment");
		const projects = byType("project");
		const skills = byType("skill");
		const narratives = byType("narrative");

		const lines: string[] = [];
		lines.push(`CV for ${req.subject}`);
		lines.push("");

		if (narratives.length > 0) {
			lines.push("## Summary");
			for (const c of narratives) {
				const text = stringField(c.value, "text") ?? stringField(c.value, "summary");
				if (text) lines.push(`- ${text}`);
			}
			lines.push("");
		}

		if (employment.length > 0) {
			lines.push("## Experience");
			for (const c of employment) {
				const employer =
					stringField(c.value, "employer") ?? stringField(c.value, "company") ?? "(employer)";
				const title = stringField(c.value, "title") ?? stringField(c.value, "role") ?? "(role)";
				const start = stringField(c.value, "started_at") ?? "";
				const end = stringField(c.value, "ended_at") ?? "present";
				lines.push(`- ${title}, ${employer} (${start} — ${end})`);
			}
			lines.push("");
		}

		if (projects.length > 0) {
			lines.push("## Projects");
			for (const c of projects) {
				const name = stringField(c.value, "name") ?? "(project)";
				const summary = stringField(c.value, "summary") ?? "";
				lines.push(summary ? `- ${name}: ${summary}` : `- ${name}`);
			}
			lines.push("");
		}

		if (skills.length > 0) {
			lines.push("## Skills");
			const names = skills.map((c) => stringField(c.value, "name")).filter((n): n is string => !!n);
			if (names.length > 0) lines.push(names.join(", "));
			lines.push("");
		}

		// Wiki excerpt headings show up as plain prose context the LLM uses;
		// the stub just lists the slugs so tests can assert the wiring works.
		if (req.wiki_excerpts.length > 0) {
			lines.push("## Context");
			for (const w of req.wiki_excerpts) {
				lines.push(`- ${w.kind}/${w.slug}`);
			}
			lines.push("");
		}

		const derivedFrom = matches.map((c) => c.claim_id);
		lines.push(`Derived from: ${derivedFrom.join(", ")}`);

		return {
			cv_text: lines.join("\n"),
			derived_from_claim_ids: derivedFrom,
			consulted_claim_ids: consulted,
			// Stub has no tools — never researches anything, even when
			// research_allowed is true. The flag is only meaningful for
			// LLM-backed synthesizers.
			research_urls: [],
		};
	}
}

function tokenize(text: string): string[] {
	return text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((t) => t.length >= 3);
}

function stringField(value: Record<string, unknown>, key: string): string | undefined {
	const v = value[key];
	return typeof v === "string" && v.length > 0 ? v : undefined;
}

function summarize(question: string, claims: Claim[]): string {
	const names = claims
		.map((c) => {
			const v = c.value as {
				name?: string;
				title?: string;
				employer?: string;
				summary?: string;
				text?: string;
			};
			return v.name ?? v.title ?? v.employer ?? v.summary ?? v.text ?? c.claim_id;
		})
		.slice(0, 4);
	return `For "${question}": ${names.join(", ")}.`;
}

function cryptoIsh(): string {
	return Math.random().toString(36).slice(2, 12);
}

// Selection helper mirrored on selectStructurer. CODEX_CLI=1 opts into the
// Codex CLI engine so composeCv usage bills against a ChatGPT subscription
// quota. Without the opt-in, the StubSynthesizer is used for both `select`
// and `composeCv`.
export function selectSynthesizer(env: NodeJS.ProcessEnv = process.env): Synthesizer {
	if (env.CODEX_CLI === "1") {
		return new CodexCliSynthesizer({ model: env.CODEX_MODEL });
	}
	return new StubSynthesizer();
}
