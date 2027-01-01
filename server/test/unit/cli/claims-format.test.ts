import { join } from "node:path";
import BetterSqlite, { type Database } from "better-sqlite3";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../../src/config.js";
import { ClaimsRepo } from "../../../src/storage/claims.repo.js";
import { openDatabase } from "../../../src/storage/db.js";
import { emailAttestedEndorsement } from "../../fixtures/claims.js";
import { CLI_NOW, callCli, cliFiles } from "../../helpers/cli.js";
import { tableRows } from "../../helpers/schema.js";

const { cleanup, dir, file } = cliFiles();
afterAll(cleanup);
const skill = { type: "skill", value: { name: "Go" }, visibility: "public" };
const wording = "Has set up a critical internal system from the ground up";
const narrative = {
	type: "narrative",
	value: { text: "Built the risk reporting platform for Globex from scratch" },
};
let db: Database;
let claims: ClaimsRepo;
beforeEach(() => {
	db = openDatabase(":memory:");
	claims = new ClaimsRepo(db);
});
afterEach(() => db.close());

function add(input: unknown) {
	const r = callCli(["claim", "add", file(input)], { db });
	expect(r.code).toBe(0);
	return r.stdout[0]!.replace("added ", "");
}

function exported() {
	const r = callCli(["claim", "export"], { db });
	expect(r.code).toBe(0);
	expect(r.stderr).toEqual([]);
	return JSON.parse(r.stdout.join("\n"));
}

function update(id: string, patch: unknown) {
	return callCli(["claim", "update", id, file(patch)], { db });
}

describe("claim JSON input", () => {
	it.each(["subject", "claim_id", "attestation"])("claim add refuses the %s field", (key) => {
		const before = tableRows(db);
		const r = callCli(["claim", "add", file({ ...skill, [key]: "unexpected" })], { db });
		expect(r.code).toBe(1);
		expect(r.stdout).toEqual([]);
		expect(r.stderr).toHaveLength(1);
		expect(r.stderr[0]).toContain(`unknown field ${key}`);
		expect(r.stderr[0]).toContain("cairn claim import");
		expect(tableRows(db)).toEqual(before);
	});

	it("claim update refuses a misspelt field even if the rest of the patch is valid", () => {
		const id = add(skill);
		const before = tableRows(db);
		const r = update(id, { visiblity: "private", evidence: [] });
		expect(r.code).toBe(1);
		expect(r.stdout).toEqual([]);
		expect(r.stderr[0]).toContain("unknown field visiblity");
		expect(tableRows(db)).toEqual(before);
	});

	it("refuses an empty patch or JSON that is not an object", () => {
		const id = add(skill);
		expect(update(id, {}).stderr).toEqual(["nothing to update"]);
		const path = file(null);
		const r = callCli(["claim", "update", id, path], { db });
		expect(r.code).toBe(1);
		expect(r.stderr[0]).toContain(path);
		expect(claims.get(id)?.visibility).toBe("public");
	});

	it("takes the write lock before reading the claim so another writer cannot change it in between", () => {
		const path = join(dir, "update.db");
		openDatabase(path).close();
		const statements: string[] = [];
		const traced = new BetterSqlite(path, { verbose: (sql) => statements.push(String(sql)) });
		try {
			const { claim_id: id } = new ClaimsRepo(traced).insert({
				claim_id: "clm_locked",
				subject: "alice@example.com",
				type: "skill",
				value: { name: "Go" },
				visibility: "public",
				attestation: { level: "self_attested" },
				created_at: "2026-01-01T00:00:00.000Z",
				updated_at: "2026-01-01T00:00:00.000Z",
			});
			statements.length = 0;
			const r = callCli(["claim", "update", id, file({ visibility: "private" })], { db: traced });
			expect(r.code).toBe(0);
			const begin = statements.findIndex((sql) => /^BEGIN IMMEDIATE$/i.test(sql));
			const read = statements.findIndex((sql) =>
				/SELECT body FROM claims WHERE claim_id/i.test(sql),
			);
			expect(begin).toBeGreaterThanOrEqual(0);
			expect(read).toBeGreaterThan(begin);
			expect(new ClaimsRepo(traced).get(id)).toMatchObject({
				visibility: "private",
				updated_at: new Date(CLI_NOW).toISOString(),
			});
		} finally {
			traced.close();
		}
	});

	it("prints the ClaimsRepo.update refusal for an endorsed value and leaves the stored claim as it was", () => {
		const claim = claims.insert(emailAttestedEndorsement);
		const { claim_id: id } = claim;
		const value = { ...claim.value, summary: "Rewritten by the subject." };
		let expected = "";
		try {
			claims.update(id, (existing) => ({ ...existing, value }));
		} catch (err) {
			expected = (err as Error).message;
		}
		expect(expected).not.toBe("");
		const r = update(id, { value });
		expect(r.code).toBe(1);
		expect(r.stdout).toEqual([]);
		expect(r.stderr).toEqual([expected]);
		expect(claims.get(id)).toEqual(claim);
	});

	it("changes an endorsement's visibility without rewriting its value", () => {
		const claim = claims.insert(emailAttestedEndorsement);
		expect(update(claim.claim_id, { visibility: "private" }).code).toBe(0);
		expect(claims.get(claim.claim_id)).toMatchObject({ visibility: "private", value: claim.value });
	});
});

