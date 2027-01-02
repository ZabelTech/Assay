// One table over every way a claim can be written.
//
// WHY: a rule that only some callers check is not a rule. The claim rules live in parseClaim, and
// ClaimsRepo.insert runs parseClaim, so no entry can store what the validator refuses. This file walks
// the entries: the repository itself, the admin API, the CLI, the endorsement completion and the
// change-email cascade. A new way to write a claim needs a row here.
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/index.js";
import { loadConfig } from "../../src/config.js";
import type { Claim } from "../../src/domain/types.js";
import { parseClaim } from "../../src/domain/validators.js";
import { emailAttestedEndorsement } from "../fixtures/claims.js";
import { confirmLastLink } from "../helpers/confirm.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";

const JSON_HEADERS = { "content-type": "application/json" };
const SECRET = "Built the risk reporting platform for Globex from scratch";
// The disclosure rule counts five words in a row. The first wording shares exactly five with SECRET
// ("built the risk reporting platform"), the second only four, so a rule of six or of four words fails a row.
const FIVE_SHARED = "Built the risk reporting platform as a contractor";
const FOUR_SHARED = "Built the risk reporting tools for a client";
const REPEATS_SECRET = "a disclosure that repeats five words of the confidential text";
// The recruiter page shows the wording of a permissioned claim in the same way, so the same rule holds.
const REPEATS_PERMISSIONED = "a disclosure that repeats five words of a permissioned claim";
const HASH = `sha256:${"0".repeat(64)}`;
const AT = "2026-01-01T00:00:00Z";
// 22,000 characters of three bytes each: 66,000 bytes, so over the cap of 65,536 bytes, but far under
// 65,536 UTF-16 units. A cap that counts characters lets it through. Small enough for a request body limit.
const BIG = "\u20ac".repeat(22_000);

// What a candidate supplies. Each entry adds the fields it owns.
const good = { type: "narrative", value: { text: SECRET }, visibility: "public" };

// Inputs the validator must refuse on create.
const badOnCreate: Record<string, Record<string, unknown>> = {
	"a visibility outside the four levels": { ...good, visibility: "Private" },
	"a disclosure that is not text": { ...good, disclosure: 123 },
	"confidential without a disclosure": { ...good, visibility: "confidential" },
	[REPEATS_SECRET]: {
		...good,
		visibility: "confidential",
		disclosure: FIVE_SHARED,
	},
	[REPEATS_PERMISSIONED]: {
		...good,
		visibility: "permissioned",
		disclosure: FIVE_SHARED,
	},
	"an unknown type without the x: prefix": { ...good, type: "job" },
	"a type that is a property name of Object": { ...good, type: "constructor" },
	"an endorsement the candidate wrote alone": {
		...good,
		type: "endorsement",
		value: { endorser_name: "Bob", summary: "great engineer" },
	},
	"a value that does not fit its type": {
		...good,
		type: "employment",
		value: { employer: "Acme", title: "Engineer", started_at: "2020-01", status: "current" },
	},
	"a publication url that is not http or https": {
		...good,
		type: "publication",
		value: { title: "Paper", url: "javascript:alert(1)" },
	},
	"more than 65,536 bytes": { ...good, value: { text: BIG } },
	// SQLite reads at most 1000 levels, and the rules of the table read the body with it.
	"a value nested more than 1000 levels deep": {
		...good,
		value: { text: SECRET, deep: JSON.parse("[".repeat(1000) + "]".repeat(1000)) },
	},
};

