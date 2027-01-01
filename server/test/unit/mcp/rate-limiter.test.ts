// The limit on tool calls, without a server: a fixed window per key, with the time as an argument.
import { describe, expect, it } from "vitest";
import { RateLimiter } from "../../../src/mcp/transport.js";

describe("RateLimiter", () => {
	it("serves again exactly one window later and reports whole seconds", () => {
		// WHY: a client waits for `retry_after_seconds`. In another unit it would wait for hours.
		const limiter = new RateLimiter(60_000, 2);
		expect(limiter.check("a", 0).ok).toBe(true);
		expect(limiter.check("a", 1).ok).toBe(true);
		expect(limiter.check("a", 1_500)).toEqual({ ok: false, retry_after_seconds: 59 });
		expect(limiter.check("a", 59_999).ok).toBe(false);
		expect(limiter.check("a", 60_000).ok).toBe(true);
	});

	it("serves a key again at the exact end of its own window, also when no sweep is due", () => {
		// WHY: the sweep removes expired keys and so hides a wrong comparison in the reset check.
		// Key b starts 30 s after key a, so its window ends between two sweeps.
		const limiter = new RateLimiter(60_000, 1);
		limiter.check("a", 0);
		expect(limiter.check("b", 30_000).ok).toBe(true);
		limiter.check("a", 60_000);
		expect(limiter.check("b", 89_999).ok).toBe(false);
		expect(limiter.check("b", 90_000).ok).toBe(true);
	});

	it("gives each key its own budget", () => {
		const limiter = new RateLimiter(60_000, 1);
		expect(limiter.check("a", 0).ok).toBe(true);
		expect(limiter.check("a", 1).ok).toBe(false);
		expect(limiter.check("b", 2).ok).toBe(true);
	});

	it("forgets keys whose window is over", () => {
		// WHY: one entry per address for ever is memory that a stranger can grow.
		const limiter = new RateLimiter(60_000, 1);
		for (let i = 0; i < 1_000; i++) limiter.check(`k${i}`, i);
		expect(limiter.size).toBe(1_000);
		limiter.check("late", 61_000);
		expect(limiter.size).toBe(1);
	});

	it("refuses settings that would switch the limit off or never let anybody in", () => {
		// The first line shows that the class exists: a missing one throws in every case below too.
		expect(() => new RateLimiter(60_000, 60)).not.toThrow();
		for (const [window_ms, max] of [
			[Number.NaN, 60],
			[60_000, Number.NaN],
			[0, 60],
			[60_000, 0],
			[-1, 60],
			[60_000, 1.5],
			[Number.POSITIVE_INFINITY, 60],
		] as const) {
			expect(() => new RateLimiter(window_ms, max), `${window_ms}/${max}`).toThrow();
		}
	});
});
