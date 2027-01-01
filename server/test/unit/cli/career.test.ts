import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../../src/config.js";
import type { Claim } from "../../../src/domain/types.js";
import { parseCareer } from "../../../src/domain/validators.js";
import {
	defaultClaims,
	emailAttestedEndorsement,
	identityClaim,
	permissionedEmploymentClaim,
} from "../../fixtures/claims.js";
import { callCli, cliFiles } from "../../helpers/cli.js";
import { removeTempDatabases, tableRows, tempDatabasePath } from "../../helpers/schema.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const NOW = Date.parse("2027-02-03T04:05:06.000Z");
const claim = (claim_id: string, visibility: string, text: string, more: object = {}): Claim =>
	({
		...identityClaim,
		claim_id,
		type: "narrative",
		value: { text },
		visibility,
		...more,
	}) as Claim;
const CLAIMS = [
	...defaultClaims,
	claim("clm_shutter", "private", "Marker Bristlelock"),
	claim("clm_wording", "permissioned", "Marker Thistlegate", {
		disclosure: "Made a slow process fast",
	}),
	claim("clm_secret", "confidential", "Marker Quillmoor", { disclosure: "Leads a larger project" }),
	claim("clm_custom", "public", "Marker custom", {
		type: "x:talks",
		value: { title: "Marker custom" },
	}),
];

let server: TestServer;
beforeEach(async () => {
	server = await buildTestServer({ claims: CLAIMS });
});
afterEach(() => {
	server.close();
	removeTempDatabases();
});

function run(argv: string[]) {
	return callCli(["career", "export", ...argv], { db: server.db, now: () => NOW });
}

const hidden =
	/clm_secret|clm_shutter|clm_compensation_001|Quillmoor|Bristlelock|Leads a larger project|"private"|"confidential"/;
function document({ code, stdout, stderr }: ReturnType<typeof run>) {
	expect(code).toBe(0);
	const json = stdout.join("\n");
	expect([json, ...stderr].join("\n")).not.toMatch(hidden);
	const parsed = JSON.parse(json);
	const validated = parseCareer(parsed);
	expect(validated).toEqual(parsed);
	return validated;
}

const byId = (a: Claim, b: Claim) => a.claim_id.localeCompare(b.claim_id);
async function served(token?: string): Promise<Claim[]> {
	const res = await server.request({
		method: "tools/call",
		params: { name: "list_claims", arguments: { limit: 500 } },
		token,
	});
	expect(res.status).toBe(200);
	return (res.body.result.claims as Claim[]).sort(byId);
}

