import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { STEPS, migrate } from "../../../src/storage/migrations/index.js";
import { schemaOf } from "../../helpers/schema.js";

it("keeps the schema and order of the released migration steps", () => {
	const db = new Database(":memory:");
	try {
		migrate(db, STEPS, () => {});
		const layout = [...schemaOf(db)].sort(([left], [right]) => (left < right ? -1 : 1));
		// A schema change is a new migration step. Only a new step may change these values.
		expect(createHash("sha256").update(JSON.stringify(layout)).digest("hex")).toBe(
			"dc59f9337a619990b603b6b02f3d2827fa70a09e6a899bc64267aa8d6b38bf25",
		);
		expect(STEPS.map((step) => step.name)).toEqual([
			"baseline",
			"query-indexes",
			"admin-reader-token-cap",
			"admin-claims-table-rules",
			"admin-subject-bootstrap-label",
			"admin-endorsement-completed-at",
			"match-ip-events-kind-at",
			"match-failed-runs-keep-nothing",
			"match-no-stored-file",
			"match-used-claims",
		]);
	} finally {
		db.close();
	}
});
