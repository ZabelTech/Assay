// Codex CLI synthesizer engine. Subprocesses `codex exec --json` so
// composeCv usage counts against a ChatGPT subscription quota instead of the
// OpenAI API per-token bill. Operator runs `codex login` once out-of-band.
//
// Mirrors the architecture of `codex_cli_structurer.ts`: typed errors,
// Spawner test seam, JSONL parser, tolerant JSON extraction. The
// anti-fabrication invariant (§7.3 of the Cairn spec) is enforced after the
// model returns: every `derived_from_claim_ids` value is filtered against
// the input `visible_claims` set; a result with zero validated citations is
// rejected.
//
// `select` (the query-side method on the Synthesizer interface) is
// implemented here without calling the LLM — it duplicates the
// keyword-match logic from `StubSynthesizer.select` so the MCP query path
// keeps deterministic behavior when CODEX_CLI=1 is set. Moving query-side
// selection to the LLM is a follow-up; this PR only adds the LLM-backed
// `composeCv`.

import { spawn as nodeSpawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import type { Claim, DerivedAttestation } from "../domain/types.js";
import type {
	CvComposeRequest,
	CvComposeResult,
	SynthesisRequest,
	SynthesisResult,
	Synthesizer,
	WikiExcerpt,
} from "./synthesizer.js";

// ---------------- Typed errors (shared shape with codex_cli_structurer) ----------------
//
// Re-exported as new classes here rather than imported from
// codex_cli_structurer.ts because the synthesizer is conceptually a peer of
// the structurer, not a consumer. Tests on each module catch its own
// `instanceof` checks; an operator-level handler can match by name.

export class CodexBinaryMissingError extends Error {
	constructor(binary: string) {
		super(`codex binary not found on PATH: ${binary}`);
		this.name = "CodexBinaryMissingError";
	}
}

export class CodexAuthError extends Error {
	constructor(detail: string) {
		super(`codex not signed in (or token refresh failed): ${detail}`);
		this.name = "CodexAuthError";
	}
}

export class CodexQuotaExceededError extends Error {
	constructor(detail: string) {
		super(`codex subscription quota exceeded: ${detail}`);
		this.name = "CodexQuotaExceededError";
	}
}

export class CodexSchemaViolationError extends Error {
	constructor(detail: string) {
		super(`codex agent_message did not match the CvComposeResult schema: ${detail}`);
		this.name = "CodexSchemaViolationError";
	}
}

export class CodexFabricationError extends Error {
	constructor(detail: string) {
		super(`codex returned a CV with no validated claim citations: ${detail}`);
		this.name = "CodexFabricationError";
	}
}

// ---------------- Spawner test seam ----------------

export interface SpawnedProcess {
	stdin: Writable;
	stdout: Readable;
	stderr: Readable;
	waitForExit(): Promise<{ code: number | null; signal: string | null }>;
}

export type Spawner = (command: string, args: string[]) => SpawnedProcess;

const defaultSpawner: Spawner = (command, args) => {
	const child = nodeSpawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
	if (!child.stdin || !child.stdout || !child.stderr) {
		throw new Error("codex spawn did not produce piped stdio streams");
	}
	const { stdin, stdout, stderr } = child;
	return {
		stdin,
		stdout,
		stderr,
		waitForExit: () =>
			new Promise((resolve) => {
				child.on("exit", (code, signal) => resolve({ code, signal }));
			}),
	};
};

// ---------------- Synthesizer impl ----------------

export interface CodexCliSynthesizerOptions {
	codexBinary?: string;
	model?: string;
	spawner?: Spawner;
	skipBinaryCheck?: boolean;
}

export class CodexCliSynthesizer implements Synthesizer {
	private readonly codexBinary: string;
	private readonly model: string;
	private readonly spawner: Spawner;

	constructor(opts: CodexCliSynthesizerOptions = {}) {
		this.codexBinary = opts.codexBinary ?? "codex";
		this.model = opts.model ?? "gpt-5.5";
		this.spawner = opts.spawner ?? defaultSpawner;

		if (!opts.skipBinaryCheck && !opts.spawner) {
			if (!findOnPath(this.codexBinary)) {
				throw new CodexBinaryMissingError(this.codexBinary);
			}
		}
	}

	// Deterministic, non-LLM. Matches StubSynthesizer.select so the MCP query
	// path behaves identically with or without CODEX_CLI=1.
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
		const selected = matches.length > 0 ? matches : req.visible_claims;
		const visibleIds = new Set(req.visible_claims.map((c) => c.claim_id));
		const derived: Claim[] = [];
		if (selected.length > 0) {
			const sourceIds = selected.map((c) => c.claim_id).filter((id) => visibleIds.has(id));
			if (sourceIds.length > 0) {
				const att: DerivedAttestation = {
					level: "derived",
					derived_by: req.derived_by,
					derived_at: new Date().toISOString(),
					method: "stub_keyword_match",
					derived_from: sourceIds,
				};
				const summary = summarize(req.information_needed, selected);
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

	async composeCv(req: CvComposeRequest): Promise<CvComposeResult> {
		if (req.visible_claims.length === 0) {
			// With nothing to cite, the model cannot produce a non-fabricated CV.
			// Refuse rather than let the LLM invent.
			throw new CodexFabricationError("no visible claims to cite");
		}

		const prompt = buildCvPrompt({
			job_description: req.job_description,
			visible_claims: req.visible_claims,
			wiki_excerpts: req.wiki_excerpts,
			research_allowed: req.research_allowed,
			subject: req.subject,
		});

		const argv = ["exec", "--json", "--skip-git-repo-check", "--model", this.model];
		const proc = this.spawner(this.codexBinary, argv);
		proc.stdin.write(prompt);
		proc.stdin.end();

		const stderrChunks: string[] = [];
		(async () => {
			for await (const chunk of proc.stderr) {
				stderrChunks.push(typeof chunk === "string" ? chunk : (chunk as Buffer).toString("utf8"));
			}
		})();

		const debug = process.env.CODEX_CLI_DEBUG === "1";
		let raw: {
			cv_text: string;
			derived_from_claim_ids: string[];
			consulted_claim_ids?: string[];
			research_urls?: string[];
		};
		try {
			raw = await parseCvJsonlStream(proc.stdout, { debug });
			await proc.waitForExit();
		} catch (err) {
			await proc.waitForExit().catch(() => undefined);
			const stderr = stderrChunks.join("").trim();
			if (err instanceof Error && stderr) {
				(err as Error).message = `${err.message}\n--- codex stderr ---\n${stderr}`;
			}
			throw err;
		}

		// §7.3 anti-fabrication invariant: drop any cited claim_id not in the
		// input visible_claims set. The model is instructed to cite only from
		// the supplied list; this filter is the trust boundary that enforces it.
		const visibleIds = new Set(req.visible_claims.map((c) => c.claim_id));
		const validated = raw.derived_from_claim_ids.filter((id) => visibleIds.has(id));
		if (validated.length === 0) {
			throw new CodexFabricationError(
				`model cited no claim_ids that were in the visible set (model returned: ${JSON.stringify(raw.derived_from_claim_ids).slice(0, 200)})`,
			);
		}

		const consulted =
			Array.isArray(raw.consulted_claim_ids) && raw.consulted_claim_ids.length > 0
				? raw.consulted_claim_ids.filter((id) => visibleIds.has(id))
				: req.visible_claims.map((c) => c.claim_id);

		return {
			cv_text: raw.cv_text,
			derived_from_claim_ids: validated,
			consulted_claim_ids: consulted,
			// Self-reported by the model. Not verified — codex could omit a URL
			// it did fetch, or list one it didn't. The footer is for human
			// audit / transparency, not a security boundary.
			research_urls: Array.isArray(raw.research_urls)
				? raw.research_urls.filter((u): u is string => typeof u === "string")
				: [],
		};
	}
}

// ---------------- Prompt building ----------------

export function buildCvPrompt(input: {
	job_description: string;
	visible_claims: Claim[];
	wiki_excerpts: WikiExcerpt[];
	research_allowed: boolean;
	subject: string;
}): string {
	const parts: string[] = [];
	parts.push(CV_SYSTEM_PREAMBLE);

	parts.push("# Subject");
	parts.push(input.subject);

	parts.push("# Job description");
	parts.push(input.job_description);

	parts.push("# Available claims");
	parts.push(
		"You may cite ONLY these claim_ids. Every fact in the CV must trace to one of these claims.",
	);
	const compact = input.visible_claims.map((c) => ({
		claim_id: c.claim_id,
		type: c.type,
		value: c.value,
		attestation_level: c.attestation.level,
	}));
	parts.push("```json");
	parts.push(JSON.stringify(compact, null, 2));
	parts.push("```");

	if (input.wiki_excerpts.length > 0) {
		parts.push("# Industry / role / skill context");
		parts.push(
			"Use these as grounding for how to weight signal in this industry/role. " +
				"Do NOT treat them as new facts about the subject.",
		);
		for (const w of input.wiki_excerpts) {
			parts.push(`## [wiki:${w.kind}/${w.slug}]`);
			parts.push(w.body);
		}
	}

	parts.push("# Research");
	if (input.research_allowed) {
		parts.push(
			"You are allowed to research the company referenced in the JD before " +
				"composing the CV. The JD may contain URLs (company website, careers " +
				"page, mission statement, founder posts, recent blog posts). You decide " +
				"WHICH URLs are worth visiting, HOW DEEP to go, and WHEN to stop — use " +
				"the tools available to you in this exec session (web fetch, shell, etc.) " +
				"as you see fit. Stop when you have enough context to tailor the slice and " +
				"phrasing of the CV; do not spend more than a few minutes on this.\n\n" +
				"Research is for TAILORING — what matters about the company and the role, " +
				"what language they use, what they value, who their customers are, what " +
				"they recently shipped. Use it to decide WHICH stored claims to highlight " +
				"and HOW to phrase the prose. The §7.3 anti-fabrication rule still holds: " +
				"every derived_from_claim_id MUST be in the supplied claims list. Do NOT " +
				"invent employer entries, projects, or skills based on what you read " +
				"about the company.\n\n" +
				"In the JSON output, list every URL you actually visited in `research_urls`.",
		);
	} else {
		parts.push(
			"Research is disabled for this request. Do not use external tools. " +
				"Compose the CV from the Available claims and the wiki context only. " +
				"Return `research_urls: []`.",
		);
	}

	parts.push("# Output");
	parts.push(
		"Respond with a single JSON document, no prose before, no prose after, no markdown fences:",
	);
	parts.push("```");
	parts.push(
		JSON.stringify(
			{
				cv_text: "<plain-text CV, ready to copy into a job application>",
				derived_from_claim_ids: ["<claim_id>", "<claim_id>"],
				consulted_claim_ids: ["<claim_id>"],
				research_urls: ["<url-you-actually-visited>"],
			},
			null,
			2,
		),
	);
	parts.push("```");
	return parts.join("\n\n");
}

const CV_SYSTEM_PREAMBLE = `You are assembling a plain-text CV tailored to a specific job description
from a candidate's own structured claims.

Hard rules:

- Every concrete fact in the CV (employers, dates, titles, named projects,
  technologies, outcomes, credentials) MUST trace to a claim_id in the
  "Available claims" list. NEVER invent employers, dates, technologies,
  metrics, or accomplishments. If something the JD asks for is not in the
  claims, omit it rather than fabricate it.
- "derived_from_claim_ids" lists EVERY claim_id you drew on. Do not include
  ids that are not in the supplied list — the receiving server validates
  this and will reject a fabricated citation.
- Plain text only. No markdown headings beyond simple "## Section" lines,
  no HTML, no PDF directives.
- Tailor the slice to the JD: prioritize claims whose content overlaps with
  what the JD describes; demote claims that are off-topic. The same set of
  claims, against two different JDs, should produce two different CVs.
- Use the industry/role/skill wiki context (if provided) to weight which
  claims are signal vs. noise for that role. Do NOT treat the wiki text as
  facts about the subject.

Voice:

- Crisp action verbs ("led", "shipped", "owned", "scaled", "drove").
- Outcome language where the claim supports it (what changed, by how much).
- One- or two-line bullets. No platitudes ("hard worker", "team player",
  "passionate about technology").

Structure (skip any section you have no claims for):

  CV for <subject>

  ## Summary
  <one-paragraph synthesis, drawn from narrative-type claims if present>

  ## Experience
  - <title>, <employer> (<start> — <end>): <one-line outcome>

  ## Projects
  - <name>: <one-line summary>

  ## Skills
  <comma-separated list>

  ## Credentials
  - <credential>: <issuer>

  Derived from: clm_xxx, clm_yyy, ...

The trailing "Derived from:" line MUST list the same claim_ids as
"derived_from_claim_ids" in the JSON output — it is the on-page audit trail
that proves the CV is anchored to real claims.`;

// ---------------- JSONL parsing ----------------

async function parseCvJsonlStream(
	stdout: Readable,
	opts: { debug?: boolean } = {},
): Promise<{
	cv_text: string;
	derived_from_claim_ids: string[];
	consulted_claim_ids?: string[];
	research_urls?: string[];
}> {
	let agentMessage: unknown = undefined;
	const recentLines: string[] = [];
	for await (const line of readLines(stdout)) {
		const trimmed = line.trim();
		if (trimmed === "") continue;
		recentLines.push(trimmed);
		if (recentLines.length > 10) recentLines.shift();
		if (opts.debug) {
			// biome-ignore lint/suspicious/noConsoleLog: explicit opt-in via CODEX_CLI_DEBUG=1.
			console.error(`[codex] ${trimmed}`);
		}
		let event: {
			type?: string;
			content?: unknown;
			text?: unknown;
			message?: string;
			detail?: string;
			symbol?: string;
			item?: { type?: string; text?: unknown; content?: unknown };
			error?: { message?: string; symbol?: string; detail?: string };
		};
		try {
			event = JSON.parse(trimmed) as typeof event;
		} catch {
			continue;
		}
		if (isErrorEvent(event.type)) {
			throwTyped(event, trimmed);
		}
		if (event.type === "item.completed" && event.item?.type === "agent_message") {
			agentMessage = event.item.text ?? event.item.content;
		} else if (isResultEvent(event.type)) {
			agentMessage = event.content ?? event.text;
		}
	}
	if (agentMessage === undefined) {
		throw new CodexSchemaViolationError(
			`no final-message event in JSONL stream. Last events:\n${recentLines.join("\n")}`,
		);
	}
	return coerceCvResult(agentMessage);
}

function isResultEvent(t: unknown): boolean {
	return t === "agent_message" || t === "task_complete" || t === "final_message" || t === "message";
}

function isErrorEvent(t: unknown): boolean {
	return t === "error" || t === "task_failed" || t === "session_error";
}

function throwTyped(
	event: {
		type?: string;
		symbol?: string;
		detail?: string;
		message?: string;
		error?: { message?: string; symbol?: string; detail?: string };
	},
	raw: string,
): never {
	const symbol = event.symbol ?? event.error?.symbol;
	const detail =
		event.detail ?? event.error?.detail ?? event.message ?? event.error?.message ?? raw;
	switch (symbol) {
		case "quota_exceeded":
		case "rate_limit_exceeded":
			throw new CodexQuotaExceededError(detail);
		case "not_authenticated":
		case "auth_expired":
			throw new CodexAuthError(detail);
		case "schema_violation":
			throw new CodexSchemaViolationError(detail);
		default:
			throw new Error(`codex exec error (unmapped): ${detail}\nraw: ${raw}`);
	}
}

function coerceCvResult(raw: unknown): {
	cv_text: string;
	derived_from_claim_ids: string[];
	consulted_claim_ids?: string[];
	research_urls?: string[];
} {
	let value: unknown = raw;
	if (typeof raw === "string") {
		value = parseJsonLoose(raw);
		if (value === undefined) {
			throw new CodexSchemaViolationError(
				`agent_message content is not parseable JSON. First 200 chars: ${raw.slice(0, 200)}`,
			);
		}
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new CodexSchemaViolationError("agent_message content is not an object");
	}
	const obj = value as Record<string, unknown>;
	if (typeof obj.cv_text !== "string" || obj.cv_text.length === 0) {
		throw new CodexSchemaViolationError("missing or empty 'cv_text' field");
	}
	if (!Array.isArray(obj.derived_from_claim_ids)) {
		throw new CodexSchemaViolationError("missing or invalid 'derived_from_claim_ids' array");
	}
	const derived = (obj.derived_from_claim_ids as unknown[]).filter(
		(x): x is string => typeof x === "string",
	);
	const consulted = Array.isArray(obj.consulted_claim_ids)
		? (obj.consulted_claim_ids as unknown[]).filter((x): x is string => typeof x === "string")
		: undefined;
	const research = Array.isArray(obj.research_urls)
		? (obj.research_urls as unknown[]).filter((x): x is string => typeof x === "string")
		: undefined;
	return {
		cv_text: obj.cv_text,
		derived_from_claim_ids: derived,
		consulted_claim_ids: consulted,
		research_urls: research,
	};
}

function parseJsonLoose(raw: string): unknown {
	const trimmed = raw.trim();
	try {
		return JSON.parse(trimmed);
	} catch {
		// fall through
	}
	const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
	if (fence?.[1]) {
		try {
			return JSON.parse(fence[1].trim());
		} catch {
			// fall through
		}
	}
	const firstBrace = trimmed.indexOf("{");
	if (firstBrace >= 0) {
		let depth = 0;
		let inStr = false;
		let escape = false;
		for (let i = firstBrace; i < trimmed.length; i++) {
			const ch = trimmed[i];
			if (escape) {
				escape = false;
				continue;
			}
			if (ch === "\\") {
				escape = true;
				continue;
			}
			if (ch === '"') {
				inStr = !inStr;
				continue;
			}
			if (inStr) continue;
			if (ch === "{") depth++;
			else if (ch === "}") {
				depth--;
				if (depth === 0) {
					try {
						return JSON.parse(trimmed.slice(firstBrace, i + 1));
					} catch {
						return undefined;
					}
				}
			}
		}
	}
	return undefined;
}

async function* readLines(stream: Readable): AsyncGenerator<string> {
	let buffer = "";
	for await (const chunk of stream) {
		buffer += typeof chunk === "string" ? chunk : (chunk as Buffer).toString("utf8");
		for (let idx = buffer.indexOf("\n"); idx >= 0; idx = buffer.indexOf("\n")) {
			yield buffer.slice(0, idx);
			buffer = buffer.slice(idx + 1);
		}
	}
	if (buffer.length > 0) yield buffer;
}

// ---------------- Local helpers (duplicated from codex_cli_structurer for ----------------
// the same reason: each codex adapter is self-contained, matching the
// existing MockStructurer / CodexCliStructurer pattern where each impl owns
// its body.)

function findOnPath(binary: string): boolean {
	const path = process.env.PATH ?? "";
	const sep = process.platform === "win32" ? ";" : ":";
	const exts = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE").split(";") : [""];
	for (const dir of path.split(sep)) {
		for (const ext of exts) {
			if (existsSync(join(dir, binary + ext))) return true;
		}
	}
	return false;
}

function tokenize(text: string): string[] {
	return text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((t) => t.length >= 3);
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