describe("cairn career export", () => {
	it("writes one valid career object with the public claims only", async () => {
		// WHY: without a flag the file must be safe to publish. It may hold exactly what a stranger gets.
		const career = document(run([]));
		expect(Object.keys(career)).toEqual([
			"@context",
			"schema_version",
			"subject",
			"updated_at",
			"claims",
		]);
		expect(career["@context"]).toEqual(["https://schema.org", "https://cairn.dev/schemas/v0"]);
		expect(career.subject).toBe("alice@example.com");
		const open = await served();
		expect(open.length).toBeGreaterThan(2);
		expect(career.claims.sort(byId)).toEqual(open);
	});

	it("adds permissioned claims on request, as a token holder reads them, and never more", async () => {
		// WHY: two answers to "what may a token holder see" would drift apart. A confidential claim is
		// not served over MCP, so neither the claim nor its wording may leave in this file.
		const result = run(["--level", "permissioned"]);
		const career = document(result);
		expect(career.claims.sort(byId)).toEqual(await served(server.issueToken().token));
		const ids = career.claims.map((c: Claim) => c.claim_id);
		expect(ids).toContain(permissionedEmploymentClaim.claim_id);
		expect(ids).toContain(emailAttestedEndorsement.claim_id);
		expect(career.claims.find((c) => c.claim_id === "clm_wording")?.disclosure).toBe(
			"Made a slow process fast",
		);
		expect(result.stderr).toEqual([
			`${career.claims.length} of ${CLAIMS.length} claims written, level permissioned`,
			expect.stringMatching(/reader token.*does not expire.*cannot be revoked/),
		]);
	});

	it("says on stderr how much it left out, without naming it", () => {
		// WHY: an owner who takes this file for a backup would lose the hidden claims.
		const before = tableRows(server.db);
		const result = run(["--level", "public"]);
		const exported = document(result).claims.length;
		expect(result.stderr).toEqual([`${exported} of ${CLAIMS.length} claims written, level public`]);
		expect(tableRows(server.db)).toEqual(before);
	});

	it.each(["private", "confidential", "all", "Public", ""])("refuses the level %j", (level) => {
		const { code, stdout, stderr } = run([`--level=${level}`]);
		expect({ code, stdout }).toEqual({ code: 1, stdout: [] });
		expect(stderr).toEqual([expect.stringMatching(/--level must be public or permissioned/)]);
	});

	it("leaves out a claim whose stored level the code does not know", () => {
		// WHY: a level is an allow-list. A row written by hand or by a later version must not leak.
		server.db.pragma("ignore_check_constraints = ON");
		server.db
			.prepare(
				"INSERT INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body) VALUES (?, ?, 'narrative', 'Private', ?, ?, ?)",
			)
			.run(
				"clm_odd",
				"alice@example.com",
				"2026-01-01T00:00:00.000Z",
				"2026-01-01T00:00:00.000Z",
				JSON.stringify(claim("clm_odd", "Private", "Marker odd")),
			);
		server.db.pragma("ignore_check_constraints = OFF");
		for (const level of ["public", "permissioned"]) {
			const result = run(["--level", level]);
			expect(document(result).claims.map((c: Claim) => c.claim_id)).not.toContain("clm_odd");
			expect([...result.stdout, ...result.stderr].join("\n")).not.toMatch(/clm_odd|Marker odd/);
		}
	});

	it("dates the document by the newest claim in it, and an empty one by the clock", () => {
		// WHY: the date is public. The date of a hidden claim would tell a reader that something changed.
		server.claims.insert(
			claim("clm_new", "public", "New", { updated_at: "2026-08-01T10:00:00.000Z" }),
		);
		server.claims.insert(
			claim("clm_hidden", "private", "Hidden", { updated_at: "2026-12-01T10:00:00.000Z" }),
		);
		expect(document(run([])).updated_at).toBe("2026-08-01T10:00:00.000Z");
		server.db.exec("DELETE FROM claims");
		const empty = document(run([]));
		expect(empty).toMatchObject({ claims: [], updated_at: "2027-02-03T04:05:06.000Z" });
		expect(() => parseCareer(empty)).not.toThrow();
	});

	it("writes nothing for a subject that is not verified", () => {
		// WHY: §4.1 - verification comes before serving, over every way out.
		server.db.exec("UPDATE subjects SET verified = 0");
		const { code, stdout, stderr } = run([]);
		expect({ code, stdout }).toEqual({ code: 1, stdout: [] });
		expect(stderr).toEqual([expect.stringMatching(/not verified.*cairn subject verify/)]);

		server.db.exec("DELETE FROM current_subject");
		expect(run([])).toEqual({
			code: 1,
			stdout: [],
			stderr: [expect.stringMatching(/no subject.*cairn admin bootstrap.*cairn subject verify/)],
		});

		const path = tempDatabasePath();
		const missing = callCli(["career", "export"], { config: loadConfig({ DB_PATH: path }) });
		expect(missing).toEqual({
			code: 1,
			stdout: [],
			stderr: [expect.stringMatching(/no database/)],
		});
		expect(existsSync(path)).toBe(false);
	});

	it("uses the current address for the profile and its claims after a change", () => {
		// WHY: §6 - the subject of every claim equals the subject of the document.
		server.subjects.setCurrentSubject("new@example.com");
		server.subjects.markVerified("new@example.com", { challenge_method: "click_through_link" });
		server.claims.deleteByAttestationLevel("email_attested");
		server.claims.rewriteSelfAttestedSubject("alice@example.com", "new@example.com");
		const career = document(run([]));
		expect(career.subject).toBe("new@example.com");
		expect(new Set(career.claims.map((c: Claim) => c.subject))).toEqual(
			new Set(["new@example.com"]),
		);
	});

	it("leaves the list of claim export as it is", () => {
		// WHY: the list is the backup and holds every claim; the career object is not one.
		const { code, stdout } = callCli(["claim", "export"], { db: server.db });
		expect(code).toBe(0);
		expect(JSON.parse(stdout.join("\n")).sort(byId)).toEqual(server.claims.list().sort(byId));

		const files = cliFiles();
		try {
			const file = files.file(document(run([])));
			const before = tableRows(server.db);
			expect(callCli(["claim", "import", file], { db: server.db })).toEqual({
				code: 1,
				stdout: [],
				stderr: [expect.stringMatching(/claim import reads the JSON list/)],
			});
			expect(tableRows(server.db)).toEqual(before);
		} finally {
			files.cleanup();
		}
	});
});
