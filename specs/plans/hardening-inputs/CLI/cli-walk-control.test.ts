// PROTOTYPE control of the planning session (2026-12-30). It walks the command table instead of naming
// commands, so a command added later is held to the same rules without a new test.
// WHY: the operator has no other signal than the exit code and the printed line. A command that prints
// success, or prints nothing, without having done the work leaves a leaked token valid or a ban unset.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { COMMANDS, type Command, runCli, usageText } from "../../../src/cli/index.js";
import { loadConfig } from "../../../src/config.js";
import { openDatabase } from "../../../src/storage/db.js";
import { SubjectRepo } from "../../../src/storage/subject.repo.js";
import { TokensRepo } from "../../../src/storage/tokens.repo.js";

const dir = mkdtempSync(join(tmpdir(), "cli-walk-"));
let db: Database;
beforeEach(() => {
	db = openDatabase(":memory:");
});

interface Run {
	code: number;
	stdout: string[];
	stderr: string[];
}

function run(...argv: string[]): Run {
	const result: Run = { code: 0, stdout: [], stderr: [] };
	try {
		runCli(argv, {
			db,
			config: loadConfig({ SUBJECT: "alice@example.com", DB_PATH: ":memory:" }),
			now: () => Date.parse("2026-06-01T00:00:00Z"),
			io: {
				stdout: (l) => result.stdout.push(l),
				stderr: (l) => result.stderr.push(l),
				exit: (code) => {
					result.code = code;
					throw new Error("__exit__");
				},
			},
		});
	} catch (err) {
		if ((err as Error).message !== "__exit__") throw err;
	}
	return result;
}

// Every row of every table: "nothing was written" is one comparison.
function snapshot(): string {
	const tables = db
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
		.all() as {
		name: string;
	}[];
	return JSON.stringify(tables.map((t) => [t.name, db.prepare(`SELECT * FROM "${t.name}"`).all()]));
}

function file(content: unknown): string {
	const path = join(dir, `${Math.random()}.json`);
	writeFileSync(path, JSON.stringify(content));
	return path;
}

// A well-formed value for each kind of argument, so that only the fault under test is wrong.
function placeholder(arg: string): string {
	if (arg === "file") return file({ visibility: "private" });
	if (arg === "ip") return "203.0.113.7";
	if (arg === "email") return "alice@example.com";
	return "nosuch";
}

const words = (c: Command) => c.name.split(" ");

describe.each(COMMANDS.map((c) => [c.name, c] as const))("cairn %s", (_name, command) => {
	it("has its line in the usage text", () => {
		expect(usageText()).toContain(`cairn ${command.name}`);
	});

	it("refuses a flag it does not know and writes nothing", () => {
		const before = snapshot();
		const r = run(...words(command), ...command.args.map(placeholder), "--no-such-flag", "1");
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toMatch(/Unknown option '--no-such-flag'/);
		expect(r.stdout).toEqual([]);
		expect(snapshot()).toBe(before);
	});

	it("refuses one argument too many and writes nothing", () => {
		const before = snapshot();
		const r = run(...words(command), ...command.args.map(placeholder), "extra");
		expect(r.code).toBe(1);
		expect(r.stdout).toEqual([]);
		expect(snapshot()).toBe(before);
	});

	if (command.args.length > 0) {
		it("refuses a missing argument and writes nothing", () => {
			const before = snapshot();
			const r = run(...words(command));
			expect(r.code).toBe(1);
			expect(r.stdout).toEqual([]);
			expect(snapshot()).toBe(before);
		});
	}

	if (command.args.some((a) => a.endsWith("_id"))) {
		it("fails on an id that does not exist instead of reporting success", () => {
			const before = snapshot();
			const r = run(...words(command), ...command.args.map(placeholder));
			expect(r.code).toBe(1);
			expect(r.stderr.join("\n")).toMatch(/nosuch not found/);
			expect(r.stdout).toEqual([]);
			expect(snapshot()).toBe(before);
		});
	}
});

