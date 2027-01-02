// The command line can be the first program to touch a database: on a new installation, and after
// an upgrade before the server was started. It has to bring the tables up to date itself.
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../../src/cli/index.js";
import { loadConfig } from "../../../src/config.js";
import { openDatabase } from "../../../src/storage/db.js";
import {
	databaseFromFixture,
	removeTempDatabases,
	schemaOf,
	tableRows,
	tempDatabasePath,
} from "../../helpers/schema.js";

afterEach(removeTempDatabases);

// No database is passed in: the command opens the file that its settings name.
function cli(path: string, ...argv: string[]): string[] {
	const out: string[] = [];
	runCli(argv, {
		config: loadConfig({ SUBJECT: "alice@example.com", DB_PATH: path }),
		io: {
			stdout: (l) => out.push(l),
			stderr: (l) => out.push(l),
			exit: () => {
				throw new Error(out.join("\n"));
			},
		},
	});
	return out;
}

function expectTablesOfANewDatabase(path: string): void {
	const got = new Database(path, { readonly: true });
	const fresh = openDatabase(":memory:");
	const have = schemaOf(got);
	// An old database may hold more: tables of removed features stay.
	for (const [name, sql] of schemaOf(fresh)) expect(have.get(name), name).toBe(sql);
	got.close();
	fresh.close();
}

describe("the first command on a database", () => {
	it("works on a file that does not exist and creates the tables", () => {
		const path = tempDatabasePath();
		let out: string[] = [];

		expect(() => {
			out = cli(path, "admin", "bootstrap", "--subject", "alice@example.com");
		}).not.toThrow();

		expect(out.some((line) => line.startsWith("admin_token: "))).toBe(true);
		expectTablesOfANewDatabase(path);
	});

	it("works on a database of the first released layout and keeps its rows", () => {
		const path = databaseFromFixture("897f972.sql");
		const old = new Database(path, { readonly: true });
		const rows = tableRows(old);
		old.close();
		let out: string[] = [];

		expect(() => {
			out = cli(path, "claim", "list");
		}).not.toThrow();

		expect(out.map((line) => JSON.parse(line).claim_id)).toEqual(["clm_fixture_1"]);
		expectTablesOfANewDatabase(path);
		const upgraded = new Database(path, { readonly: true });
		const now = tableRows(upgraded);
		upgraded.close();
		for (const [table, before] of Object.entries(rows)) {
			expect(now[table], table).toMatchObject(before);
		}
	});
});
