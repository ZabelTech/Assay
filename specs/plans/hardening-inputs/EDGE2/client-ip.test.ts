import { describe, expect, it } from "vitest";
import { normalizeIp } from "../../../src/mcp/client_ip.js";
describe("every spelling of one address gives one key", () => {
	it("mapped IPv4", () => {
		for (const s of ["::ffff:203.0.113.9", "::ffff:cb00:7109", "0:0:0:0:0:ffff:203.0.113.9", "0:0:0:0:0:ffff:cb00:7109", "0000:0000:0000:0000:0000:FFFF:CB00:7109", "::FFFF:CB00:7109", " ::ffff:203.0.113.9 "]) {
			expect([s, normalizeIp(s)]).toEqual([s, "203.0.113.9"]);
		}
	});
	it("not mapped stays a /64", () => {
		expect(normalizeIp("::ffff:0:203.0.113.9")).toBe("0:0:0:0::/64");
		expect(normalizeIp("1::ffff:cb00:7109")).toBe("1:0:0:0::/64");
		expect(normalizeIp("::1")).toBe("0:0:0:0::/64");
		expect(normalizeIp("64:ff9b::203.0.113.9")).toBe("64:ff9b:0:0::/64");
	});
	it("a dotted tail counts as two groups", () => {
		expect(normalizeIp("1::2:3:4:5:203.0.113.9")).toBe(normalizeIp("1:0:2:3:4:5:cb00:7109"));
		expect(normalizeIp("1::2:3:4:5:203.0.113.9")).toBe("1:0:2:3::/64");
	});
});
