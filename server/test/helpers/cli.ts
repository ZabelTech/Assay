import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import { type CliDeps, runCli } from "../../src/cli/index.js";
import { loadConfig } from "../../src/config.js";

export const CLI_NOW = Date.parse("2026-06-01T00:00:00Z");

export function callCli(
	argv: string[],
	deps: Partial<Omit<CliDeps, "io">> = {},
): { code: number; stdout: string[]; stderr: string[] } {
	const exit = Symbol("cli exit");
	const result = { code: 0, stdout: [] as string[], stderr: [] as string[] };
	try {
		runCli(argv, {
			config: loadConfig({ DB_PATH: ":memory:", SUBJECT: "alice@example.com" }),
			now: () => CLI_NOW,
			...deps,
			io: {
				stdout: (line) => result.stdout.push(...line.split(/\r?\n/)),
				stderr: (line) => result.stderr.push(...line.split(/\r?\n/)),
				exit: (code) => {
					result.code = code;
					throw exit;
				},
			},
		});
	} catch (err) {
		if (err !== exit) throw err;
	}
	return result;
}

export function cliFiles() {
	const dir = mkdtempSync(join(tmpdir(), "assay-cli-"));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));
	let count = 0;
	return {
		dir,
		file(content: unknown): string {
			const path = join(dir, `${++count}.json`);
			writeFileSync(path, JSON.stringify(content));
			return path;
		},
	};
}
