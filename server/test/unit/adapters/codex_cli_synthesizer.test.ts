// #18 CodexCliSynthesizer — unit tests against the Spawner stub seam.
// Real codex binary is never invoked; canned JSONL streams drive every path.
// The dominant invariant tested here is §7.3 anti-fabrication: even if the
// model returns claim_ids that were not in the supplied visible set, the
// synthesizer must drop them and refuse to return a result with zero
// validated citations.

import { PassThrough, Readable, Writable } from "node:stream";
import { beforeEach, describe, expect, it } from "vitest";
import {
	CodexAuthError,
	CodexCliSynthesizer,
	CodexFabricationError,
	CodexQuotaExceededError,
	CodexSchemaViolationError,
	buildCvPrompt,
} from "../../../src/adapters/codex_cli_synthesizer.js";
import type { SpawnedProcess, Spawner } from "../../../src/adapters/codex_process.js";
import type { Claim } from "../../../src/domain/types.js";

// ---------------- Test doubles ----------------

class SpawnerRecorder {
	calls: Array<{ command: string; args: string[]; stdinChunks: string[] }> = [];
	private nextEvents: string[] = [];
	private nextExit: { code: number | null; signal: string | null } = { code: 0, signal: null };

	queueEvents(events: object[]): void {
		this.nextEvents = events.map((e) => `${JSON.stringify(e)}\n`);
	}

	setExit(code: number | null, signal: string | null = null): void {
		this.nextExit = { code, signal };
	}

	spawner: Spawner = (command, args): SpawnedProcess => {
		const call = { command, args, stdinChunks: [] as string[] };
		this.calls.push(call);

		const stdin = new Writable({
			write(chunk, _enc, cb) {
				call.stdinChunks.push(chunk.toString("utf8"));
				cb();
			},
		});

		const stdout = Readable.from(this.nextEvents);
		const stderr = new PassThrough();
		stderr.end();
		const exit = this.nextExit;

		return {
			stdin,
			stdout,
			stderr,
			waitForExit: async () => exit,
		};
	};
}

function makeSynthesizer(spawner: Spawner): CodexCliSynthesizer {
	return new CodexCliSynthesizer({ spawner, skipBinaryCheck: true });
}

function claim(claim_id: string, type: string, value: Record<string, unknown>): Claim {
	return {
		claim_id,
		subject: "alice@example.com",
		type,
		value,
		attestation: { level: "self_attested" },
		visibility: "public",
		created_at: "2026-01-01T00:00:00Z",
		updated_at: "2026-01-01T00:00:00Z",
	};
}

// ---------------- Tests ----------------