describe("cairn, named cases", () => {
	it("prints the usage text for an unknown command", () => {
		const r = run("nonsense");
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toContain("usage:");
	});

	it.each([
		[["--days", "-1"], /ambiguous/],
		[["--days=-1"], /whole number from 1 to 365/],
		[["--days"], /argument missing/],
		[["--days", "abc"], /whole number from 1 to 365/],
		[["--days", "1.5"], /whole number from 1 to 365/],
		[["--days", "1e3"], /whole number from 1 to 365/],
		[["--days", "0"], /whole number from 1 to 365/],
		[["--days", "366"], /whole number from 1 to 365/],
		[["--day", "7"], /Unknown option '--day'/],
	])("token issue %j is refused with a reason and issues nothing", (args, reason) => {
		const r = run("token", "issue", ...args);
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toMatch(reason);
		expect(r.stderr.join("\n")).not.toMatch(/^\s+at /m);
		expect(new TokensRepo(db).list()).toEqual([]);
	});

	it("token issue --days 365 is the longest life it gives", () => {
		expect(run("token", "issue", "--days", "365").code).toBe(0);
		expect(new TokensRepo(db).list()[0]!.expires_at).toBe("2027-06-01T00:00:00.000Z");
	});

	it("token revoke works on an id that token list printed", () => {
		run("token", "issue");
		const { token_id } = JSON.parse(run("token", "list").stdout[0]!);
		expect(run("token", "revoke", token_id).stdout).toEqual([`revoked ${token_id}`]);
		expect(new TokensRepo(db).list()[0]!.revoked).toBe(true);
	});

	it("subject verify refuses an address that is not this server's subject", () => {
		const subjects = new SubjectRepo(db);
		subjects.seedSubject("alice@example.com");
		const r = run("subject", "verify", "bob@example.org");
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toMatch(
			/bob@example.org is not this server's subject; the subject is alice@example.com/,
		);
		expect(subjects.isVerified("bob@example.org")).toBe(false);
		expect(subjects.isVerified("alice@example.com")).toBe(false);
	});

	it("subject verify marks the stored spelling and records that no mail was sent", () => {
		const subjects = new SubjectRepo(db);
		subjects.seedSubject("Alice@example.com");
		const r = run("subject", "verify", "alice@example.com");
		expect(r.code).toBe(0);
		expect(subjects.isVerified("Alice@example.com")).toBe(true);
		const row = db
			.prepare("SELECT challenge_method FROM subjects WHERE email = ?")
			.get("Alice@example.com");
		expect(row).toEqual({ challenge_method: "x:manual_cli" });
	});

	it("subject verify leaves a record made by a mail challenge as it is", () => {
		const subjects = new SubjectRepo(db);
		subjects.seedSubject("alice@example.com");
		subjects.markVerified("alice@example.com", { challenge_method: "click_through_link" });
		const before = db.prepare("SELECT * FROM subjects").all();
		const r = run("subject", "verify", "alice@example.com");
		expect(r.code).toBe(0);
		expect(r.stdout.join("\n")).toMatch(/verified already/);
		expect(db.prepare("SELECT * FROM subjects").all()).toEqual(before);
	});

	it("admin bootstrap --subject never reports a subject it did not set", () => {
		const subjects = new SubjectRepo(db);
		subjects.seedSubject("alice@example.com");
		const before = snapshot();
		const r = run("admin", "bootstrap", "--subject", "bob@example.org");
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toMatch(/this server's subject is alice@example.com/);
		expect(r.stdout).toEqual([]);
		expect(snapshot()).toBe(before);
	});

	it("admin bootstrap --subject refuses what is not an address and writes nothing", () => {
		const before = snapshot();
		const r = run("admin", "bootstrap", "--subject", "not-an-address");
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toMatch(/--subject must be an email address/);
		expect(snapshot()).toBe(before);
	});

	it("claim add refuses a field it would otherwise drop", () => {
		const before = snapshot();
		const r = run(
			"claim",
			"add",
			file({ type: "skill", value: { name: "Go" }, visibility: "public", subject: "x@example.org" }),
		);
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toMatch(/unknown field subject/);
		expect(snapshot()).toBe(before);
	});

	it("claim update refuses a misspelt field instead of updating the rest", () => {
		run("claim", "add", file({ type: "skill", value: { name: "Go" }, visibility: "public" }));
		const before = snapshot();
		const id = JSON.parse(run("claim", "list").stdout[0]!).claim_id;
		const r = run("claim", "update", id, file({ visiblity: "private", evidence: [] }));
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toMatch(/unknown field visiblity/);
		expect(snapshot()).toBe(before);
	});
});
