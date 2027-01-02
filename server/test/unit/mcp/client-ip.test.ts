// Limits and bans are keyed on the address. An address that can be written in several ways must
// have one key: otherwise a caller gets one budget per spelling, and a ban misses the others.
import { describe, expect, it } from "vitest";
import { normalizeIp } from "../../../src/mcp/client_ip.js";

describe("every spelling of one address gives one key", () => {
	it("gives the plain IPv4 address for each spelling of a mapped one", () => {
		// WHY: with the key of a /64 all these clients would also share one limit and one ban.
		for (const spelling of [
			"::ffff:203.0.113.9",
			"::ffff:cb00:7109",
			"0:0:0:0:0:ffff:203.0.113.9",
			"0:0:0:0:0:ffff:cb00:7109",
			"0000:0000:0000:0000:0000:FFFF:CB00:7109",
			"::FFFF:CB00:7109",
			" ::ffff:203.0.113.9 ",
		]) {
			expect([spelling, normalizeIp(spelling)]).toEqual([spelling, "203.0.113.9"]);
		}
	});

	it("keeps the /64 key of an address that only looks like a mapped one", () => {
		expect(normalizeIp("::ffff:0:203.0.113.9")).toBe("0:0:0:0::/64");
		expect(normalizeIp("1::ffff:cb00:7109")).toBe("1:0:0:0::/64");
		expect(normalizeIp("::1")).toBe("0:0:0:0::/64");
		expect(normalizeIp("64:ff9b::203.0.113.9")).toBe("64:ff9b:0:0::/64");
	});

	it("counts a dotted tail as the two groups it stands for", () => {
		// WHY: counted as one group it shifts the others, and the key names another network.
		expect(normalizeIp("1::2:3:4:5:203.0.113.9")).toBe(normalizeIp("1:0:2:3:4:5:cb00:7109"));
		expect(normalizeIp("1::2:3:4:5:203.0.113.9")).toBe("1:0:2:3::/64");
	});
});
