import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

	it("keeps a spent limit spent when the database file is opened again", () => {
		// WHY: the machine stops when idle. A count that is lost at a start is no limit.
		const dir = mkdtempSync(join(tmpdir(), "cairn-ip-guard-"));
		try {
			const path = join(dir, "test.db");
			const spent = { matches_per_day: 1, questions_per_day: 1, answers_per_day_total: 1 };
			const first = openDatabase(path);
			const initial = new IpGuardRepo(first, spent);
			expect(initial.take("a", "match", 0)).toBe(true);
			expect(initial.takeAnswer("a", 0)).toBe(true);
			first.close();

			const second = openDatabase(path);
			const reopened = new IpGuardRepo(second, spent);
			expect(reopened.take("a", "match", 1)).toBe(false);
			expect(reopened.takeAnswer("b", 1)).toBe(false);
			second.close();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("lifts a ban when it runs out", () => {
		const guard = new IpGuardRepo(openDatabase(":memory:"), limits);
		guard.ban("a", 24, "invented reason", 9);
		expect(guard.activeBan("a", 10)).toBeDefined();
		expect(guard.activeBan("a", 24 * HOUR + 8)).toBeDefined();
		expect(guard.activeBan("a", 24 * HOUR + 10)).toBeUndefined();
	});

	it("never bans by itself, also not after a manual unban", () => {
		// WHY: whoever lifts a ban would otherwise see it come back with the next refused request.
		const guard = new IpGuardRepo(openDatabase(":memory:"), limits);
		guard.ban("a", 24, "invented reason", 0);
		guard.unban("a");
		expect(guard.take("a", "question", 1)).toBe(true);
		for (let t = 2; t < 32; t++) expect(guard.take("a", "question", t)).toBe(false);
		expect(guard.listBans(32)).toEqual([]);
	});
});

describe("totals over all addresses", () => {
	const totals = { ...limits, matches_per_day_total: 2, questions_per_day_total: 1 };

	it("counts every address together, in every process, and frees after 24 hours", () => {
		const db = openDatabase(":memory:");
		const guard = new IpGuardRepo(db, totals);
		guard.recordEvaluation("a", 0);
		expect(guard.totalReached("match", 1)).toBe(false);
		guard.recordEvaluation("b", 1);
		expect(guard.totalReached("match", 2)).toBe(true);
		// WHY: the machine stops when idle. A total that is lost at a start would bound nothing.
		expect(new IpGuardRepo(db, totals).totalReached("match", 2)).toBe(true);
		expect(guard.totalReached("match", 24 * HOUR)).toBe(false);
		expect(guard.totalToday("match", 24 * HOUR)).toBe(1);
	});

	it("keeps assessments, attempts and questions apart", () => {
		const guard = new IpGuardRepo(openDatabase(":memory:"), totals);
		// An attempt that starts no assessment costs no model request.
		guard.take("a", "match", 0);
		expect(guard.totalToday("match", 1)).toBe(0);
		// An assessment that starts is no second attempt of its address.
		guard.recordEvaluation("a", 1);
		expect(guard.take("a", "match", 2)).toBe(true);
		expect(guard.totalReached("question", 3)).toBe(false);
		guard.take("b", "question", 3);
		expect(guard.totalReached("question", 4)).toBe(true);
		expect(guard.totalToday("match", 4)).toBe(1);
	});

	it("a total of 0 switches the action off", () => {
		const off = {
			...limits,
			matches_per_day_total: 0,
			questions_per_day_total: 0,
			answers_per_day_total: 0,
		};
		const guard = new IpGuardRepo(openDatabase(":memory:"), off);
		expect(guard.totalReached("match", 0)).toBe(true);
		expect(guard.totalReached("question", 0)).toBe(true);
		expect(guard.takeAnswer("a", 0)).toBe(false);
		expect(guard.totalToday("answer", 0)).toBe(0);
	});

	it("counts through an index", () => {
		// WHY: the count runs before every submission, also before those that are refused.
		const db = openDatabase(":memory:");
		const statements: string[] = [];
		const prepare = db.prepare.bind(db);
		db.prepare = ((sql: string) => {
			statements.push(sql);
			return prepare(sql);
		}) as typeof db.prepare;
		new IpGuardRepo(db, totals).totalToday("match", 0);
		expect(statements).toHaveLength(1);
		const plan = prepare(`EXPLAIN QUERY PLAN ${statements[0]}`).all("evaluation", 0);
		expect(JSON.stringify(plan)).toContain("INDEX idx_ip_events_kind_at");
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
