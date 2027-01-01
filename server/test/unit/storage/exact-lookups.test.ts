// A lookup by id, address or secret answers for the exact one and for no other. Each lookup gets
// neighbours that a loosened condition would reach: a key that sorts lower, one that sorts higher
// and one that differs only in case. Keys are fixed, so that the result never depends on chance.
import { createHash } from "node:crypto";
import type { Database as DB } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import { AdminAuditRepo } from "../../../src/storage/admin_audit.repo.js";
import { AdminTokensRepo } from "../../../src/storage/admin_tokens.repo.js";
import { AuditRepo } from "../../../src/storage/audit.repo.js";
import { ClaimsRepo, encodeCursor } from "../../../src/storage/claims.repo.js";
import { openDatabase } from "../../../src/storage/db.js";
import { IpGuardRepo } from "../../../src/storage/ip_guard.repo.js";
import { MatchesRepo } from "../../../src/storage/matches.repo.js";
import { SubjectRepo } from "../../../src/storage/subject.repo.js";
import { TokensRepo } from "../../../src/storage/tokens.repo.js";
import { emailAttestedEndorsement } from "../../fixtures/claims.js";
import { tableRows } from "../../helpers/schema.js";

const KEY = "key_m";
const OTHERS = ["KEY_M", "key_a", "key_z"];
const ROWS = [...OTHERS, KEY];
// Keys that no row has: a wildcard, one between the stored keys and one more spelling in case.
const ABSENT = ["%", "key_n", "Key_M"];

let db: DB;
beforeEach(() => {
	db = openDatabase(":memory:");
});
afterEach(() => {
	db.close();
});

const insert = (table: string, row: Record<string, unknown>) =>
	db
		.prepare(
			`INSERT INTO ${table} (${Object.keys(row).join()}) VALUES (${Object.keys(row)
				.map(() => "?")
				.join()})`,
		)
		.run(...Object.values(row));

// Every row of a table as it is now, by the value of one column.
const byKey = (table: string, column: string) =>
	Object.fromEntries(
		(tableRows(db)[table] as Record<string, unknown>[]).map((row) => [String(row[column]), row]),
	);

// Runs `change` and asserts that the rows of the other keys are as before.
function expectOthersUntouched(table: string, column: string, change: () => void): void {
	const before = byKey(table, column);
	change();
	const after = byKey(table, column);
	for (const other of OTHERS) expect(after[other], other).toEqual(before[other]);
}

const AT = "2030-01-01T00:00:00.000Z";

function claim(claim_id: string, fields: Partial<Claim> = {}): Claim {
	return {
		claim_id,
		subject: "alice@example.com",
		type: "skill",
		value: { name: "invented" },
		attestation: { level: "self_attested" },
		visibility: "public",
		created_at: AT,
		updated_at: AT,
		...fields,
	} as Claim;
}

describe("AdminAuditRepo.list by action", () => {
	it("lists the entries of that action alone", () => {
		const repo = new AdminAuditRepo(db);
		for (const action of ROWS) repo.record({ action, target: `of ${action}` });

		expect(repo.list({ action: KEY }).map((e) => e.target)).toEqual([`of ${KEY}`]);
		for (const absent of ABSENT) expect(repo.list({ action: absent }), absent).toEqual([]);
	});
});

describe("AuditRepo.list", () => {
	const entry = (request_id: string, token_id: string, tool: string) => ({
		request_id,
		token_id,
		tool,
		timestamp: AT,
		claim_ids_returned: [],
	});

	it("by token_id lists the requests of that token alone", () => {
		const repo = new AuditRepo(db);
		for (const key of ROWS) repo.record(entry(`req of ${key}`, key, "list_claims"));

		expect(repo.list({ token_id: KEY }).map((e) => e.request_id)).toEqual([`req of ${KEY}`]);
		for (const absent of ABSENT) expect(repo.list({ token_id: absent }), absent).toEqual([]);
	});

	it("by tool lists the requests of that tool alone", () => {
		const repo = new AuditRepo(db);
		for (const key of ROWS) repo.record(entry(`req of ${key}`, "tok_1", key));

		expect(repo.list({ tool: KEY }).map((e) => e.request_id)).toEqual([`req of ${KEY}`]);
		for (const absent of ABSENT) expect(repo.list({ tool: absent }), absent).toEqual([]);
	});
});

