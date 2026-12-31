// Probe of the data step that ends stored reader tokens at 365 days after their creation. The step
// stands inside this file; in the tree it is a step of the admin area file and the test takes it
// from there, with the helpers that run the steps up to the one under test.
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/storage/db.js";

const DAY = 86400_000;
const step = {
	name: "admin-reader-token-cap",
	up(db: ReturnType<typeof openDatabase>) {
		const rows = db.prepare(`SELECT token_id, created_at, expires_at FROM tokens`).all() as {
			token_id: string;
			created_at: string;
			expires_at: string;
		}[];
		const set = db.prepare(`UPDATE tokens SET expires_at = ? WHERE token_id = ?`);
		for (const r of rows) {
			const latest = Date.parse(r.created_at) + 365 * DAY;
			const expires = Date.parse(r.expires_at);
			// What cannot be read counts as expired.
			if (Number.isNaN(latest) || Number.isNaN(expires)) set.run("1970-01-01T00:00:00.000Z", r.token_id);
			else if (expires > latest) set.run(new Date(latest).toISOString(), r.token_id);
		}
	},
};

describe("step admin-reader-token-cap", () => {
	it("shortens only tokens that outlive 365 days, ends unreadable ones, and keeps revocation", () => {
		const db = openDatabase(":memory:");
		const ins = db.prepare(
			`INSERT INTO tokens (token_id, token_hash, expires_at, audience_hint, purpose, revoked, created_at) VALUES (?, ?, ?, NULL, NULL, ?, ?)`,
		);
		const created = "2026-06-01T10:00:00.000Z";
		ins.run("far", "h1", "2300-01-01T00:00:00.000Z", 0, created);
		ins.run("ok", "h2", "2026-09-01T10:00:00.000Z", 0, created);
		ins.run("edge", "h3", "2027-06-01T10:00:00.000Z", 0, created);
		ins.run("far-revoked", "h4", "2300-01-01T00:00:00.000Z", 1, created);
		ins.run("no-expiry", "h5", "not a date", 0, created);
		ins.run("no-creation", "h6", "2300-01-01T00:00:00.000Z", 0, "not a date");
		const read = () =>
			Object.fromEntries(
				(db.prepare(`SELECT token_id, expires_at, revoked FROM tokens`).all() as { token_id: string; expires_at: string; revoked: number }[]).map(
					(r) => [r.token_id, `${r.expires_at} ${r.revoked}`],
				),
			);
		step.up(db);
		const after = read();
		expect(after).toEqual({
			far: "2027-06-01T10:00:00.000Z 0",
			ok: "2026-09-01T10:00:00.000Z 0",
			edge: "2027-06-01T10:00:00.000Z 0",
			"far-revoked": "2027-06-01T10:00:00.000Z 1",
			"no-expiry": "1970-01-01T00:00:00.000Z 0",
			"no-creation": "1970-01-01T00:00:00.000Z 0",
		});
		step.up(db);
		expect(read()).toEqual(after);
		db.close();
	});
});
