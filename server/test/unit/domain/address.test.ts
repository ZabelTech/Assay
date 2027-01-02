// WHY: a mail library reads a list, a route or a display name out of a string that looks like one address,
// so a loose rule sends the link of one person to another.
import { describe, expect, it } from "vitest";
import { parseEmail } from "../../../src/domain/address.js";
import { parseClaim } from "../../../src/domain/validators.js";
import { permissionedEmploymentClaim } from "../../fixtures/claims.js";

const REFUSED = [
	"x@stripe.test@evil.test",
	"bob@stripe.test, eve@evil.test",
	"not-an-email",
	"a@evil.test(stripe.test)",
	"stripe.test:a@evil.test;",
	"<a@evil.test>",
	"bob@stripe.test,eve",
	"../../x@y.test",
	"a@stripe.test;b",
	'"x"<a@evil.test>',
	"a@stripe.test,<b%40evil.test>",
	"a@stripe.test>",
	"bob@acme.test\r\nBcc: eve@evil.test",
	"bob@acme.test\0",
	" bob@acme.test",
	"bob@acme",
	"bob@-acme.test",
	"bob@acme..test",
	"@acme.test",
	"bob@",
	`${"a".repeat(65)}@acme.test`,
	`bob@${"a".repeat(64)}.test`,
	`bob@${"a.".repeat(126)}test`,
];
const ACCEPTED = [
	"bob@acme.test",
	"Bob.Builder+tag@Sub.Example.CO.UK",
	"o'brien@example.test",
	"a_b-c@xn--bcher-kva.example",
	"x@y.test",
];

describe("parseEmail", () => {
	it("has examples of both acceptable and refused addresses", () => {
		expect(REFUSED.length).toBeGreaterThan(0);
		expect(ACCEPTED.length).toBeGreaterThan(0);
	});

	it.each(REFUSED)("refuses %j", (input) => {
		expect(() => parseEmail(input)).toThrow("must be one plain email address");
	});
	it.each(ACCEPTED)("accepts %j and returns it in lower case", (input) => {
		expect(parseEmail(input)).toBe(input.toLowerCase());
	});
	it("refuses what is not a string", () => {
		for (const input of [undefined, null, 7, ["a@b.test"]])
			expect(() => parseEmail(input)).toThrow();
	});
});

describe("the subject of a claim", () => {
	// WHY: a second, looser rule in the claim schema would let a claim name a subject that no mail reaches.
	it("is refused when it is not one plain address", () => {
		const stored = REFUSED.filter((subject) => {
			try {
				parseClaim({ ...permissionedEmploymentClaim, subject });
				return true;
			} catch {
				return false;
			}
		});
		expect(stored).toEqual([]);
	});
	it("keeps the spelling it was given", () => {
		const subject = "Alice.Example+tag@Sub.Example.test";
		expect(parseClaim({ ...permissionedEmploymentClaim, subject }).subject).toBe(subject);
	});
});