// A stored hash cannot be chosen, so the neighbours get the lowest and the highest possible one.
// They are revoked: an answer that came from one of them would not read "valid".
const HASHES = ["0".repeat(64), "f".repeat(64)];
const NEVER_ISSUED = ["%", "never-issued-token"];

describe("AdminTokensRepo.check by token_hash", () => {
	it("answers for the row of the issued token alone", () => {
		const repo = new AdminTokensRepo(db);
		for (const token_hash of HASHES) {
			insert("admin_tokens", { token_hash, created_at: AT, revoked: 1 });
		}
		const { token } = repo.issue();

		expect(repo.check(token)).toBe("valid");
		for (const guess of NEVER_ISSUED) expect(repo.check(guess), guess).toBe("invalid");
	});
});

describe("TokensRepo.check by token_hash", () => {
	it("answers for the row of the issued token alone", () => {
		const repo = new TokensRepo(db);
		for (const token_hash of HASHES) {
			insert("tokens", {
				token_id: `tok ${token_hash[0]}`,
				token_hash,
				expires_at: "2999-01-01T00:00:00.000Z",
				revoked: 1,
				created_at: AT,
			});
		}
		const { token, token_id } = repo.issue({ expires_at: "2999-01-01T00:00:00.000Z" });

		const status = repo.check(token);
		expect(status).toMatchObject({ kind: "valid", record: { token_id } });
		for (const guess of NEVER_ISSUED) expect(repo.check(guess), guess).toEqual({ kind: "invalid" });
	});
});

describe("TokensRepo.revoke by token_id", () => {
	it("ends that token alone", () => {
		const repo = new TokensRepo(db);
		for (const token_id of ROWS) {
			insert("tokens", {
				token_id,
				token_hash: createHash("sha256").update(token_id).digest("hex"),
				expires_at: "2999-01-01T00:00:00.000Z",
				created_at: AT,
			});
		}
		const before = tableRows(db);
		for (const absent of ABSENT) repo.revoke(absent);
		expect(tableRows(db)).toEqual(before);

		expectOthersUntouched("tokens", "token_id", () => repo.revoke(KEY));
		expect(byKey("tokens", "token_id")[KEY]).toMatchObject({ revoked: 1 });
	});
});

describe("ClaimsRepo by claim_id", () => {
	let repo: ClaimsRepo;
	beforeEach(() => {
		repo = new ClaimsRepo(db);
		for (const id of ROWS) repo.insert(claim(id));
	});

	it("get reads that claim alone", () => {
		expect(repo.get(KEY)?.claim_id).toBe(KEY);
		for (const absent of ABSENT) expect(repo.get(absent), absent).toBeUndefined();
	});

	it("delete removes that claim alone", () => {
		const before = tableRows(db);
		for (const absent of ABSENT) expect(repo.delete(absent), absent).toBe(false);
		expect(tableRows(db)).toEqual(before);

		expectOthersUntouched("claims", "claim_id", () => expect(repo.delete(KEY)).toBe(true));
		expect(repo.get(KEY)).toBeUndefined();
	});
});

describe("ClaimsRepo.rewriteSelfAttestedSubject", () => {
	it("by subject rewrites the claims of that address alone", () => {
		const repo = new ClaimsRepo(db);
		const email = (key: string) => `${key}@example.com`;
		for (const key of ROWS) repo.insert(claim(`clm of ${key}`, { subject: email(key) }));
		const before = tableRows(db);
		for (const absent of ABSENT) {
			expect(repo.rewriteSelfAttestedSubject(email(absent), "new@example.com"), absent).toBe(0);
		}
		expect(tableRows(db)).toEqual(before);

		expect(repo.rewriteSelfAttestedSubject(email(KEY), "new@example.com")).toBe(1);
		expect(repo.get(`clm of ${KEY}`)?.subject).toBe("new@example.com");
		for (const other of OTHERS) expect(repo.get(`clm of ${other}`)?.subject).toBe(email(other));
	});

	it("writes each claim back by its claim_id and to no other row", () => {
		const repo = new ClaimsRepo(db);
		for (const id of ROWS) {
			repo.insert(claim(id, { subject: id === KEY ? "old@example.com" : "bob@example.com" }));
		}

		expectOthersUntouched("claims", "claim_id", () => {
			repo.rewriteSelfAttestedSubject("old@example.com", "new@example.com");
		});
		expect(repo.get(KEY)?.subject).toBe("new@example.com");
	});
});

