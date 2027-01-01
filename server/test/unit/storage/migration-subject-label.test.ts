// The upgrade step that renames a stored verification method. The command line once recorded its
// shortcut as manual_cli. The specification wants a method it does not define to start with x:, and
// the admin API shows the stored text, so an old row must read like a new one.
import { expect, it } from "vitest";
import { adminSteps } from "../../../src/storage/migrations/admin.js";
import { applyThrough, databaseBefore } from "../../helpers/schema.js";

const STEP = "admin-subject-bootstrap-label";

it("renames manual_cli and changes nothing else", () => {
	const db = databaseBefore(STEP);
	const insert = db.prepare(
		"INSERT INTO subjects (email, verified, verified_at, challenge_method) VALUES (?, ?, ?, ?)",
	);
	const at = "2026-06-01T10:00:00.000Z";
	insert.run("shortcut@example.com", 1, at, "manual_cli");
	// WHY: a label on a subject that was verified by mail would hide a real proof.
	insert.run("by-link@example.com", 1, at, "click_through_link");
	insert.run("by-code@example.com", 1, at, "code_return");
	insert.run("labelled@example.com", 1, at, "x:manual_cli");
	insert.run("open@example.com", 0, null, null);
	const rows = () =>
		db
			.prepare("SELECT email, verified, verified_at, challenge_method FROM subjects ORDER BY rowid")
			.raw()
			.all();

	applyThrough(db, STEP);
	const after = [
		["shortcut@example.com", 1, at, "x:manual_cli"],
		["by-link@example.com", 1, at, "click_through_link"],
		["by-code@example.com", 1, at, "code_return"],
		["labelled@example.com", 1, at, "x:manual_cli"],
		["open@example.com", 0, null, null],
	];
	expect(rows()).toEqual(after);

	// The runner applies a step once, so the second run calls it directly.
	adminSteps.find((s) => s.name === STEP)?.up(db, () => {});
	expect(rows()).toEqual(after);
	db.close();
});
