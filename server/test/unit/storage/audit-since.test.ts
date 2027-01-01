// The candidate reads both audit logs from a point in time. An entry of exactly that time belongs
// to the answer, or whoever reads on from the last entry seen can miss one of the same instant.
// The logs are read in the order they were written, and a filter by tool leaves the others out.
import { describe, expect, it } from "vitest";
import { AdminAuditRepo } from "../../../src/storage/admin_audit.repo.js";
import { AuditRepo } from "../../../src/storage/audit.repo.js";
import { openDatabase } from "../../../src/storage/db.js";

describe("AuditRepo.list since", () => {
	it("includes the entry of exactly that time and leaves out older ones", () => {
		const db = openDatabase(":memory:");
		const repo = new AuditRepo(db);
		const entry = { token_id: null, tool: "list_claims", claim_ids_returned: [] };
		repo.record({ ...entry, request_id: "req_older", timestamp: "2030-01-01T23:59:59.999Z" });
		repo.record({ ...entry, request_id: "req_at", timestamp: "2030-01-02T00:00:00.000Z" });

		const ids = repo.list({ since: "2030-01-02T00:00:00.000Z" }).map((e) => e.request_id);

		expect(ids).toEqual(["req_at"]);
		db.close();
	});
});

describe("AdminAuditRepo.list since", () => {
	it("includes the entry of exactly that time and leaves out older ones", () => {
		const db = openDatabase(":memory:");
		const repo = new AdminAuditRepo(db);
		// The repository stamps the time itself, so the test asks with the stamp it reads back.
		repo.record({ action: "token.issue" });
		const at = repo.list()[0]!.timestamp;
		const later = new Date(Date.parse(at) + 1).toISOString();

		expect(repo.list({ since: at }).map((e) => e.action)).toEqual(["token.issue"]);
		expect(repo.list({ since: later })).toEqual([]);
		db.close();
	});
});

describe("reading the audit logs", () => {
	it("filters by tool and keeps the order of writing", () => {
		const db = openDatabase(":memory:");
		const repo = new AuditRepo(db);
		const entry = {
			token_id: null,
			timestamp: "2030-01-01T00:00:00.000Z",
			claim_ids_returned: [],
		};
		repo.record({ ...entry, request_id: "req_c", tool: "list_claims" });
		repo.record({ ...entry, request_id: "req_b", tool: "get_claim" });
		repo.record({ ...entry, request_id: "req_a", tool: "list_claims" });

		expect(repo.list().map((e) => e.request_id)).toEqual(["req_c", "req_b", "req_a"]);
		expect(repo.list({ tool: "list_claims" }).map((e) => e.request_id)).toEqual(["req_c", "req_a"]);
		db.close();
	});

	it("lists admin actions in the order they happened", () => {
		const db = openDatabase(":memory:");
		const repo = new AdminAuditRepo(db);
		repo.record({ action: "token.issue" });
		repo.record({ action: "token.revoke" });

		expect(repo.list().map((e) => e.action)).toEqual(["token.issue", "token.revoke"]);
		db.close();
	});
});