describe("ClaimsRepo.deleteByAttestationLevel", () => {
	it("removes each matching claim by its claim_id and no other row", () => {
		const repo = new ClaimsRepo(db);
		for (const id of OTHERS) repo.insert(claim(id));
		repo.insert(claim(KEY, { attestation: emailAttestedEndorsement.attestation }));

		expectOthersUntouched("claims", "claim_id", () => {
			expect(repo.deleteByAttestationLevel("email_attested")).toBe(1);
		});
		expect(repo.get(KEY)).toBeUndefined();
	});
});

describe("ClaimsRepo.list", () => {
	const ids = (claims: Claim[]) => claims.map((c) => c.claim_id);

	it("by type lists the claims of that type alone", () => {
		const repo = new ClaimsRepo(db);
		for (const key of ROWS) repo.insert(claim(`clm of ${key}`, { type: `x:${key}` }));

		expect(ids(repo.list({ type: `x:${KEY}` }))).toEqual([`clm of ${KEY}`]);
		for (const absent of ABSENT) expect(repo.list({ type: `x:${absent}` }), absent).toEqual([]);
	});

	it("after a cursor, by created_at, continues within that exact instant alone", () => {
		// The cursor comes from the reader, so its time may be anything.
		const repo = new ClaimsRepo(db);
		const at = (claim_id: string, created_at: string) => claim(claim_id, { created_at });
		const here = "2030-01-02T00:00:00.000Z";
		for (const c of [
			at("clm_z_earlier", "2030-01-01T00:00:00Z"),
			at("clm_a", here),
			at("clm_m", here),
			at("clm_z", here),
			at("clm_later", "2030-01-03T00:00:00Z"),
		]) {
			repo.insert(c);
		}
		// A stored timestamp from before validation can still differ in spelling.
		const legacy = at("clm_z_other_case", here.toLowerCase());
		insert("claims", {
			claim_id: legacy.claim_id,
			subject: legacy.subject,
			type: legacy.type,
			visibility: legacy.visibility,
			created_at: legacy.created_at,
			updated_at: legacy.updated_at,
			body: JSON.stringify(legacy),
		});
		const following = (created_at: string) =>
			ids(repo.list({ cursor: encodeCursor(at("clm_m", created_at)) }));

		expect(following(here)).toEqual(["clm_z", "clm_z_other_case", "clm_later"]);
		// Another spelling of the instant is not that instant: only the row spelled so is in it.
		expect(following(here.toLowerCase())).toEqual(["clm_z_other_case", "clm_later"]);
		// "_" sorts above every digit, so nothing of these days sorts after it.
		expect(following("2030-01-0_T00:00:00Z")).toEqual([]);
	});
});

const IP = "2001:db8::m";
const OTHER_IPS = ["2001:db8::M", "2001:db8::a", "2001:db8::z"];
const ABSENT_IPS = ["%", "2001:db8::n", "2001:DB8::m"];
const NOW = Date.parse(AT);
const limits = { matches_per_day: 2, questions_per_day: 2 };
const events = (ip: string, kind: string, count: number) => {
	for (let i = 0; i < count; i++) insert("ip_events", { ip, kind, at: NOW });
};

