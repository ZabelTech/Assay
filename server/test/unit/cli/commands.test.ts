import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Database } from "better-sqlite3";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { COMMANDS, usageText } from "../../../src/cli/index.js";
import { loadConfig } from "../../../src/config.js";
import { openDatabase } from "../../../src/storage/db.js";
import { callCli, cliFiles } from "../../helpers/cli.js";
import { tableRows } from "../../helpers/schema.js";

const { cleanup, dir, file } = cliFiles();
afterAll(cleanup);
let db: Database;
beforeEach(() => {
	db = openDatabase(":memory:");
});
afterEach(() => db.close());

const ids = ["token revoke", "claim update", "claim remove", "match show", "match remove"];
const readers = ["claim add", "claim update", "claim import"];

it("describes all 21 commands and names the ones that take IDs and read files", () => {
	expect(COMMANDS).toHaveLength(21);
	expect(COMMANDS.filter((c) => c.args.some((a) => a.endsWith("_id"))).map((c) => c.name)).toEqual(
		ids,
	);
	expect(COMMANDS.filter((c) => c.args.includes("file")).map((c) => c.name)).toEqual(readers);
});

function placeholder(arg: string): string {
	if (arg === "file") return file({ visibility: "private" });
	if (arg === "target") return join(dir, "unused.db");
	if (arg === "ip") return "203.0.113.7";
	if (arg === "email") return "alice@example.com";
	return "nosuch";
}

function refused(argv: string[], reason: string | RegExp): void {
	const before = tableRows(db);
	const r = callCli(argv, { db });
	expect(r.code).toBe(1);
	expect(r.stderr).toHaveLength(1);
	expect(r.stderr[0]).toMatch(reason);
	expect(r.stdout).toEqual([]);
	expect(tableRows(db)).toEqual(before);
}

describe.each(COMMANDS.map((command) => [command.name, command] as const))(
	"cairn %s",
	(_name, command) => {
		const words = command.name.split(" ");
		it("has its line in the usage text", () => {
			expect(usageText()).toContain(`cairn ${command.name}`);
		});

		it("refuses a flag it does not know and writes nothing", () => {
			refused(
				[...words, ...command.args.map(placeholder), "--no-such-flag", "1"],
				"Unknown option '--no-such-flag'",
			);
		});

		it("refuses one argument too many and writes nothing", () => {
			refused([...words, ...command.args.map(placeholder), "extra"], /takes \d+ argument/);
		});

		if (command.args.length > 0) {
			it("refuses a missing argument and writes nothing", () => {
				refused([...words, ...command.args.slice(0, -1).map(placeholder)], /takes \d+ argument/);
			});
		}

		if (ids.includes(command.name)) {
			it("fails on an id that does not exist", () => {
				refused([...words, ...command.args.map(placeholder)], "nosuch not found");
			});
		}

		if (readers.includes(command.name)) {
			const argv = (path: string) => [
				...words,
				...command.args.map((a) => (a === "file" ? path : placeholder(a))),
			];

			it("names a missing file in one line and writes nothing", () => {
				const missing = join(dir, "no-such-file.json");
				refused(argv(missing), missing);
			});

			it("names a broken JSON file in one line and writes nothing", () => {
				const broken = join(dir, "broken.json");
				writeFileSync(broken, "{ invalid");
				refused(argv(broken), broken);
			});
		}
	},
);

it("prints one line for an unexpected SQLite error", () => {
	db.exec("DROP TABLE tokens");
	refused(["token", "list"], /no such table/);
});

it("prints usage for an unknown command before opening a database", () => {
	const path = join(dir, "unknown-command.db");
	const r = callCli(["nonsense"], { config: loadConfig({ DB_PATH: path }) });
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr).toContain("usage:");
	expect(existsSync(path)).toBe(false);
});

it("refuses a mistyped flag before opening a database", () => {
	const path = join(dir, "bad-flag.db");
	const r = callCli(["claim", "list", "--no-such-flag"], { config: loadConfig({ DB_PATH: path }) });
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr).toHaveLength(1);
	expect(r.stderr[0]).toContain("Unknown option '--no-such-flag'");
	expect(existsSync(path)).toBe(false);
});

it("refuses to issue a token if the database is missing and creates nothing", () => {
	const folder = join(dir, "missing");
	mkdirSync(folder);
	const path = join(folder, "cairn.db");
	const r = callCli(["token", "issue"], { config: loadConfig({ DB_PATH: path }) });
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr).toEqual([`no database at ${path}; check DB_PATH`]);
	expect(readdirSync(folder)).toEqual([]);
});

it("announces when claim list creates a new database", () => {
	const path = join(dir, "fresh.db");
	const r = callCli(["claim", "list"], { config: loadConfig({ DB_PATH: path }) });
	expect(r.code).toBe(0);
	expect(r.stdout).toEqual([]);
	expect(r.stderr).toEqual([`creating a new database at ${path}`]);
	expect(existsSync(path)).toBe(true);
});
