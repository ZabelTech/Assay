// The table of counted requests is written by strangers. It may only hold the last 24 hours.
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