describe("IpGuardRepo by ip", () => {
	let repo: IpGuardRepo;
	beforeEach(() => {
		repo = new IpGuardRepo(db, limits);
	});
	const banAll = () => {
		for (const ip of [...OTHER_IPS, IP]) {
			repo.ban(ip, 1, `ban of ${ip}`, NOW);
			events(ip, "match", 1);
		}
	};

	it("activeBan reads the ban of that address alone", () => {
		banAll();

		expect(repo.activeBan(IP, NOW)?.reason).toBe(`ban of ${IP}`);
		for (const absent of ABSENT_IPS) expect(repo.activeBan(absent, NOW), absent).toBeUndefined();
	});

	it("unban lifts the ban of that address alone, and forgets no counted use", () => {
		banAll();
		const before = tableRows(db);
		for (const absent of ABSENT_IPS) expect(repo.unban(absent), absent).toBe(false);
		expect(tableRows(db)).toEqual(before);

		expect(repo.unban(IP)).toBe(true);
		const others = (before.ip_bans as { ip: string }[]).filter((row) => row.ip !== IP);
		expect(tableRows(db)).toEqual({ ...before, ip_bans: others });
	});

	it("take counts the uses of that address alone", () => {
		for (const ip of OTHER_IPS) events(ip, "match", limits.matches_per_day);
		events(IP, "match", limits.matches_per_day - 1);

		for (const absent of ABSENT_IPS) {
			expect(repo.take(absent, "match", NOW), absent).toBe(true);
		}
		expect(repo.take(IP, "match", NOW)).toBe(true);
		expect(repo.take(IP, "match", NOW)).toBe(false);
	});
});

describe("IpGuardRepo by kind", () => {
	it("take counts the uses of that kind alone", () => {
		const repo = new IpGuardRepo(db, limits);
		// "match" sorts below "question" and "violation" above it.
		for (const kind of ["match", "violation", "QUESTION"]) {
			events(IP, kind, limits.questions_per_day);
		}
		events(IP, "question", limits.questions_per_day - 1);

		expect(repo.take(IP, "question", NOW)).toBe(true);
		expect(repo.take(IP, "question", NOW)).toBe(false);
	});
});

const RESULT = {
	title: "Engineer",
	company: null,
	overall: 50,
	summary: "invented",
	categories: [],
	requirements: [],
};

describe("MatchesRepo by id", () => {
	let repo: MatchesRepo;
	const addMatches = (status: "running" | "done") => {
		for (const match_id of ROWS) {
			insert("matches", {
				match_id,
				created_at: AT,
				status,
				job_text: `job of ${match_id}`,
				result_json: status === "done" ? JSON.stringify(RESULT) : null,
				used_claims_json: status === "done" ? "[]" : null,
			});
			insert("match_sources", { match_id, public_id: match_id, kind: "text" });
		}
		repo = new MatchesRepo(db, {
			retentionDays: 90,
			maxDbBytes: 500 * 1024 ** 2,
			now: () => Date.parse(AT),
		});
	};

	it("getPublic by public_id reads that assessment alone", () => {
		addMatches("done");

		expect(repo.getPublic(KEY)?.job_text).toBe(`job of ${KEY}`);
		for (const absent of ABSENT) expect(repo.getPublic(absent), absent).toBeUndefined();
	});

	it("get by match_id reads that match alone", () => {
		addMatches("done");

		expect(repo.get(KEY)?.job_text).toBe(`job of ${KEY}`);
		for (const absent of ABSENT) expect(repo.get(absent), absent).toBeUndefined();
	});

	it.each([
		["finish", (id: string) => repo.finish(id, RESULT, []), { status: "done" }],
		["fail", (id: string) => repo.fail(id, "invented failure"), { status: "failed" }],
		[
			"addExchange",
			(id: string) => repo.addExchange(id, "question", "answer", []),
			{ messages_json: expect.stringContaining("question") },
		],
	])("%s by match_id changes that match alone", (_name, change, changed) => {
		addMatches("running");
		const before = tableRows(db);
		for (const absent of ABSENT) change(absent);
		expect(tableRows(db)).toEqual(before);

		expectOthersUntouched("matches", "match_id", () => change(KEY));
		expect(byKey("matches", "match_id")[KEY]).toMatchObject(changed);
	});
});

const EMAIL = "mid@example.com";
// They sort below and above EMAIL, and one differs from it only in case.
const OTHER_EMAILS = ["MID@example.com", "abc@example.com", "zed@example.com"];
const ABSENT_EMAILS = ["%", "nil@example.com", "Mid@example.com"];

