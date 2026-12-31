// The page shows strangers' text: job descriptions, links and model output. One assignment to an
// HTML sink would turn that text into markup. The Content-Security-Policy is the second line of
// defence; this scan is the first, and it covers every script the server can send to a browser.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../../", import.meta.url);
const files = (dir: string, pattern: RegExp) =>
	(readdirSync(new URL(dir, ROOT), { recursive: true }) as string[])
		.filter((name) => pattern.test(name))
		.map((name) => `${dir}${name}`);
const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8");

// Plain text on purpose: the names may not occur at all, comments included.
const SINKS = [
	"innerHTML",
	"outerHTML",
	"insertAdjacentHTML",
	"document.write",
	"createContextualFragment",
	"setHTMLUnsafe",
	"parseFromString",
	"srcdoc",
	"javascript:",
];
const SINK_PATTERNS = [
	/\beval\s*\(/,
	/\bFunction\s*\(/,
	/set(Timeout|Interval)\(\s*["'`]/,
	/setAttribute\(\s*["'`]on/,
];

describe("browser code", () => {
	const scripts = files("web/", /\.(js|mjs)$/);

	it("is found by this test", () => {
		// WHY: a scan over an empty list passes for ever.
		expect(scripts).toContain("web/app.js");
	});

	it.each(scripts)("%s never hands text to an HTML sink", (path) => {
		const source = read(path);
		expect(SINKS.filter((name) => source.includes(name))).toEqual([]);
		expect(SINK_PATTERNS.filter((pattern) => pattern.test(source)).map(String)).toEqual([]);
	});

	it("lives under web/ only: no server file carries a script of its own", () => {
		// WHY: a page rendered from a string in server/src would be browser code this scan never reads.
		const pages = files("server/src/", /\.ts$/).filter((path) => /<script\b/i.test(read(path)));
		expect(pages).toEqual([]);
	});
});