// Inputs that need the evidence field, which only the CLI and the repository accept.
const badEvidence: Record<string, Record<string, unknown>> = {
	"url evidence that is not http or https": {
		...good,
		evidence: [{ type: "url", url: "javascript:alert(1)" }],
	},
	"a document_url that is not http or https": {
		...good,
		evidence: [
			{
				type: "document",
				document_url: "javascript:alert(1)",
				content_hash: HASH,
				media_type: "application/pdf",
				uploaded_at: AT,
			},
		],
	},
	"an image_url that is not http or https": {
		...good,
		evidence: [
			{
				type: "image",
				image_url: "file:///example.png",
				content_hash: HASH,
				media_type: "image/png",
				uploaded_at: AT,
			},
		],
	},
	"a screenshot image_url that is not http or https": {
		...good,
		evidence: [
			{
				type: "screenshot",
				image_url: "javascript:alert(1)",
				content_hash: HASH,
				media_type: "image/png",
				uploaded_at: AT,
			},
		],
	},
	"raw coordinates in an image capture": {
		...good,
		evidence: [
			{
				type: "image",
				image_url: "https://example.com/a.png",
				content_hash: HASH,
				media_type: "image/png",
				uploaded_at: AT,
				capture: { location_present: true, gps: { lat: 52.5, lon: 13.4 } },
			},
		],
	},
};

const derived = {
	level: "derived",
	derived_by: "https://test.invalid",
	derived_at: AT,
	method: "selection_only",
	derived_from: ["clm_x"],
};

// Changes the validator must refuse on an existing public narrative claim.
const badOnUpdate: Record<string, Record<string, unknown>> = {
	"a visibility outside the four levels": { visibility: "Private" },
	"a disclosure that is not text": { disclosure: 123 },
	"confidential without a disclosure": { visibility: "confidential" },
	[REPEATS_SECRET]: {
		visibility: "confidential",
		disclosure: FIVE_SHARED,
	},
	[REPEATS_PERMISSIONED]: {
		visibility: "permissioned",
		disclosure: FIVE_SHARED,
	},
	"a value that does not fit its type": { value: { scope: "no text" } },
	"more than 65,536 bytes": { value: { text: BIG } },
};

function full(input: Record<string, unknown>, claim_id = "clm_row"): Claim {
	return {
		claim_id,
		subject: "alice@example.com",
		attestation: { level: "self_attested" },
		created_at: AT,
		updated_at: AT,
		...input,
	} as unknown as Claim;
}

const invalid = (claim: Claim): string | undefined => {
	try {
		parseClaim(claim);
		return undefined;
	} catch (err) {
		return `${claim.claim_id}: ${(err as Error).message.replace(/\s+/g, " ").slice(0, 120)}`;
	}
};

