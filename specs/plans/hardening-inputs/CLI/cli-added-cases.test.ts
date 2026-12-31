// PROTOTYPE control of the planning session (2026-12-30), second round: cases that the check of the
// brief asked for and that the three other control files lack.
// WHY: (1) the database rule needs no process start: `runCli` with a `config` and without a `db` opens
// the file itself. (2) "No stack" was held for a bad setting and a rejected claim only; a file that is
// missing or is not JSON, and an error of a kind the CLI does not know, must end the same way.
// (3) `claim update` must leave the refusal for an endorsed value to the write path, in one step.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "better-sqlite3";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { COMMANDS, runCli } from "../../../src/cli/index.js";
import { loadConfig } from "../../../src/config.js";
import { ClaimsRepo } from "../../../src/storage/claims.repo.js";
import { openDatabase } from "../../../src/storage/db.js";
import { emailAttestedEndorsement } from "../../fixtures/claims.js";

const dir = mkdtempSync(join(tmpdir(), "assay-cli-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let db: Database;
beforeEach(() => {
	db = openDatabase(":memory:");
});

interface Run {
	code: number;
	stdout: string[];
	stderr: string[];
}

// `use.db` absent: runCli opens the database that `use.env.DB_PATH` names, as the operator's shell does.
function run(argv: string[], use: { db?: Database; env?: Record<string, string> } = {}): Run {
	const result: Run = { code: 0, stdout: [], stderr: [] };
	try {
		runCli(argv, {
			db: use.db,
			config: loadConfig({ SUBJECT: "alice@example.com", DB_PATH: ":memory:", ...use.env }),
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
		// Anything else that leaves runCli is a failure of the case: the operator would see a stack.
		if ((err as Error).message !== "__exit__") throw err;
	}
	return result;
}

function snapshot(): string {
	const tables = db
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
		.all() as { name: string }[];
	return JSON.stringify(tables.map((t) => [t.name, db.prepare(`SELECT * FROM "${t.name}"`).all()]));
}

// One printed string that holds a line break would hide a stack in "one line".
function expectOneLine(r: Run, holds: string | RegExp): void {
	expect(r.stderr).toHaveLength(1);
	expect(r.stderr[0]).not.toContain("\n");
	if (typeof holds === "string") expect(r.stderr[0]).toContain(holds);
	else expect(r.stderr[0]).toMatch(holds);
}

describe("cairn and the database file, in process", () => {
	it("an unknown command creates no database", () => {
		const path = join(dir, "unknown-command.db");
		const r = run(["nonsense"], { env: { DB_PATH: path } });
		expect(r.code).toBe(1);
		expect(r.stderr.join("\n")).toContain("usage:");
		expect(existsSync(path)).toBe(false);
	});

	it("a mistyped flag creates no database", () => {
		const path = join(dir, "bad-flag.db");
		const r = run(["claim", "list", "--no-such-flag"], { env: { DB_PATH: path } });
		expect(r.code).toBe(1);
		expect(existsSync(path)).toBe(false);
	});

	it("token issue against a path with no database fails in one line and creates nothing", () => {
		const folder = join(dir, "missing");
		mkdirSync(folder);
		const path = join(folder, "cairn.db");
		const r = run(["token", "issue"], { env: { DB_PATH: path } });
		expect(r.code).toBe(1);
		expect(r.stdout).toEqual([]);
		expect(r.stderr).toEqual([`no database at ${path}; check DB_PATH`]);
		expect(readdirSync(folder)).toEqual([]);
	});

	it("claim list may start a new database and says so on stderr", () => {
		const path = join(dir, "fresh.db");
		const r = run(["claim", "list"], { env: { DB_PATH: path } });
		expect(r.code).toBe(0);
		expect(r.stdout).toEqual([]);
		expect(r.stderr.join("\n")).toContain(`creating a new database at ${path}`);
		expect(existsSync(path)).toBe(true);
	});
});

describe("a file the operator names", () => {
	const readers = ["claim add", "claim update", "claim import"];

	it("is read by exactly three commands", () => {
		// `file` means a JSON input file. The file that `backup` writes has another argument name.
		expect(COMMANDS.filter((c) => c.args.includes("file")).map((c) => c.name)).toEqual(readers);
	});

	for (const name of readers) {
		const command = COMMANDS.find((c) => c.name === name);
		const argv = (path: string) => [
			...name.split(" "),
			...(command?.args ?? []).map((a) => (a === "file" ? path : "nosuch")),
		];

		it(`${name}: a path that does not exist is one line that names it`, () => {
			const before = snapshot();
			const missing = join(dir, "no-such-file.json");
			const r = run(argv(missing), { db });
			expect(r.code).toBe(1);
			expect(r.stdout).toEqual([]);
			expectOneLine(r, missing);
			expect(snapshot()).toBe(before);
		});

		it(`${name}: a file that is not JSON is one line that names it`, () => {
			const before = snapshot();
			const broken = join(dir, "broken.json");
			writeFileSync(broken, "{ not json");
			const r = run(argv(broken), { db });
			expect(r.code).toBe(1);
			expect(r.stdout).toEqual([]);
			expectOneLine(r, broken);
			expect(snapshot()).toBe(before);
		});
	}
});

describe("a failure of a kind the CLI does not know", () => {
	it("is one line and exit code 1, and never leaves runCli", () => {
		db.exec("DROP TABLE tokens");
		const r = run(["token", "list"], { db });
		expect(r.code).toBe(1);
		expect(r.stdout).toEqual([]);
		expectOneLine(r, /no such table/);
	});
});

describe("claim update and an endorsed value", () => {
	it("a new value is refused by the write path, in its words, and the claim stays as it was", () => {
		const claims = new ClaimsRepo(db);
		const claim = { ...emailAttestedEndorsement, claim_id: "clm_endorsed" };
		claims.insert(claim);
		const value = { ...claim.value, summary: "Rewritten by the subject." };
		// The words come from the write path itself: a copy of the rule in the CLI would say its own.
		let refusal = "";
		try {
			claims.update("clm_endorsed", (existing) => ({ ...existing, value }));
		} catch (err) {
			refusal = (err as Error).message;
		}
		expect(refusal).not.toBe("");
		const before = snapshot();
		const patch = join(dir, "patch.json");
		writeFileSync(patch, JSON.stringify({ value }));
		const r = run(["claim", "update", "clm_endorsed", patch], { db });
		expect(r.code).toBe(1);
		expect(r.stdout).toEqual([]);
		expectOneLine(r, refusal);
		expect(snapshot()).toBe(before);
	});

	it("a change that leaves the value alone still works", () => {
		new ClaimsRepo(db).insert({ ...emailAttestedEndorsement, claim_id: "clm_endorsed" });
		const patch = join(dir, "patch-visibility.json");
		writeFileSync(patch, JSON.stringify({ visibility: "private" }));
		const r = run(["claim", "update", "clm_endorsed", patch], { db });
		expect(r.code).toBe(0);
		expect(new ClaimsRepo(db).get("clm_endorsed")?.visibility).toBe("private");
	});
});
