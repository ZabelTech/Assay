// The hash that ties an endorsement to the text the endorser confirmed. Another server computes it
// again from the published value, so it must follow RFC 8785 and not the habits of one serialiser.
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { canonicalizeForHash } from "../../src/verification/endorser.js";

// Hashes a text written out by hand, so that the expected value never comes from the server.
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

it("follows RFC 8785 for keys that look like integers, and for ordinary keys", () => {
	// WHY: JavaScript lists such keys first and by number, whatever order they were written in. The
	// expected value was computed with sha256sum over {"10":"x","2":"y","a":1}.
	expect(canonicalizeForHash({ "10": "x", "2": "y", a: 1 })).toBe(
		"4b1b2aac51495e9eb42398c562832cc2986df6153b670094abfa6b4cb9cfe9fc",
	);
	expect(canonicalizeForHash({ b: [1, { z: null, y: true }], a: "s" })).toBe(
		sha256('{"a":"s","b":[1,{"y":true,"z":null}]}'),
	);
	expect(canonicalizeForHash({ "x:list": [], "x:empty": {}, "x:9": { "11": 1, "9": 2 } })).toBe(
		sha256('{"x:9":{"11":1,"9":2},"x:empty":{},"x:list":[]}'),
	);
});

it("sorts keys by UTF-16 code unit and hashes UTF-8 bytes", () => {
	// WHY: by code point the emoji would come last. By code unit its first half sorts before U+FB33.
	expect(canonicalizeForHash({ "\ufb33": 1, "\u{1f600}": 2, ö: "€" })).toBe(
		sha256('{"ö":"€","\u{1f600}":2,"\ufb33":1}'),
	);
});
