// The upgrade step that adds the time of completion to the requests for endorsements. The time
// decides when the row, which names a person, is deleted.
import { expect, it } from "vitest";
import { applyThrough, databaseBefore } from "../../helpers/schema.js";

const STEP = "admin-endorsement-completed-at";

it("adds an empty column and keeps every stored request as it was", () => {
	const db = databaseBefore(STEP);
	const insert = db.prepare(
		`INSERT INTO endorsement_challenges (challenge, endorser_email, endorser_name, value_json, created_at, consumed, solicitation_id, solicited_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
	);
	const at = "2026-06-01T10:00:00.000Z";
	insert.run("c-open", "bob@example.org", "Bob", '{"summary":"a"}', at, 0, "sol_open", at);
	insert.run("c-done", "carol@example.org", null, '{"summary":"b"}', at, 1, "sol_done", null);
	const rows = () =>
		db.prepare("SELECT * FROM endorsement_challenges ORDER BY rowid").all() as object[];
	const before = rows();

	applyThrough(db, STEP);

	// WHY: nobody recorded when the second one was completed. An invented time would delete its row on
	// an invented day; an empty one leaves it to the age of the link.
	expect(rows()).toEqual(before.map((row) => ({ ...row, completed_at: null })));
	expect(rows()).toHaveLength(2);
	db.close();
});
