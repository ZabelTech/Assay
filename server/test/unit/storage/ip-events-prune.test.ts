// The table of counted requests is written by strangers. It may only hold the last 24 hours, and
// neither a counted request nor a ban lasts longer than stated. Lifting a ban lifts that one only.
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../../src/config.js";
import { openDatabase } from "../../../src/storage/db.js";
import { IpGuardRepo } from "../../../src/storage/ip_guard.repo.js";

const HOUR = 3_600_000;
const limits = loadConfig({}).ipLimits;

describe("ip_events", () => {
	it("holds no row older than 24 hours once a newer event is recorded", () => {
		// WHY: without pruning every anonymous request adds a row for ever, on a small disk.
		const db = openDatabase(":memory:");
		const guard = new IpGuardRepo(db, limits);
		const t0 = 1_000_000;
		guard.take("198.51.100.1", "match", t0);
		guard.take("198.51.100.2", "question", t0 + 25 * HOUR);

		const rows = db.prepare("SELECT ip, at FROM ip_events ORDER BY at").all();
		expect(rows).toEqual([{ ip: "198.51.100.2", at: t0 + 25 * HOUR }]);
		db.close();
	});

	it("keeps an event that is exactly inside the window", () => {
		// WHY: pruning must not free a daily budget early.
		const db = openDatabase(":memory:");
		const guard = new IpGuardRepo(db, limits);
		const t0 = 1_000_000;
		guard.take("198.51.100.1", "match", t0);
		guard.take("198.51.100.1", "match", t0 + 24 * HOUR - 1);
		expect(db.prepare("SELECT COUNT(*) AS n FROM ip_events").get()).toEqual({ n: 2 });
		db.close();
	});
});

describe("the 24-hour window", () => {
	const t0 = 1_000_000;
	const one = { matches_per_day: 1, questions_per_day: 1 };

	it("no longer holds an event that is exactly 24 hours old", () => {
		const db = openDatabase(":memory:");
		const guard = new IpGuardRepo(db, limits);
		guard.take("198.51.100.1", "match", t0);
		guard.take("198.51.100.2", "match", t0 + 24 * HOUR);

		expect(db.prepare("SELECT ip FROM ip_events").all()).toEqual([{ ip: "198.51.100.2" }]);
		db.close();
	});

	it("no longer counts a request that is exactly 24 hours old", () => {
		// WHY: the limit is per 24 hours. Whoever comes back after that time gets an answer.
		const db = openDatabase(":memory:");
		const guard = new IpGuardRepo(db, one);
		guard.take("198.51.100.1", "match", t0);

		expect(guard.take("198.51.100.1", "match", t0 + 24 * HOUR)).toBe(true);
		db.close();
	});
});

describe("the end of a ban", () => {
	it("is over at the instant it runs out, and holds just before", () => {
		const db = openDatabase(":memory:");
		const guard = new IpGuardRepo(db, limits);
		const t0 = 1_000_000;
		guard.ban("198.51.100.1", 1, "invented reason", t0);

		expect(guard.activeBan("198.51.100.1", t0 + HOUR - 1)).toBeDefined();
		expect(guard.activeBan("198.51.100.1", t0 + HOUR)).toBeUndefined();
		expect(guard.listBans(t0 + HOUR - 1)).toHaveLength(1);
		expect(guard.listBans(t0 + HOUR)).toEqual([]);
		db.close();
	});
});

describe("unban", () => {
	const t0 = 1_000_000;
	const one = { matches_per_day: 1, questions_per_day: 1 };

	it("lifts the ban of the named address and no other, and says whether there was one", () => {
		const db = openDatabase(":memory:");
		const guard = new IpGuardRepo(db, one);
		guard.ban("198.51.100.1", 1, "invented reason", t0);
		guard.ban("198.51.100.2", 1, "invented reason", t0);

		expect(guard.unban("198.51.100.1")).toBe(true);
		expect(guard.unban("198.51.100.1")).toBe(false);

		expect(guard.activeBan("198.51.100.2", t0)).toBeDefined();
		db.close();
	});

	it("clears that address's violations only, and gives no new daily budget", () => {
		// WHY: a ban is lifted to let someone in again, not to raise the limit or to forgive others.
		const db = openDatabase(":memory:");
		const guard = new IpGuardRepo(db, one);
		guard.take("198.51.100.1", "match", t0);
		guard.recordViolation("198.51.100.1", t0);
		guard.recordViolation("198.51.100.2", t0);

		guard.unban("198.51.100.1");

		expect(db.prepare("SELECT ip, kind FROM ip_events ORDER BY ip").all()).toEqual([
			{ ip: "198.51.100.1", kind: "match" },
			{ ip: "198.51.100.2", kind: "violation" },
		]);
		expect(guard.take("198.51.100.1", "match", t0 + 1)).toBe(false);
		db.close();
	});
});
