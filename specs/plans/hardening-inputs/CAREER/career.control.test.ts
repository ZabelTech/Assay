// §5 - `cairn career export`. The document leaves the server for good, so every case is about what
// must not be in it, or about a reader who takes it for more than it is.
import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../../src/cli/index.js";
import { loadConfig } from "../../../src/config.js";
import type { Claim } from "../../../src/domain/types.js";
import { parseCareer } from "../../../src/domain/validators.js";
import {
	defaultClaims,
	emailAttestedEndorsement,
	identityClaim,
	permissionedEmploymentClaim,
} from "../../fixtures/claims.js";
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
afterEach(() => server.close());

function run(argv: string[], db: Database = server.db) {
	const result = { code: 0, stdout: [] as string[], stderr: [] as string[] };
	try {
		runCli(["career", "export", ...argv], {
			db,
			config: loadConfig({ SUBJECT: "alice@example.com" }),
			now: () => NOW,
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
const document = (result: { stdout: string[] }) => JSON.parse(String(result.stdout[0]));
const byId = (a: Claim, b: Claim) => a.claim_id.localeCompare(b.claim_id);
async function served(token?: string): Promise<Claim[]> {
	const res = await server.request({
		method: "tools/call",
		params: { name: "list_claims", arguments: { limit: 500 } },
		token,
	});
	return (res.body.result.claims as Claim[]).sort(byId);
}

describe("cairn career export", () => {
	it("writes one valid career object with the public claims only", async () => {
		// WHY: without a flag the file must be safe to publish. It may hold exactly what a stranger gets.
		const { code, stdout } = run([]);
		expect(code).toBe(0);
		expect(stdout).toHaveLength(1);
		const career = JSON.parse(String(stdout[0]));
		expect(Object.keys(career)).toEqual([
			"@context",
			"schema_version",
			"subject",
			"updated_at",
			"claims",
		]);
		expect(career["@context"]).toEqual(["https://schema.org", "https://cairn.dev/schemas/v0"]);
		expect(career.subject).toBe("alice@example.com");
		expect(parseCareer(career)).toEqual(career);
		const open = await served();
		expect(open.length).toBeGreaterThan(2);
		expect(career.claims.sort(byId)).toEqual(open);
	});

	it("adds permissioned claims on request, as a token holder reads them, and never more", async () => {
		// WHY: two answers to "what may a token holder see" would drift apart. A confidential claim is
		// not served over MCP, so neither the claim nor its wording may leave in this file.
		const { stdout, stderr } = run(["--level", "permissioned"]);
		const career = JSON.parse(String(stdout[0]));
		expect(career.claims.sort(byId)).toEqual(await served(server.issueToken().token));
		const ids = career.claims.map((c: Claim) => c.claim_id);
		expect(ids).toContain(permissionedEmploymentClaim.claim_id);
		expect(ids).toContain(emailAttestedEndorsement.claim_id);
		expect(stdout[0]).not.toMatch(/Quillmoor|Leads a larger project|"private"|"confidential"/);
		expect(stderr.join("\n")).toMatch(/cannot be revoked/);
	});

	it("says on stderr how much it left out, without naming it", () => {
		// WHY: an owner who takes this file for a backup would lose the hidden claims.
		const { stdout, stderr } = run([]);
		const exported = JSON.parse(String(stdout[0])).claims.length;
		expect(stderr.join("\n")).toContain(`${exported} of ${CLAIMS.length} claims written`);
		expect(stderr.join("\n")).not.toMatch(/clm_|Marker/);
	});

	it.each(["private", "confidential", "all", "Public", ""])("refuses the level %j", (level) => {
		const { code, stdout, stderr } = run([`--level=${level}`]);
		expect({ code, stdout }).toEqual({ code: 1, stdout: [] });
		expect(stderr.join("\n")).toMatch(/--level must be public or permissioned/);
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
			expect(run(["--level", level]).stdout[0]).not.toMatch(/Marker odd/);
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
		expect(stderr.join("\n")).toMatch(/not verified.*cairn subject verify/);
	});

	it("names the current address after a change, not the one in the settings", () => {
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
		const out: string[] = [];
		runCli(["claim", "export"], {
			db: server.db,
			config: loadConfig({ SUBJECT: "alice@example.com" }),
			io: {
				stdout: (l) => out.push(l),
				stderr: () => {},
				exit: () => {
					throw new Error("exit");
				},
			},
		});
		expect(
			JSON.parse(String(out[0]))
				.map((c: Claim) => c.claim_id)
				.sort(),
		).toEqual(CLAIMS.map((c) => c.claim_id).sort());
	});
});
