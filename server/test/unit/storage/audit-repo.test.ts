// The audit log is bounded in both directions: the number of rows and the length of a row. Callers
// decide how often and for how many claims a row is written, and the volume has a fixed size.
import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditRepo } from "../../../src/storage/audit.repo.js";
import { openDatabase } from "../../../src/storage/db.js";

let db: Database;
beforeEach(() => {
	db = openDatabase(":memory:");
});
afterEach(() => {
	db.close();
});

const entry = (request_id: string) => ({
	request_id,
	token_id: "tok_invented",
	timestamp: "2026-01-01T00:00:00.000Z",
	tool: "query_career",
	claim_ids_returned: [] as string[],
});
const ids = (count: number) => Array.from({ length: count }, (_, i) => `clm_${i + 1}`);

describe("AuditRepo.record", () => {
	it("keeps the newest rows only and says how many it removed", () => {
		// WHY: the newest reads are the ones the candidate asks about.
		const repo = new AuditRepo(db, 5);
		const removed: number[] = [];
		for (let i = 1; i <= 10; i++) removed.push(repo.record(entry(`r${i}`)));

		expect(repo.list().map((e) => e.request_id)).toEqual(["r6", "r7", "r8", "r9", "r10"]);
		expect(removed).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
	});

	it("keeps the first 50 ids of each list and the number of the others", () => {
		// WHY: one call can return and consult every claim there is. The count tells the candidate
		// that the list is not complete.
		const repo = new AuditRepo(db);
		repo.record({
			...entry("r1"),
			claim_ids_returned: ids(50),
			claim_ids_consulted: ids(500),
		});
		repo.record({
			...entry("r2"),
			claim_ids_returned: ids(51),
			claim_ids_consulted: ids(51),
		});

		const [full, oneMore] = repo.list();
		expect(full?.claim_ids_returned).toEqual(ids(50));
		expect(full?.claim_ids_consulted).toEqual([...ids(50), "+450 more"]);
		expect(oneMore?.claim_ids_returned).toEqual([...ids(50), "+1 more"]);
		expect(oneMore?.claim_ids_consulted).toEqual([...ids(50), "+1 more"]);
	});
});
