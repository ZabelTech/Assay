import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDatabase } from "../../../src/storage/db.js";
import { TokensRepo } from "../../../src/storage/tokens.repo.js";
import { CLI_NOW, callCli } from "../../helpers/cli.js";

let db: Database;
beforeEach(() => {
	db = openDatabase(":memory:");
});
afterEach(() => db.close());

it.each([
	[["--days", "-1"], /ambiguous/],
	[["--days=-1"], /--days must be a whole number/],
	[["--days"], /argument missing/],
	[["--days", "abc"], /--days must be a whole number/],
	[["--days", "1.5"], /--days must be a whole number/],
	[["--days", "1e3"], /--days must be a whole number/],
	[["--days", "0"], /--days: expires_at must be in the future/],
	[["--days", "366"], /--days: expires_at must be within 365 days/],
	[["--days", "99999"], /--days: expires_at must be within 365 days/],
	[["--day", "7"], /Unknown option '--day'/],
])("token issue %j refuses the input with a reason and issues nothing", (args, reason) => {
	const r = callCli(["token", "issue", ...args], { db });
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr).toHaveLength(1);
	expect(r.stderr[0]).toMatch(reason);
	expect(new TokensRepo(db).list()).toEqual([]);
});

it("accepts the longest reader token lifetime of 365 days", () => {
	expect(callCli(["token", "issue", "--days", "365"], { db }).code).toBe(0);
	expect(new TokensRepo(db).list()).toMatchObject([{ expires_at: "2027-06-01T00:00:00.000Z" }]);
});

it("lists token metadata without secrets or hashes and revokes a listed id", () => {
	const issued = callCli(["token", "issue", "--audience=Hiring", "--purpose=-review"], { db });
	expect(issued.code).toBe(0);
	const listed = callCli(["token", "list"], { db });
	expect(listed.code).toBe(0);
	expect(listed.stderr).toEqual([]);
	expect(listed.stdout).toHaveLength(1);
	const [line] = listed.stdout;
	const id = issued.stdout[0]?.replace(/^token_id: /, "");
	expect(JSON.parse(line!)).toEqual({
		token_id: id,
		audience_hint: "Hiring",
		purpose: "-review",
		created_at: new Date(CLI_NOW).toISOString(),
		expires_at: new Date(CLI_NOW + 90 * 86_400_000).toISOString(),
		revoked: false,
	});
	expect(callCli(["token", "revoke", id!], { db }).stdout).toEqual([`revoked ${id}`]);
	expect(new TokensRepo(db).list()).toMatchObject([{ revoked: true }]);
});
