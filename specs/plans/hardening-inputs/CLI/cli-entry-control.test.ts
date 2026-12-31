// PROTOTYPE control of the planning session (2026-12-30): the CLI as a process.
// WHY: every in-process test injects db, config and io, so none of them sees the entry check, the
// settings load, the database file or the exit code the operator's shell gets.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/storage/db.js";

// CLI_ENTRY lets the same file run against another entry file (used once to show today's result).
const here = dirname(fileURLToPath(import.meta.url));
const entry = process.env.CLI_ENTRY ?? join(here, "../../../src/cli/index.ts");
const work = mkdtempSync(join(tmpdir(), "cli entry "));

// The loader is named by its file, so that a child with another working directory finds it.
const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const root = join(here, "../../../..");

function cairn(
	path: string,
	args: string[],
	env: Record<string, string> = {},
	nodeFlags: string[] = [],
	cwd?: string,
) {
	const r = spawnSync(process.execPath, [...nodeFlags, "--import", tsx, path, ...args], {
		encoding: "utf8",
		cwd,
		env: { PATH: process.env.PATH ?? "", DB_PATH: ":memory:", ...env },
	});
	return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe("cairn runs however its path is written", () => {
	const link = join(work, "cairn link.ts");
	symlinkSync(entry, link);
	// The whole checkout behind a symlink, as a release directory would be.
	const linkedRoot = join(work, "linked root");
	symlinkSync(root, linkedRoot);
	const throughLink = join(linkedRoot, relative(root, entry));

	it.each([
		["absolute path", () => cairn(entry, ["nonsense"])],
		["relative path", () => cairn(relative(work, entry), ["nonsense"], {}, [], work)],
		["path without extension", () => cairn(entry.replace(/\.ts$/, ""), ["nonsense"])],
		["symlink in a directory with a space", () => cairn(link, ["nonsense"])],
		["checkout behind a symlink", () => cairn(throughLink, ["nonsense"])],
		[
			"checkout behind a symlink, main path kept as typed",
			() => cairn(throughLink, ["nonsense"], {}, ["--preserve-symlinks-main"]),
		],
	])("%s: an unknown command prints the usage text and exits 1", (_form, start) => {
		const r = start();
		expect(r.stderr).toContain("usage:");
		expect(r.code).toBe(1);
	});
});

describe("cairn and the database file", () => {
	it("an unknown command creates no database", () => {
		const db = join(work, "unknown-command.db");
		const r = cairn(entry, ["nonsense"], { DB_PATH: db });
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("usage:");
		expect(existsSync(db)).toBe(false);
	});

	it("a mistyped flag creates no database", () => {
		const db = join(work, "bad-flag.db");
		const r = cairn(entry, ["claim", "list", "--no-such-flag"], { DB_PATH: db });
		expect(r.code).toBe(1);
		expect(existsSync(db)).toBe(false);
	});

	it("token issue against a path with no database fails in one line and creates nothing", () => {
		const dir = join(work, "missing");
		mkdirSync(dir);
		const db = join(dir, "cairn.db");
		const r = cairn(entry, ["token", "issue"], { DB_PATH: db });
		expect(r.code).toBe(1);
		expect(r.stdout).toBe("");
		expect(r.stderr.trim()).toBe(`no database at ${db}; check DB_PATH`);
		expect(readdirSync(dir)).toEqual([]);
	});

	it("claim list may start a new database and says so on stderr", () => {
		const db = join(work, "fresh.db");
		const r = cairn(entry, ["claim", "list"], { DB_PATH: db });
		expect(r.code).toBe(0);
		expect(r.stdout).toBe("");
		expect(r.stderr).toContain(`creating a new database at ${db}`);
		expect(existsSync(db)).toBe(true);
	});

	it("a bad setting is one line that names it, not a stack", () => {
		const r = cairn(entry, ["claim", "list"], { IP_BAN_HOURS: "ten" });
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("IP_BAN_HOURS");
		expect(r.stderr).not.toMatch(/^\s+at /m);
		expect(r.stderr.trim().split("\n")).toHaveLength(1);
	});

	it("a rejected claim is one line per problem, not a stack", () => {
		const db = join(work, "reject.db");
		openDatabase(db).close();
		const r = spawnSync(process.execPath, ["--import", "tsx", entry, "claim", "add", "-"], {
			encoding: "utf8",
			input: JSON.stringify({ type: "skill", value: { name: "Go" }, visibility: "secret" }),
			env: { PATH: process.env.PATH ?? "", DB_PATH: db, SUBJECT: "alice@example.com" },
		});
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/^visibility: /);
		expect(r.stderr).not.toMatch(/^\s+at /m);
	});
});