describe("approved wording", () => {
	it("sets and removes a permissioned claim's wording", () => {
		const id = add({ ...narrative, visibility: "permissioned" });
		expect(update(id, { disclosure: wording }).code).toBe(0);
		expect(claims.get(id)?.disclosure).toBe(wording);
		expect(update(id, { disclosure: null }).code).toBe(0);
		expect(claims.get(id)).not.toHaveProperty("disclosure");
	});

	it("sets and removes an endorsement's wording while preserving its value and attestation", () => {
		const claim = claims.insert(emailAttestedEndorsement);
		const id = claim.claim_id;
		expect(update(id, { disclosure: "A former manager recommends the candidate" }).code).toBe(0);
		expect(claims.get(id)).toMatchObject({
			disclosure: "A former manager recommends the candidate",
			value: claim.value,
			attestation: claim.attestation,
		});
		expect(update(id, { disclosure: null }).code).toBe(0);
		expect(claims.get(id)).not.toHaveProperty("disclosure");
		expect(claims.get(id)).toMatchObject({ value: claim.value, attestation: claim.attestation });
	});

	it("refuses wording that repeats five consecutive words of a permissioned claim", () => {
		const id = add({ ...narrative, visibility: "permissioned" });
		const before = claims.get(id);
		const r = update(id, { disclosure: "Built the risk reporting platform as a contractor" });
		expect(r.code).toBe(1);
		expect(r.stderr[0]).toContain("repeats the confidential text");
		expect(claims.get(id)).toEqual(before);
	});

	it("refuses to remove wording from a confidential claim", () => {
		const id = add({ ...narrative, visibility: "confidential", disclosure: wording });
		const before = claims.get(id);
		const r = update(id, { disclosure: null });
		expect(r.code).toBe(1);
		expect(r.stderr[0]).toContain("disclosure");
		expect(claims.get(id)).toEqual(before);
	});
});

describe("claim export and import", () => {
	it("preserves all four visibilities, including the wording of the confidential claim", () => {
		add(skill);
		add({ ...skill, visibility: "permissioned" });
		add({ ...skill, visibility: "private" });
		add({ ...narrative, visibility: "confidential", disclosure: wording });
		const list = exported();
		expect(Array.isArray(list)).toBe(true);
		expect(list).toEqual(claims.list());
		const target = openDatabase(":memory:");
		try {
			const argv = ["claim", "import", file(list)];
			expect(callCli(argv, { db: target }).stdout).toEqual(["imported 4 claims"]);
			expect(new ClaimsRepo(target).list()).toEqual(list);
			expect(callCli(argv, { db: target }).code).toBe(0);
			expect(new ClaimsRepo(target).list()).toEqual(list);
		} finally {
			target.close();
		}
	});

	it("exports an empty profile as an empty list", () => {
		expect(exported()).toEqual([]);
	});

	it("refuses another subject's claims and rolls back the subject seed", () => {
		add(skill);
		const argv = ["claim", "import", file(exported())];
		const target = openDatabase(":memory:");
		try {
			const before = tableRows(target);
			const r = callCli(argv, { db: target, config: loadConfig({ SUBJECT: "bob@example.org" }) });
			expect(r.code).toBe(1);
			expect(r.stderr[0]).toMatch(
				/belongs to alice@example.com; this server's subject is bob@example.org/,
			);
			expect(tableRows(target)).toEqual(before);
		} finally {
			target.close();
		}
	});

	it("refuses a wrapper object and describes the expected JSON list", () => {
		const r = callCli(["claim", "import", file({ claims: [] })], { db });
		expect(r.code).toBe(1);
		expect(r.stderr[0]).toContain("reads the JSON list that claim export writes");
		expect(claims.list()).toEqual([]);
	});

	it.each([
		["invalid visibility", { visibility: "secret" }, /visibility/],
		[
			"a derived attestation",
			{
				attestation: {
					level: "derived",
					derived_by: "https://test.invalid",
					derived_at: new Date(CLI_NOW).toISOString(),
					method: "selection_only",
					derived_from: ["clm_a"],
				},
			},
			/derived claim is never stored/,
		],
	])("imports nothing when a later claim has %s", (_name, change, message) => {
		add(skill);
		const [good] = exported();
		const target = openDatabase(":memory:");
		try {
			const before = tableRows(target);
			const r = callCli(
				["claim", "import", file([good, { ...good, ...change, claim_id: "clm_bad" }])],
				{ db: target },
			);
			expect(r.code).toBe(1);
			expect(r.stderr[0]).toMatch(message);
			expect(tableRows(target)).toEqual(before);
		} finally {
			target.close();
		}
	});

	it("lists what the server holds beyond the backup file", () => {
		const kept = add(skill);
		const included = add({ ...skill, value: { name: "Rust" } });
		const incoming = file([claims.get(included)]);
		const r = callCli(["claim", "import", incoming], { db });
		expect(r.code).toBe(0);
		expect(r.stdout).toEqual([
			"imported 1 claims",
			`not in this file, still here: ${kept} (skill, public)`,
		]);
	});
});