const addChallenge = (challenge: string, email: string, code: string | null = null) =>
	insert("subject_challenges", {
		challenge,
		email,
		method: code === null ? "click_through_link" : "code_return",
		code,
		created_at: AT,
	});

describe("SubjectRepo.isVerified by email", () => {
	it("answers for that address alone", () => {
		const repo = new SubjectRepo(db);
		for (const email of OTHER_EMAILS) repo.markVerified(email, { challenge_method: "manual_cli" });
		repo.seedSubject(EMAIL);

		expect(repo.isVerified(EMAIL)).toBe(false);
		for (const absent of ABSENT_EMAILS) expect(repo.isVerified(absent), absent).toBe(false);
	});
});

describe("SubjectRepo.consumeChallenge", () => {
	// Asks with every absent key, which must use up nothing, and then with the right one.
	function expectOneConsumed(
		absent: Parameters<SubjectRepo["consumeChallenge"]>[0][],
		right: Parameters<SubjectRepo["consumeChallenge"]>[0],
		expected: { challenge: string; email: string },
	): void {
		const repo = new SubjectRepo(db);
		const before = byKey("subject_challenges", "challenge");
		for (const opts of absent) {
			expect(repo.consumeChallenge(opts), JSON.stringify(opts)).toBeUndefined();
		}
		expect(byKey("subject_challenges", "challenge")).toEqual(before);

		expect(repo.consumeChallenge(right)?.email).toBe(expected.email);
		expect(byKey("subject_challenges", "challenge")).toEqual({
			...before,
			[expected.challenge]: { ...(before[expected.challenge] as object), consumed: 1 },
		});
	}

	it("by challenge uses up that challenge alone", () => {
		for (const key of ROWS) addChallenge(key, `${key}@example.com`);

		expectOneConsumed(
			ABSENT.map((challenge) => ({ challenge })),
			{ challenge: KEY },
			{ challenge: KEY, email: `${KEY}@example.com` },
		);
	});

	// The newest challenge is taken first, so the neighbours are newer than the one asked for.
	it("by email uses up the challenge of that address alone", () => {
		addChallenge("asked", EMAIL, "CODE");
		for (const email of OTHER_EMAILS) addChallenge(`for ${email}`, email, "CODE");

		expectOneConsumed(
			ABSENT_EMAILS.map((email) => ({ email, code: "CODE" })),
			{ email: EMAIL, code: "CODE" },
			{ challenge: "asked", email: EMAIL },
		);
	});

	it("by code uses up the challenge of that code alone", () => {
		addChallenge("asked", EMAIL, KEY);
		for (const code of OTHERS) addChallenge(`with ${code}`, EMAIL, code);

		expectOneConsumed(
			ABSENT.map((code) => ({ email: EMAIL, code })),
			{ email: EMAIL, code: KEY },
			{ challenge: "asked", email: EMAIL },
		);
	});
});

describe("SubjectRepo endorsement challenges", () => {
	let repo: SubjectRepo;
	beforeEach(() => {
		repo = new SubjectRepo(db);
		for (const key of ROWS) {
			insert("endorsement_challenges", {
				challenge: key,
				solicitation_id: key,
				endorser_email: `${key}@example.org`,
				value_json: "{}",
				created_at: AT,
			});
		}
	});

	it("findEndorsementSolicitation by solicitation_id reads that solicitation alone", () => {
		expect(repo.findEndorsementSolicitation(KEY)?.endorser_email).toBe(`${KEY}@example.org`);
		for (const absent of ABSENT) {
			expect(repo.findEndorsementSolicitation(absent), absent).toBeUndefined();
		}
	});

	it("consumeEndorsementChallenge by challenge uses up that challenge alone", () => {
		const before = tableRows(db);
		for (const absent of ABSENT) {
			expect(repo.consumeEndorsementChallenge(absent), absent).toBeUndefined();
		}
		expect(tableRows(db)).toEqual(before);

		expectOthersUntouched("endorsement_challenges", "challenge", () => {
			expect(repo.consumeEndorsementChallenge(KEY)?.endorser_email).toBe(`${KEY}@example.org`);
		});
		expect(byKey("endorsement_challenges", "challenge")[KEY]).toMatchObject({ consumed: 1 });
	});
});
