import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/storage/db.js";
import { cliFiles } from "../../helpers/cli.js";

const here = dirname(fileURLToPath(import.meta.url));
const entry = join(here, "../../../src/cli/index.ts");
const { cleanup, dir } = cliFiles();
afterAll(cleanup);
const work = join(dir, "cli entry");
mkdirSync(work);

// Resolve the loader up front so the child can run from a different directory.
const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const root = join(here, "../../../..");

function cairn(
	path: string,
	args: string[],
	env: Record<string, string> = {},
	options: { nodeFlags?: string[]; cwd?: string; input?: string } = {},
) {
	const result = spawnSync(
		process.execPath,
		[...(options.nodeFlags ?? []), "--import", tsx, path, ...args],
		{
			encoding: "utf8",
			cwd: options.cwd,
			input: options.input,
			env: { PATH: process.env.PATH ?? "", DB_PATH: ":memory:", ...env },
			timeout: 30_000,
		},
	);
	if (result.error) throw result.error;
	return result;
}

describe("cairn runs however its path is written", () => {
	const link = join(work, "cairn link.ts");
	symlinkSync(entry, link);
	const linkedRoot = join(work, "linked root");
	symlinkSync(root, linkedRoot);
	const throughLink = join(linkedRoot, relative(root, entry));

	it.each([
		["absolute path", () => cairn(entry, ["nonsense"], { RATE_LIMIT_MAX: "sixty" })],
		["relative path", () => cairn(relative(work, entry), ["nonsense"], {}, { cwd: work })],
		["path without extension", () => cairn(entry.replace(/\.ts$/, ""), ["nonsense"])],
		["symlink in a directory with a space", () => cairn(link, ["nonsense"])],
		["checkout behind a symlink", () => cairn(throughLink, ["nonsense"])],
		[
			"checkout behind a symlink, main path kept as typed",
			() => cairn(throughLink, ["nonsense"], {}, { nodeFlags: ["--preserve-symlinks-main"] }),
		],
	])(
		"%s: an unknown command prints usage and exits 1",
		(_form, start) => {
			const r = start();
			expect(r.stdout).toBe("");
			expect(r.stderr).toMatch(/^usage:/);
			expect(r.status).toBe(1);
		},
		40_000,
	);
});

it("reports an invalid setting in one line", () => {
	const r = cairn(entry, ["claim", "list"], { RATE_LIMIT_MAX: "sixty" });
	expect(r.status).toBe(1);
	expect(r.stdout).toBe("");
	expect(r.stderr).toMatch(/^Configuration error: RATE_LIMIT_MAX [^\r\n]+\n$/);
}, 40_000);

it("reports a rejected claim in one line that names the field", () => {
	const db = join(work, "reject.db");
	openDatabase(db).close();
	const r = cairn(
		entry,
		["claim", "add", "-"],
		{ DB_PATH: db, SUBJECT: "alice@example.com" },
		{
			input: JSON.stringify({ type: "skill", value: { name: "Go" }, visibility: "secret" }),
		},
	);
	expect(r.status).toBe(1);
	expect(r.stdout).toBe("");
	expect(r.stderr).toMatch(/^claim [^\r\n]+: visibility: [^\r\n]+\n$/);
}, 40_000);