describe("#18 CodexCliSynthesizer", () => {
	let recorder: SpawnerRecorder;

	beforeEach(() => {
		recorder = new SpawnerRecorder();
	});

	describe("happy path", () => {
		it("parses an agent_message into a typed CvComposeResult", async () => {
			recorder.queueEvents([
				{ type: "turn_started" },
				{
					type: "agent_message",
					content: JSON.stringify({
						cv_text: "CV for alice@example.com\n\n## Skills\nTypeScript\n\nDerived from: clm_a",
						derived_from_claim_ids: ["clm_a"],
						consulted_claim_ids: ["clm_a", "clm_b"],
					}),
				},
			]);

			const result = await makeSynthesizer(recorder.spawner).composeCv({
				job_description: "Senior engineer",
				visible_claims: [
					claim("clm_a", "skill", { name: "TypeScript" }),
					claim("clm_b", "skill", { name: "Rust" }),
				],
				wiki_excerpts: [],
				research_allowed: false,
				subject: "alice@example.com",
				derived_by: "https://test.invalid",
			});

			expect(result.cv_text).toContain("TypeScript");
			expect(result.derived_from_claim_ids).toEqual(["clm_a"]);
			expect(result.consulted_claim_ids).toEqual(["clm_a", "clm_b"]);
		});

		it("unwraps v0.80+ item.completed events", async () => {
			recorder.queueEvents([
				{
					type: "item.completed",
					item: {
						type: "agent_message",
						text: JSON.stringify({
							cv_text: "CV body. Derived from: clm_a",
							derived_from_claim_ids: ["clm_a"],
						}),
					},
				},
			]);
			const result = await makeSynthesizer(recorder.spawner).composeCv({
				job_description: "anything",
				visible_claims: [claim("clm_a", "skill", { name: "Go" })],
				wiki_excerpts: [],
				research_allowed: false,
				subject: "alice@example.com",
				derived_by: "https://test.invalid",
			});
			expect(result.derived_from_claim_ids).toEqual(["clm_a"]);
		});

		it("passes the prompt via stdin (not argv)", async () => {
			recorder.queueEvents([
				{
					type: "agent_message",
					content: JSON.stringify({
						cv_text: "x. Derived from: clm_a",
						derived_from_claim_ids: ["clm_a"],
					}),
				},
			]);
			await makeSynthesizer(recorder.spawner).composeCv({
				job_description: "JD-MARKER",
				visible_claims: [claim("clm_a", "skill", { name: "Go" })],
				wiki_excerpts: [],
				research_allowed: false,
				subject: "alice@example.com",
				derived_by: "https://test.invalid",
			});
			const call = recorder.calls[0]!;
			// argv carries only flags / model — never the prompt.
			expect(call.args.join(" ")).not.toContain("JD-MARKER");
			// stdin carries the prompt body.
			expect(call.stdinChunks.join("")).toContain("JD-MARKER");
			// Each cited claim is in the prompt body so the model has to cite
			// real ids rather than invent.
			expect(call.stdinChunks.join("")).toContain("clm_a");
		});
	});

	describe("anti-fabrication (§7.3 invariant)", () => {
		it("drops citations to claim_ids not in the visible set", async () => {
			recorder.queueEvents([
				{
					type: "agent_message",
					content: JSON.stringify({
						cv_text: "Derived from: clm_a, clm_fabricated",
						derived_from_claim_ids: ["clm_a", "clm_fabricated"],
					}),
				},
			]);

			const result = await makeSynthesizer(recorder.spawner).composeCv({
				job_description: "any role",
				visible_claims: [claim("clm_a", "skill", { name: "Go" })],
				wiki_excerpts: [],
				research_allowed: false,
				subject: "alice@example.com",
				derived_by: "https://test.invalid",
			});

			// The fabricated id is silently dropped; the real one is kept.
			// (Refusal happens only when the validated list ends up empty.)
			expect(result.derived_from_claim_ids).toEqual(["clm_a"]);
		});

		it("throws CodexFabricationError when EVERY cited id is fabricated", async () => {
			recorder.queueEvents([
				{
					type: "agent_message",
					content: JSON.stringify({
						cv_text: "Derived from: clm_fake",
						derived_from_claim_ids: ["clm_fake_1", "clm_fake_2"],
					}),
				},
			]);

			await expect(
				makeSynthesizer(recorder.spawner).composeCv({
					job_description: "any role",
					visible_claims: [claim("clm_a", "skill", { name: "Go" })],
					wiki_excerpts: [],
				research_allowed: false,
					subject: "alice@example.com",
					derived_by: "https://test.invalid",
				}),
			).rejects.toBeInstanceOf(CodexFabricationError);
		});

		it("refuses to compose when visible_claims is empty", async () => {
			// Don't even spawn — refuse upfront. Otherwise the model has no
			// grounding and any output is fabricated.
			await expect(
				makeSynthesizer(recorder.spawner).composeCv({
					job_description: "any role",
					visible_claims: [],
					wiki_excerpts: [],
				research_allowed: false,
					subject: "alice@example.com",
					derived_by: "https://test.invalid",
				}),
			).rejects.toBeInstanceOf(CodexFabricationError);
			// Spawner was never called — that's the contract.
			expect(recorder.calls).toHaveLength(0);
		});
	});

	describe("typed error mapping", () => {
		it("maps quota_exceeded events to CodexQuotaExceededError", async () => {
			recorder.queueEvents([
				{ type: "error", symbol: "quota_exceeded", detail: "subscription limit" },
			]);
			await expect(
				makeSynthesizer(recorder.spawner).composeCv({
					job_description: "any",
					visible_claims: [claim("clm_a", "skill", { name: "Go" })],
					wiki_excerpts: [],
				research_allowed: false,
					subject: "alice@example.com",
					derived_by: "https://test.invalid",
				}),
			).rejects.toBeInstanceOf(CodexQuotaExceededError);
		});

		it("maps not_authenticated events to CodexAuthError", async () => {
			recorder.queueEvents([
				{ type: "error", symbol: "not_authenticated", detail: "token refresh failed" },
			]);
			await expect(
				makeSynthesizer(recorder.spawner).composeCv({
					job_description: "any",
					visible_claims: [claim("clm_a", "skill", { name: "Go" })],
					wiki_excerpts: [],
				research_allowed: false,
					subject: "alice@example.com",
					derived_by: "https://test.invalid",
				}),
			).rejects.toBeInstanceOf(CodexAuthError);
		});

		it("maps a missing final-message event to CodexSchemaViolationError", async () => {
			recorder.queueEvents([{ type: "turn_started" }, { type: "turn_ended" }]);
			await expect(
				makeSynthesizer(recorder.spawner).composeCv({
					job_description: "any",
					visible_claims: [claim("clm_a", "skill", { name: "Go" })],
					wiki_excerpts: [],
				research_allowed: false,
					subject: "alice@example.com",
					derived_by: "https://test.invalid",
				}),
			).rejects.toBeInstanceOf(CodexSchemaViolationError);
		});

		it("maps malformed agent_message content to CodexSchemaViolationError", async () => {
			recorder.queueEvents([
				// content present but missing the required `cv_text` field.
				{ type: "agent_message", content: JSON.stringify({ derived_from_claim_ids: [] }) },
			]);
			await expect(
				makeSynthesizer(recorder.spawner).composeCv({
					job_description: "any",
					visible_claims: [claim("clm_a", "skill", { name: "Go" })],
					wiki_excerpts: [],
				research_allowed: false,
					subject: "alice@example.com",
					derived_by: "https://test.invalid",
				}),
			).rejects.toBeInstanceOf(CodexSchemaViolationError);
		});
	});

	describe("buildCvPrompt", () => {
		it("includes every visible claim_id in the prompt so the model can cite them", () => {
			const prompt = buildCvPrompt({
				job_description: "JD",
				visible_claims: [
					claim("clm_one", "skill", { name: "Go" }),
					claim("clm_two", "employment", { employer: "Acme" }),
				],
				wiki_excerpts: [],
				research_allowed: false,
				subject: "alice@example.com",
			});
			expect(prompt).toContain("clm_one");
			expect(prompt).toContain("clm_two");
		});

		it("includes wiki excerpt bodies under their slug headers", () => {
			const prompt = buildCvPrompt({
				job_description: "JD",
				visible_claims: [claim("clm_a", "skill", { name: "Go" })],
				wiki_excerpts: [{ slug: "fintech", kind: "industry", body: "FINTECH_BODY_MARKER" }],
				research_allowed: false,
				subject: "alice@example.com",
			});
			expect(prompt).toContain("[wiki:industry/fintech]");
			expect(prompt).toContain("FINTECH_BODY_MARKER");
		});

		it("instructs the model to research when research_allowed=true", () => {
			const enabled = buildCvPrompt({
				job_description: "JD with https://acme.com",
				visible_claims: [claim("clm_a", "skill", { name: "Go" })],
				wiki_excerpts: [],
				research_allowed: true,
				subject: "alice@example.com",
			});
			expect(enabled).toMatch(/allowed to research/i);
			expect(enabled).toContain("research_urls");
		});

		it("forbids external tools when research_allowed=false", () => {
			const disabled = buildCvPrompt({
				job_description: "JD",
				visible_claims: [claim("clm_a", "skill", { name: "Go" })],
				wiki_excerpts: [],
				research_allowed: false,
				subject: "alice@example.com",
			});
			expect(disabled).toMatch(/research is disabled/i);
		});
	});

	describe("research_urls plumbing", () => {
		it("surfaces research_urls from the model output", async () => {
			recorder.queueEvents([
				{
					type: "agent_message",
					content: JSON.stringify({
						cv_text: "Derived from: clm_a",
						derived_from_claim_ids: ["clm_a"],
						research_urls: ["https://acme.com", "https://acme.com/careers"],
					}),
				},
			]);
			const result = await makeSynthesizer(recorder.spawner).composeCv({
				job_description: "JD with https://acme.com",
				visible_claims: [claim("clm_a", "skill", { name: "Go" })],
				wiki_excerpts: [],
				research_allowed: true,
				subject: "alice@example.com",
				derived_by: "https://test.invalid",
			});
			expect(result.research_urls).toEqual(["https://acme.com", "https://acme.com/careers"]);
		});

		it("returns [] when the model omits research_urls", async () => {
			recorder.queueEvents([
				{
					type: "agent_message",
					content: JSON.stringify({
						cv_text: "Derived from: clm_a",
						derived_from_claim_ids: ["clm_a"],
					}),
				},
			]);
			const result = await makeSynthesizer(recorder.spawner).composeCv({
				job_description: "JD",
				visible_claims: [claim("clm_a", "skill", { name: "Go" })],
				wiki_excerpts: [],
				research_allowed: false,
				subject: "alice@example.com",
				derived_by: "https://test.invalid",
			});
			expect(result.research_urls).toEqual([]);
		});
	});
});
