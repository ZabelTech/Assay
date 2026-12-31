// Real child processes: these failures live in Node's process events, which a stub cannot show.
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CodexCliSynthesizer } from "../../../src/adapters/codex_cli_synthesizer.js";
import { spawnCodex } from "../../../src/adapters/codex_process.js";

const dir = mkdtempSync(join(tmpdir(), "assay-codex-"));

function compose(codexBinary: string) {
	return new CodexCliSynthesizer({ codexBinary, skipBinaryCheck: true }).composeCv({
		// Larger than a pipe buffer, so writing it fails when codex quits without reading.
		job_description: "x".repeat(500_000),
		visible_claims: [
			{
				claim_id: "clm_a",
				subject: "alice@example.com",
				type: "skill",
				value: { name: "TypeScript" },
				attestation: { level: "self_attested" },
				visibility: "public",
				created_at: "2026-01-01T00:00:00Z",
				updated_at: "2026-01-01T00:00:00Z",
			},
		],
		wiki_excerpts: [],
		research_allowed: false,
		subject: "alice@example.com",
		derived_by: "https://test.invalid",
	});
}

describe("spawnCodex", () => {
	// WHY: an unhandled 'error' event or rejection ends the process, and with it the public page.
	// Vitest fails the run on either.
	it("fails only the request when codex cannot be started", async () => {
		await expect(compose(join(dir, "missing"))).rejects.toThrow("ENOENT");
	});

	it("fails only the request, with codex's own message, when codex quits early", async () => {
		const path = join(dir, "quits");
		writeFileSync(path, "#!/bin/sh\necho 'unsupported model' >&2\nexit 1\n");
		chmodSync(path, 0o755);
		await expect(compose(path)).rejects.toThrow("unsupported model");
	});

	it("reports the exit even to a caller that asks after it happened", async () => {
		const proc = spawnCodex("sh", ["-c", "exit 3"]);
		await proc.waitForExit();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(await proc.waitForExit()).toEqual({ code: 3, signal: null });
	});

	it("ends a run that never finishes", async () => {
		const proc = spawnCodex("sleep", ["30"], 100);
		const read = (async () => {
			for await (const _ of proc.stdout);
		})();
		await expect(read).rejects.toThrow("did not finish");
		await expect(proc.waitForExit()).rejects.toThrow("did not finish");
	});
});
