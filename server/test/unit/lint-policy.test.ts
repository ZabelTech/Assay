// The linter accepts a suppression comment with an empty reason, and the type checker accepts
// an ignore comment without one. This test is the rule: a check may be switched off for one
// line only by a comment that names the rule and says why, on that line.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../../", import.meta.url).pathname;
const FOLDERS = ["server/src", "server/test", "web"];
const MIN_REASON = 10;

// Built from parts so that this file does not match itself.
const mark = (...parts: string[]) => parts.join("");
const MARKS = [
	mark("biome-", "ignore"),
	mark("@ts-", "ignore"),
	mark("@ts-", "expect-error"),
	mark("@ts-", "nocheck"),
	mark("v8 ", "ignore"),
	mark("c8 ", "ignore"),
	mark("istanbul ", "ignore"),
	mark("eslint-", "disable"),
];

function unexplained(line: string): boolean {
	const found = MARKS.find((m) => line.includes(m));
	if (!found) return false;
	const rest = line.slice(line.indexOf(found) + found.length);
	// The linter's own form must name one rule: lint/<group>/<rule>.
	if (found === MARKS[0] && !/^ lint\/[a-z0-9]+\/[A-Za-z0-9]+:/.test(rest)) return true;
	const reason = rest.includes(":") ? rest.slice(rest.indexOf(":") + 1) : "";
	return reason.replace(/\*\/\s*$/, "").trim().length < MIN_REASON;
}

describe("suppression comments", () => {
	it("recognises a comment that gives no reason", () => {
		// WHY: the test must be able to fail. These are the forms the tools let through.
		expect(unexplained(`// ${MARKS[0]} lint/suspicious/noExplicitAny:`)).toBe(true);
		expect(unexplained(`// ${MARKS[0]} lint: everything off here, sorry`)).toBe(true);
		expect(unexplained(`// ${MARKS[1]}`)).toBe(true);
		expect(unexplained(`/* ${MARKS[4]} next */`)).toBe(true);
		expect(
			unexplained(`// ${MARKS[0]} lint/suspicious/noExplicitAny: the SDK types this as any`),
		).toBe(false);
		expect(unexplained("const plain = 1;")).toBe(false);
	});

	it("gives a reason on the same line, everywhere in the source, the tests and the page", () => {
		const found: string[] = [];
		for (const folder of FOLDERS) {
			for (const name of readdirSync(join(ROOT, folder), { recursive: true }) as string[]) {
				if (!/\.([cm]?[jt]sx?|css|html)$/.test(name)) continue;
				const lines = readFileSync(join(ROOT, folder, name), "utf8").split("\n");
				lines.forEach((line, index) => {
					if (unexplained(line)) found.push(`${folder}/${name}:${index + 1}`);
				});
			}
		}
		expect(found).toEqual([]);
	});
});

describe("the linter configuration", () => {
	// WHY: a rule that is switched off stops gating every file at once, and no planted
	// fault in one file shows it. The list of what is off is part of the gate. Why the two rules
	// are off for the tests stands in docs/decisions, record 0013, row `Lint in tests`.
	const config = JSON.parse(readFileSync(join(ROOT, "biome.json"), "utf8"));
	type Levels = Record<string, unknown>;
	const relaxed = (rules: Levels) =>
		Object.entries(rules).flatMap(([group, set]) =>
			typeof set === "object" && set !== null
				? Object.entries(set as Levels)
						.filter(([, level]) => level !== "error" && level !== "warn")
						.map(([rule]) => `${group}/${rule}`)
				: [],
		);

	it("switches off two rules for server/test and nothing else", () => {
		expect(config.linter.enabled).toBe(true);
		expect(config.formatter.enabled).toBe(true);
		expect(config.linter.rules.recommended).toBe(true);
		expect(relaxed(config.linter.rules)).toEqual(["style/noUnusedTemplateLiteral"]);
		// Compared as a whole: an override can also switch the linter off without naming a rule.
		expect(config.overrides).toEqual([
			{
				include: ["server/test/**"],
				linter: {
					rules: {
						style: { noNonNullAssertion: "off" },
						suspicious: { noExplicitAny: "off" },
					},
				},
			},
		]);
	});

	it("leaves no source folder unchecked", () => {
		expect(config.files.ignore).toEqual([
			"**/dist/**",
			"**/coverage/**",
			"**/node_modules/**",
			"**/specs/**",
		]);
		// Every section takes folder lists of its own, which would do the same unseen.
		expect(config.files).not.toHaveProperty("include");
		for (const section of [config.linter, config.formatter, config.organizeImports]) {
			expect(section).not.toHaveProperty("ignore");
			expect(section).not.toHaveProperty("include");
		}
	});
});
