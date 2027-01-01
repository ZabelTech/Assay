// The upgrade step that ends stored reader tokens. Before it, a command could store a token that
// lived for centuries, and a rule for new tokens alone would leave those alive.
import { expect, it } from "vitest";
import { adminSteps } from "../../../src/storage/migrations/admin.js";
import { applyThrough, databaseBefore } from "../../helpers/schema.js";

const STEP = "admin-reader-token-cap";

it("shortens only tokens that outlive 365 days, ends unreadable ones, and keeps revocation", () => {
	const db = databaseBefore(STEP);
	const insert = db.prepare(
		"INSERT INTO tokens (token_id, token_hash, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, ?)",
	);
	const created = "2026-06-01T10:00:00.000Z";
	insert.run("far", "h1", "2300-01-01T00:00:00.000Z", 0, created);
	insert.run("far-revoked", "h2", "2300-01-01T00:00:00.000Z", 1, created);
	insert.run("inside", "h3", "2026-09-01T10:00:00.000Z", 0, created);
	insert.run("edge", "h4", "2027-06-01T10:00:00.000Z", 0, created);
	insert.run("no-expiry", "h5", "not a date", 0, created);
	insert.run("no-creation", "h6", "2300-01-01T00:00:00.000Z", 0, "not a date");
	const rows = () =>
		db.prepare("SELECT token_id, expires_at, revoked FROM tokens ORDER BY token_hash").raw().all();

	applyThrough(db, STEP);
	const after = [
		["far", "2027-06-01T10:00:00.000Z", 0],
		// WHY: an upgrade that wrote the row anew could bring a withdrawn token back to life.
		["far-revoked", "2027-06-01T10:00:00.000Z", 1],
		["inside", "2026-09-01T10:00:00.000Z", 0],
		["edge", "2027-06-01T10:00:00.000Z", 0],
		["no-expiry", "1970-01-01T00:00:00.000Z", 0],
		["no-creation", "1970-01-01T00:00:00.000Z", 0],
	];
	expect(rows()).toEqual(after);

	// The runner applies a step once, so the second run calls it directly.
	adminSteps.find((s) => s.name === STEP)?.up(db, () => {});
	expect(rows()).toEqual(after);
	db.close();
});
