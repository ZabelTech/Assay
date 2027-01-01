// Rules of the claim store that a change of address, the size cap and reading by date rest on.
import { describe, expect, it } from "vitest";
import type { Attestation, Claim } from "../../../src/domain/types.js";
import { ClaimsRepo } from "../../../src/storage/claims.repo.js";
import { openDatabase } from "../../../src/storage/db.js";

const OLD = "old@example.com";
const NEW = "new@example.com";

function claim(claim_id: string, over: Partial<Claim> = {}): Claim {
	return {
		claim_id,
		subject: OLD,
		type: "skill",
		value: { name: "invented" },
		attestation: { level: "self_attested" },
		visibility: "public",
		created_at: "2030-01-01T00:00:00.000Z",
		updated_at: "2030-01-01T00:00:00.000Z",
		...over,
	};
}

const endorsed: Attestation = {
	level: "email_attested",
	endorser_email_domain: "example.org",
	verification: {
		verification_id: "ver_invented",
		verified_at: "2030-01-01T00:00:00.000Z",
		verifier_url: "https://verifier.example.org",
		verifier_is_subject_host: true,
		challenge_method: "click_through_link",
		payload_hash: "invented",
	},
};

const derived: Attestation = {
	level: "derived",
	derived_by: "invented",
	derived_at: "2030-01-01T00:00:00.000Z",
	method: "invented",
	derived_from: ["c_self"],
};

describe("ClaimsRepo.rewriteSelfAttestedSubject", () => {
	it("moves the candidate's own claims of the old address and nothing else", () => {
		// WHY: an endorsement was given for the old address. Moving it would state that the
		// endorser vouched for an address they never saw.
		const db = openDatabase(":memory:");
		const repo = new ClaimsRepo(db);
		repo.insert(claim("c_self"));
		repo.insert(claim("c_endorsed", { attestation: endorsed }));
		repo.insert(claim("c_derived", { attestation: derived }));
		repo.insert(claim("c_other", { subject: "other@example.com" }));

		expect(repo.rewriteSelfAttestedSubject(OLD, NEW)).toBe(1);

		expect(repo.get("c_self")?.subject).toBe(NEW);
		expect(repo.get("c_endorsed")?.subject).toBe(OLD);
		expect(repo.get("c_derived")?.subject).toBe(OLD);
		expect(repo.get("c_other")?.subject).toBe("other@example.com");
		db.close();
	});
});

describe("ClaimsRepo.insert", () => {
	// The text is ASCII, so the length of the serialised claim is also its size in bytes.
	function claimOfSize(size: number): Claim {
		const empty = JSON.stringify(claim("c_big", { value: { text: "" } })).length;
		return claim("c_big", { value: { text: "x".repeat(size - empty) } });
	}

	it("stores a claim of exactly 64 KiB and refuses one byte more", () => {
		// WHY: the cap bounds what one claim can take of the database and of every answer.
		const db = openDatabase(":memory:");
		const repo = new ClaimsRepo(db);

		expect(() => repo.insert(claimOfSize(64 * 1024 + 1))).toThrow(/size limit/);
		expect(repo.get("c_big")).toBeUndefined();
		repo.insert(claimOfSize(64 * 1024));
		expect(JSON.stringify(repo.get("c_big"))).toHaveLength(64 * 1024);
		db.close();
	});
});

describe("ClaimsRepo.list since", () => {
	it("includes a claim updated exactly at that time and leaves out older ones", () => {
		// WHY: a reader asks again from the last time it saw. A change at that instant must not
		// get lost.
		const db = openDatabase(":memory:");
		const repo = new ClaimsRepo(db);
		repo.insert(claim("c_older", { updated_at: "2030-01-01T23:59:59.999Z" }));
		repo.insert(claim("c_at", { updated_at: "2030-01-02T00:00:00.000Z" }));

		const ids = repo.list({ since: "2030-01-02T00:00:00.000Z" }).map((c) => c.claim_id);

		expect(ids).toEqual(["c_at"]);
		db.close();
	});
});
