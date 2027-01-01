import { describe, expect, it } from "vitest";
import { normalizeIp } from "../../../src/mcp/client_ip.js";
import { openDatabase } from "../../../src/storage/db.js";
import { IpGuardRepo } from "../../../src/storage/ip_guard.repo.js";

const HOUR = 3_600_000;
const limits = { matches_per_day: 2, questions_per_day: 1 };

describe("IpGuardRepo", () => {
	it("frees the daily budget after 24 hours", () => {
		const guard = new IpGuardRepo(openDatabase(":memory:"), limits);
		expect([0, 1, 2].map((t) => guard.take("a", "match", t))).toEqual([true, true, false]);
		expect(guard.take("a", "match", 24 * HOUR + 1)).toBe(true);
	});

	it("lifts a ban when it runs out", () => {
		const guard = new IpGuardRepo(openDatabase(":memory:"), limits);
		for (let t = 0; t < 9; t++) guard.recordViolation("a", t);
		expect(guard.activeBan("a", 9)).toBeUndefined();
		guard.recordViolation("a", 9);
		expect(guard.activeBan("a", 10)).toBeDefined();
		expect(guard.activeBan("a", 24 * HOUR + 8)).toBeDefined();
		expect(guard.activeBan("a", 24 * HOUR + 10)).toBeUndefined();
	});

	it("does not re-ban on the first violation after a manual unban", () => {
		const guard = new IpGuardRepo(openDatabase(":memory:"), limits);
		for (let t = 0; t < 10; t++) guard.recordViolation("a", t);
		expect(guard.activeBan("a", 10)).toBeDefined();
		guard.unban("a");
		guard.recordViolation("a", 10);
		expect(guard.activeBan("a", 11)).toBeUndefined();
	});
});

describe("normalizeIp", () => {
	it("treats a whole IPv6 /64 as one client", () => {
		// WHY: one customer owns 2^64 addresses there; per-address limits would be free to dodge.
		expect(normalizeIp("2a01:4f8:1:2::1")).toBe("2a01:4f8:1:2::/64");
		expect(normalizeIp("2A01:04f8:0001:0002:ffff:1:2:3")).toBe("2a01:4f8:1:2::/64");
		expect(normalizeIp("2a01::5")).toBe("2a01:0:0:0::/64");
		expect(normalizeIp("2a01:4f8:1:3::1")).not.toBe(normalizeIp("2a01:4f8:1:2::1"));
	});

	it("keeps IPv4 apart, mapped or not", () => {
		expect(normalizeIp("203.0.113.9")).toBe("203.0.113.9");
		expect(normalizeIp("::ffff:203.0.113.9")).toBe("203.0.113.9");
	});
});
