import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Database } from "better-sqlite3";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { loadConfig } from "../../../src/config.js";
import { openDatabase } from "../../../src/storage/db.js";
import { SubjectRepo } from "../../../src/storage/subject.repo.js";
import { CLI_NOW, callCli, cliFiles } from "../../helpers/cli.js";
import { tableRows } from "../../helpers/schema.js";
import { buildTestServer } from "../../helpers/server.js";

const { cleanup, dir } = cliFiles();
afterAll(cleanup);
const alice = "alice@example.com";
let db: Database;
let subjects: SubjectRepo;
beforeEach(() => {
	db = openDatabase(":memory:");
	subjects = new SubjectRepo(db);
});
afterEach(() => db.close());

it("refuses to verify another address and leaves both addresses unverified", () => {
	subjects.seedSubject(alice);
	const before = tableRows(db);
	const r = callCli(["subject", "verify", "bob@example.org"], { db });
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr).toEqual([
		"the subject of this server is alice@example.com, not bob@example.org",
	]);
	expect(tableRows(db)).toEqual(before);
});

it("verifies the stored spelling and prints the recorded method and time without a mail challenge", () => {
	const stored = "Alice@example.com";
	subjects.seedSubject(stored);
	const r = callCli(["subject", "verify", alice], { db });
	expect(r.code).toBe(0);
	expect(r.stderr).toEqual([]);
	const record = subjects.verificationOf(stored);
	expect(record).toMatchObject({ verified: true, challenge_method: "x:manual_cli" });
	expect(record.verified_at).toBeTruthy();
	expect(r.stdout.join("\n")).toContain(`marked ${stored} verified`);
	expect(r.stdout.join("\n")).toContain("no mail challenge took place");
	expect(r.stdout.join("\n")).toContain(record.challenge_method);
	expect(r.stdout.join("\n")).toContain(record.verified_at);
	expect(subjects.isVerified(alice)).toBe(false);
});

it("reports that a subject was verified already and keeps the mail challenge record", () => {
	subjects.seedSubject(alice);
	subjects.markVerified(alice, { challenge_method: "click_through_link" }, CLI_NOW);
	const before = tableRows(db);
	const r = callCli(["subject", "verify", alice], { db });
	expect(r.code).toBe(0);
	expect(r.stdout.join("\n")).toContain("verified already");
	expect(r.stdout.join("\n")).toContain("click_through_link");
	expect(r.stdout.join("\n")).toContain(new Date(CLI_NOW).toISOString());
	expect(tableRows(db)).toEqual(before);
});

it("rejects a malformed verification address and does not seed from SUBJECT", () => {
	const r = callCli(["subject", "verify", "alice@@example.com"], { db });
	expect(r.code).toBe(1);
	expect(r.stderr).toEqual(["must be one plain email address"]);
	expect(subjects.getCurrentSubject()).toBeNull();
	const unseeded = callCli(["subject", "verify", alice], { db });
	expect(unseeded.code).toBe(1);
	expect(unseeded.stderr[0]).toContain("no subject is set");
	expect(subjects.getCurrentSubject()).toBeNull();
});

it("shows a manual verification through the admin API", async () => {
	const server = await buildTestServer({ subjectVerified: false });
	try {
		expect(callCli(["subject", "verify", server.subject], { db: server.db }).code).toBe(0);
		const res = await server.adminFetch("/admin/api/subject");
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ challenge_method: "x:manual_cli" });
	} finally {
		server.close();
	}
});

it("refuses to bootstrap a different subject without changing the database", () => {
	subjects.seedSubject(alice);
	const before = tableRows(db);
	const r = callCli(["admin", "bootstrap", "--subject", "bob@example.org"], { db });
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr[0]).toContain("this server's subject is alice@example.com");
	expect(tableRows(db)).toEqual(before);
});

it("rejects invalid bootstrap addresses before writing, even when a subject is already set", () => {
	subjects.seedSubject(alice);
	const before = tableRows(db);
	const r = callCli(["admin", "bootstrap", "--subject", "not-an-address"], { db });
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr).toEqual(["--subject: must be one plain email address"]);
	expect(tableRows(db)).toEqual(before);
});

it("normalizes the bootstrap address and reports it only when it is set", () => {
	const argv = ["admin", "bootstrap", "--subject", "Alice@Example.COM"];
	const first = callCli(argv, { db });
	expect(first.code).toBe(0);
	expect(first.stdout).toContain(`subject: ${alice}`);
	expect(subjects.currentSubject()).toBe(alice);
	expect(subjects.isVerified(alice)).toBe(false);

	const second = callCli(argv, { db });
	expect(second.stdout.some((line) => line.startsWith("subject:"))).toBe(false);
	expect(subjects.currentSubject()).toBe(alice);
});

it("does not create a database when bootstrap refuses its address", () => {
	const path = join(dir, "absent.db");
	const r = callCli(["admin", "bootstrap", "--subject=bad"], {
		config: loadConfig({ DB_PATH: path }),
	});
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr).toEqual(["--subject: must be one plain email address"]);
	expect(existsSync(path)).toBe(false);
});
