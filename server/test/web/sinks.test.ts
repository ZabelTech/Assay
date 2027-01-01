// Job descriptions and model output are untrusted. The page must never interpret them as markup.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../../", import.meta.url);
const files = (dir: string, pattern: RegExp) =>
	(readdirSync(new URL(dir, ROOT), { recursive: true }) as string[])
		.filter((name) => pattern.test(name))
		.map((name) => `${dir}${name}`);
const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8");

// Scan plain text, including comments. The DOM tests also cover computed property access.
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
	const browserFiles = files("web/", /\.(js|mjs|html)$/);

	it("finds both browser entry points so an empty scan cannot pass", () => {
		expect(browserFiles).toEqual(
			expect.arrayContaining(["web/app.js", "web/index.html", "web/cv.js", "web/cv.html"]),
		);
	});

	it("never hands text from a script or a page to an HTML sink", () => {
		for (const path of browserFiles) {
			const source = read(path);
			expect(
				SINKS.filter((name) => source.includes(name)),
				path,
			).toEqual([]);
			expect(SINK_PATTERNS.filter((pattern) => pattern.test(source)).map(String), path).toEqual([]);
		}
	});

	it("lives under web/ only, so no server file can bypass the scan", () => {
		const pages = files("server/src/", /\.ts$/).filter((path) => /<script\b/i.test(read(path)));
		expect(pages).toEqual([]);
	});
});