describe("every way to write a claim", () => {
	let s: TestServer;
	const dir = mkdtempSync(join(tmpdir(), "assay-write-paths-"));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));
	const file = (content: unknown): string => {
		const path = join(dir, `${Math.random()}.json`);
		writeFileSync(path, JSON.stringify(content));
		return path;
	};
	const cli = (...argv: string[]): string[] => {
		const out: string[] = [];
		runCli(argv, {
			db: s.db,
			config: loadConfig({ SUBJECT: s.subject, DB_PATH: ":memory:", OPERATOR_URL: s.operatorUrl }),
			io: {
				stdout: (l) => out.push(l),
				stderr: (l) => out.push(l),
				exit: () => {
					throw new Error(out.join("\n"));
				},
			},
		});
		return out;
	};
	const post = (path: string, body: unknown, method = "POST") =>
		s.adminFetch(path, { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
	// 400 with the symbol, never 500. Returns the message, for the rows that check what it names.
	const refused = async (res: Response): Promise<string> => {
		const body = (await res.json().catch(() => ({}))) as {
			error?: { message?: string; data?: { symbol?: string } };
		};
		expect({ status: res.status, symbol: body.error?.data?.symbol }).toEqual({
			status: 400,
			symbol: "malformed_input",
		});
		return body.error?.message ?? "";
	};

	beforeEach(async () => {
		s = await buildTestServer({ subjectVerified: true });
	});
	afterEach(() => {
		// The invariant behind every row: whatever was tried, nothing invalid is stored.
		expect(s.claims.list().map(invalid).filter(Boolean)).toEqual([]);
		s.close();
	});

	describe("ClaimsRepo.insert", () => {
		const rows = {
			...badOnCreate,
			...badEvidence,
			"a derived claim (spec 7.3: never stored)": { ...good, attestation: derived },
		};
		for (const [name, input] of Object.entries(rows)) {
			it(`refuses ${name}`, () => {
				// The typed error, not just any error: handlers turn this symbol into 400, anything else into 500.
				expect(() => s.claims.insert(full(input))).toThrow(
					expect.objectContaining({ symbol: "malformed_input" }),
				);
				expect(s.claims.list()).toEqual([]);
			});
		}

		it("names the unknown type, also for property names of Object", () => {
			for (const type of ["job", "constructor", "toString", "__proto__"]) {
				expect(() => s.claims.insert(full({ ...good, type })), type).toThrow(/unknown claim type/);
			}
		});

		it("says which claim and which field broke which rule", () => {
			// The CLI prints this text, and the check before an upgrade reads it to find the claim to repair.
			expect(() => s.claims.insert(full({ ...good, visibility: "Private" }))).toThrow(
				/clm_row.*visibility/s,
			);
			expect(() => s.claims.insert(full(badOnCreate[REPEATS_SECRET]!))).toThrow(
				/clm_row.*disclosure.*repeats the confidential text/s,
			);
			expect(() =>
				s.claims.insert(full({ ...good, subject: "invalid", visibility: "Private" }, "clm_row\n1")),
			).toThrow(/^claim clm_row 1: subject: must be an email address; visibility: [^\r\n]+$/);
			expect(() => s.claims.insert(null as unknown as Claim)).toThrow(
				/^claim \(no claim_id\): claim: [^\r\n]+$/,
			);
		});

		it("stores a disclosure that shares only four words in a row with the confidential text", () => {
			// Guards the number: a stricter rule would refuse wordings the candidate may use.
			s.claims.insert(full({ ...good, visibility: "confidential", disclosure: FOUR_SHARED }));
			expect(s.claims.get("clm_row")?.disclosure).toBe(FOUR_SHARED);
		});

		it("stores a permissioned claim with a wording and without one", () => {
			// WHY: the wording is a choice at this level. A rule that demanded one would refuse every
			// endorsement at its completion and most stored claims at their next change.
			s.claims.insert(full({ ...good, visibility: "permissioned" }));
			expect(s.claims.get("clm_row")).not.toHaveProperty("disclosure");
			s.claims.insert(full({ ...good, visibility: "permissioned", disclosure: FOUR_SHARED }));
			expect(s.claims.get("clm_row")?.disclosure).toBe(FOUR_SHARED);
		});

		it("stores a valid claim with its times in UTC", () => {
			const inserted = s.claims.insert(
				full({
					...good,
					created_at: "2026-05-08T01:00:00-01:00",
					updated_at: "2026-05-10T01:00:00+02:00",
				}),
			);
			expect(inserted).toEqual(s.claims.get("clm_row"));
			expect(inserted).toMatchObject({
				created_at: "2026-05-08T02:00:00.000Z",
				updated_at: "2026-05-09T23:00:00.000Z",
			});
		});
	});

	describe("POST /admin/api/claims", () => {
		for (const [name, input] of Object.entries(badOnCreate)) {
			it(`answers 400 for ${name}`, async () => {
				await refused(await post("/admin/api/claims", input));
				expect(s.claims.list()).toEqual([]);
			});
		}
	});

	describe("POST /admin/api/claims: fields the route does not take", () => {
		// The route sets claim_id, subject and attestation itself and stores no evidence. A caller who
		// sends one of them must hear that it was not stored.
		for (const field of ["evidence", "claim_id", "subject", "attestation", "created_at"]) {
			it(`answers 400 for ${field} in the body instead of dropping it`, async () => {
				const message = await refused(
					await post("/admin/api/claims", { ...good, [field]: field === "evidence" ? [] : "x" }),
				);
				expect(message).toContain(field);
				expect(s.claims.list()).toEqual([]);
			});
		}
	});

	describe("PUT /admin/api/claims/:id", () => {
		for (const field of ["evidence", "type", "subject", "attestation"]) {
			it(`answers 400 for ${field} in the body instead of dropping it`, async () => {
				s.claims.insert(full(good));
				const before = s.claims.get("clm_row");
				const message = await refused(
					await post(
						"/admin/api/claims/clm_row",
						{ visibility: "private", [field]: field === "evidence" ? [] : "x" },
						"PUT",
					),
				);
				expect(message).toContain(field);
				expect(s.claims.get("clm_row")).toEqual(before);
			});
		}

		it("removes the disclosure when the body sets it to null", async () => {
			s.claims.insert(
				full({ ...good, visibility: "confidential", disclosure: "Reporting work for a bank" }),
			);
			const res = await post(
				"/admin/api/claims/clm_row",
				{ visibility: "private", disclosure: null },
				"PUT",
			);
			expect(res.status).toBe(200);
			expect(s.claims.get("clm_row")).not.toHaveProperty("disclosure");
		});

		it("gives a stored endorsement a wording, removes it again and leaves the endorser's text alone", async () => {
			// WHY: an endorsement is stored permissioned without a wording. Its value is fixed, its wording is not.
			const permissioned = { ...emailAttestedEndorsement, visibility: "permissioned" as const };
			s.claims.insert(permissioned);
			const path = `/admin/api/claims/${permissioned.claim_id}`;
			expect(
				(await post(path, { disclosure: "A former manager recommends the candidate" }, "PUT"))
					.status,
			).toBe(200);
			expect(s.claims.get(permissioned.claim_id)).toMatchObject({
				value: permissioned.value,
				attestation: { level: "email_attested" },
				disclosure: "A former manager recommends the candidate",
			});
			expect((await post(path, { disclosure: null }, "PUT")).status).toBe(200);
			expect(s.claims.get(permissioned.claim_id)).not.toHaveProperty("disclosure");
		});

		it("answers 400 when the disclosure of a confidential claim is removed", async () => {
			s.claims.insert(
				full({ ...good, visibility: "confidential", disclosure: "Reporting work for a bank" }),
			);
			const before = s.claims.get("clm_row");
			await refused(await post("/admin/api/claims/clm_row", { disclosure: null }, "PUT"));
			expect(s.claims.get("clm_row")).toEqual(before);
		});

		for (const [name, patch] of Object.entries(badOnUpdate)) {
			it(`answers 400 for ${name}`, async () => {
				s.claims.insert(full(good));
				const before = s.claims.get("clm_row");
				await refused(await post("/admin/api/claims/clm_row", patch, "PUT"));
				expect(s.claims.get("clm_row")).toEqual(before);
			});
		}
	});

	describe("cairn claim add, update and import", () => {
		const createRows = {
			...badOnCreate,
			...badEvidence,
			"a derived attestation in the file": { ...good, attestation: derived },
		};
		for (const [name, input] of Object.entries(createRows)) {
			it(`add fails for ${name}`, () => {
				expect(() => cli("claim", "add", file(input))).toThrow();
				expect(s.claims.list()).toEqual([]);
			});
			it(`import fails for ${name} and writes nothing`, () => {
				expect(() => cli("claim", "import", file([full(good, "clm_ok"), full(input)]))).toThrow();
				expect(s.claims.list()).toEqual([]);
			});
		}
		const updateRows = {
			...badOnUpdate,
			"url evidence that is not http or https": {
				evidence: badEvidence["url evidence that is not http or https"]!.evidence,
			},
		};
		for (const [name, patch] of Object.entries(updateRows)) {
			it(`update fails for ${name}`, () => {
				s.claims.insert(full(good));
				const before = s.claims.get("clm_row");
				expect(() => cli("claim", "update", "clm_row", file(patch))).toThrow();
				expect(s.claims.get("clm_row")).toEqual(before);
			});
		}
	});

	it("import refuses another value under the id of a stored endorsement, and takes the same one again", () => {
		// WHY: the endorser attested the stored text. An edited export must not put other words under that name.
		s.claims.insert(emailAttestedEndorsement);
		const before = s.claims.get(emailAttestedEndorsement.claim_id);
		cli("claim", "import", file([emailAttestedEndorsement]));
		const edited = {
			...emailAttestedEndorsement,
			value: { ...emailAttestedEndorsement.value, summary: "The best engineer I ever managed." },
		};
		expect(() => cli("claim", "import", file([full(good, "clm_ok"), edited]))).toThrow();
		expect(s.claims.list()).toEqual([before]);
	});

	describe("endorsement completion", () => {
		it("stores an endorsement that passes the validator", async () => {
			const res = await post("/admin/api/endorsement/solicit", {
				endorser_email: "bob@acme.example",
				endorser_name: "Bob",
				value: { endorser_name: "Bob", summary: "great engineer" },
			});
			expect(res.status).toBe(202);
			expect((await confirmLastLink(s)).status).toBe(200);
			expect(s.claims.list({ type: "endorsement" })).toHaveLength(1);
		});

		for (const [name, value] of Object.entries({
			"does not fit the endorsement type": { summary: "great engineer" },
			"is larger than a claim may be": { endorser_name: "Bob", summary: BIG },
		})) {
			it(`stores nothing when the solicited value ${name}`, async () => {
				// The route refuses such a value before it mails a link, so the request is stored directly.
				// It stays pending: its link was not used for anything.
				const { challenge, solicitation_id } = s.subjects.createEndorsementChallenge({
					endorser_email: "bob@acme.example",
					value,
				});
				const res = await s.rawFetch("/verify/endorsement", {
					method: "POST",
					body: new URLSearchParams({ challenge }),
				});
				expect(res.status).toBe(400);
				expect(s.claims.list({ type: "endorsement" })).toEqual([]);
				expect(s.subjects.findEndorsementSolicitation(solicitation_id)?.state).toBe("pending");
			});
		}
	});

	describe("change of the subject address", () => {
		it("rewrites the claims of the candidate", async () => {
			s.claims.insert(full(good));
			await post("/admin/api/subject/change-email", { new_email: "alice@new.example" });
			expect((await confirmLastLink(s)).status).toBe(200);
			expect(s.claims.get("clm_row")?.subject).toBe("alice@new.example");
		});

		it("answers 400 for a new address that is no address and leaves the claims as they were", async () => {
			// No claim can carry such a subject, so the route refuses it before a link is mailed.
			s.claims.insert(full(good));
			await refused(await post("/admin/api/subject/change-email", { new_email: "not an address" }));
			expect(s.outbox()).toEqual([]);
			expect(s.claims.get("clm_row")?.subject).toBe("alice@example.com");
		});
	});

	it("has one SQL statement that writes the claims table", () => {
		// A second statement would be a way around the validator. The pattern finds INSERT INTO, INSERT OR
		// REPLACE INTO, REPLACE INTO, UPDATE and UPDATE OR ..., with or without quotes around the name.
		// SQL keywords are upper case in this repository; a statement in lower case is not found.
		const src = resolve(dirname(fileURLToPath(import.meta.url)), "../../src");
		const walk = (d: string): string[] =>
			readdirSync(d).flatMap((n) =>
				statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)],
			);
		const hits = walk(src).flatMap((f) =>
			(
				readFileSync(f, "utf8").match(/\b(?:INTO|UPDATE(?:\s+OR\s+[A-Z]+)?)\s+"?claims\b/g) ?? []
			).map(() => f.slice(src.length + 1)),
		);
		expect(hits).toEqual(["storage/claims.repo.ts"]);
	});
});
