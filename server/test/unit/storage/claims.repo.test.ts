// Rules of the claim store that a change of address, deletion, the size cap and paged reading by
// date rest on.
import { describe, expect, it } from "vitest";
import type { Attestation, Claim } from "../../../src/domain/types.js";
import { ClaimsRepo, encodeCursor } from "../../../src/storage/claims.repo.js";
import { openDatabase } from "../../../src/storage/db.js";
import { emailAttestedEndorsement } from "../../fixtures/claims.js";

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

const derived: Attestation = {
	level: "derived",
	derived_by: "https://example.org",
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
		repo.insert(claim("c_endorsed", { attestation: emailAttestedEndorsement.attestation }));
		// Earlier writers could persist a derived claim. A subject change must skip that row.
		// The table refuses one now, so its rules are off for this write.
		const legacy = claim("c_derived", { attestation: derived });
		db.pragma("ignore_check_constraints = ON");
		try {
			db.prepare(
				"INSERT INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body) VALUES (?, ?, ?, ?, ?, ?, ?)",
			).run(
				legacy.claim_id,
				legacy.subject,
				legacy.type,
				legacy.visibility,
				legacy.created_at,
				legacy.updated_at,
				JSON.stringify(legacy),
			);
		} finally {
			db.pragma("ignore_check_constraints = OFF");
		}
		repo.insert(claim("c_other", { subject: "other@example.com" }));

		expect(repo.rewriteSelfAttestedSubject(OLD, NEW)).toBe(1);

		expect(repo.get("c_self")?.subject).toBe(NEW);
		expect(repo.get("c_endorsed")?.subject).toBe(OLD);
		expect(repo.get("c_derived")?.subject).toBe(OLD);
		expect(repo.get("c_other")?.subject).toBe("other@example.com");
		db.close();
	});

	it("counts every claim it moved and finds them under the new address", () => {
		const db = openDatabase(":memory:");
		const repo = new ClaimsRepo(db);
		repo.insert(claim("c_one"));
		repo.insert(claim("c_two"));

		expect(repo.rewriteSelfAttestedSubject(OLD, NEW)).toBe(2);
		// A second change of address selects by the stored subject, not by the claim text.
		expect(repo.rewriteSelfAttestedSubject(NEW, OLD)).toBe(2);
		db.close();
	});

	it("moves no claim when one of them cannot be written", () => {
		// WHY: claims split between two addresses match neither subject as a whole.
		const db = openDatabase(":memory:");
		const repo = new ClaimsRepo(db);
		repo.insert(claim("c_one"));
		repo.insert(claim("c_two"));
		db.exec(
			"CREATE TRIGGER refuse BEFORE INSERT ON claims WHEN NEW.claim_id = 'c_two' BEGIN SELECT RAISE(ABORT, 'invented failure'); END",
		);

		expect(() => repo.rewriteSelfAttestedSubject(OLD, NEW)).toThrow("invented failure");
		expect(repo.list().map((c) => c.subject)).toEqual([OLD, OLD]);
		db.close();
	});
});

describe("ClaimsRepo deletion", () => {
	it("deletes the named claim and no other", () => {
		const db = openDatabase(":memory:");
		const repo = new ClaimsRepo(db);
		for (const id of ["c_a", "c_b", "c_c"]) repo.insert(claim(id));

		expect(repo.delete("c_b")).toBe(true);

		expect(repo.list().map((c) => c.claim_id)).toEqual(["c_a", "c_c"]);
		db.close();
	});

	it("deletes no claim of a level when one of them cannot be deleted", () => {
		// WHY: a partly removed set of endorsements would still be served as current.
		const db = openDatabase(":memory:");
		const repo = new ClaimsRepo(db);
		repo.insert(claim("c_one", { attestation: emailAttestedEndorsement.attestation }));
		repo.insert(claim("c_two", { attestation: emailAttestedEndorsement.attestation }));
		db.exec(
			"CREATE TRIGGER refuse BEFORE DELETE ON claims WHEN OLD.claim_id = 'c_two' BEGIN SELECT RAISE(ABORT, 'invented failure'); END",
		);

		expect(() => repo.deleteByAttestationLevel("email_attested")).toThrow("invented failure");
		expect(repo.list()).toHaveLength(2);
		db.close();
	});
});

describe("ClaimsRepo.insert", () => {
	// The text is ASCII, so the length of the serialised claim is also its size in bytes.
	function claimOfSize(size: number): Claim {
		const empty = JSON.stringify(claim("c_big", { value: { name: "" } })).length;
		return claim("c_big", { value: { name: "x".repeat(size - empty) } });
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

describe("ClaimsRepo.list pages", () => {
	it("orders claims of the same instant by id, so that a cursor skips none", () => {
		// WHY: the cursor names the last claim of a page. With another order a later page would
		// leave claims out.
		const db = openDatabase(":memory:");
		const repo = new ClaimsRepo(db);
		repo.insert(claim("c_b"));
		repo.insert(claim("c_a"));

		const first = repo.list({ limit: 1 });
		const rest = repo.list({ cursor: encodeCursor(first[0]!) });

		expect([...first, ...rest].map((c) => c.claim_id)).toEqual(["c_a", "c_b"]);
		db.close();
	});

	it("refuses a limit of zero", () => {
		const db = openDatabase(":memory:");
		const repo = new ClaimsRepo(db);

		expect(() => repo.list({ limit: 0 })).toThrow(/positive whole number/);
		db.close();
	});
});
