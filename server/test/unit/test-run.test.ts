import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, inject, it } from "vitest";

declare module "vitest" {
	interface ProvidedContext {
		temporaryRoot: string;
	}
}

const DAY_MS = 86_400_000;
const shift = Number(process.env.FUTURE_DAYS ?? 0) * DAY_MS;
const clockOffset = (date: number) => date - (performance.timeOrigin + performance.now());

describe("the test run", () => {
	it("uses the requested calendar date in workers and inheriting child processes", () => {
		// The monotonic clock still measures real time. The tolerance allows for scheduling delays.
		const expectShift = (time: number) =>
			expect(Math.abs(clockOffset(time) - shift)).toBeLessThan(60_000);
		expectShift(Date.now());
		expectShift(new Date().getTime());
		expectShift(Date.parse(Date()));
		const child = Number(
			execFileSync(process.execPath, ["-e", "console.log(Date.now())"], { encoding: "utf8" }),
		);
		expectShift(child);
	});

	it("puts temporary files in the directory owned by this run", () => {
		const root = inject("temporaryRoot");
		expect(basename(tmpdir())).toMatch(/^assay-test-run-/);
		expect(tmpdir()).toBe(root);
	});

	it("asserts that every variable passed to each contains cases", () => {
		// A file with another passing test can be green even when an empty table runs zero cases.
		const root = fileURLToPath(new URL("..", import.meta.url));
		const files = readdirSync(root, { recursive: true, encoding: "utf8" })
			.filter((path) => path.endsWith(".test.ts"))
			.sort();
		expect(files.length).toBeGreaterThan(0);
		const missing = files.flatMap((path) =>
			uncheckedTables(path, readFileSync(join(root, path), "utf8")),
		);
		expect(missing).toEqual([]);
	});
});

function uncheckedTables(path: string, text: string): string[] {
	const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
	const tables: { name: string; line: number }[] = [];
	const checked = new Set<string>();

	function visit(node: ts.Node): void {
		if (ts.isCallExpression(node)) {
			const call = node.expression;
			const argument = node.arguments[0];
			if (ts.isPropertyAccessExpression(call) && argument) {
				if (
					call.name.text === "each" &&
					/^(it|test|describe)(\.|$)/.test(call.expression.getText())
				) {
					const table = tableName(argument);
					if (table) {
						const { line } = source.getLineAndCharacterOfPosition(node.getStart());
						tables.push({ name: table, line: line + 1 });
					}
				}
				const proven = nonemptyAssertion(call, argument);
				if (proven) checked.add(proven);
			}
		}
		ts.forEachChild(node, visit);
	}
	visit(source);
	return tables
		.filter(({ name }) => !checked.has(name))
		.map(({ name, line }) => `${path}:${line} each(${name})`);
}

function tableName(expression: ts.Expression): string | undefined {
	if (ts.isIdentifier(expression)) return expression.text;
	// map preserves the number of cases.
	if (ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression)) {
		const method = expression.expression;
		if (method.name.text === "map" && ts.isIdentifier(method.expression)) {
			return method.expression.text;
		}
	}
	return undefined;
}

function nonemptyAssertion(
	matcher: ts.PropertyAccessExpression,
	expected: ts.Expression,
): string | undefined {
	const target = matcher.expression;
	const negated = ts.isPropertyAccessExpression(target) && target.name.text === "not";
	const assertion = negated ? target.expression : target;
	if (!ts.isCallExpression(assertion) || assertion.expression.getText() !== "expect") {
		return undefined;
	}
	const actual = assertion.arguments[0];
	if (!actual || !ts.isNumericLiteral(expected)) return undefined;
	const value = Number(expected.text);
	const name = matcher.name.text;
	if (name === "toHaveLength" && (negated ? value === 0 : value > 0)) return tableName(actual);
	if (!ts.isPropertyAccessExpression(actual) || actual.name.text !== "length") return undefined;
	if (negated) return name === "toBe" && value === 0 ? tableName(actual.expression) : undefined;
	if (
		name === "toBeGreaterThan" ||
		((name === "toBeGreaterThanOrEqual" || name === "toBe") && value > 0)
	) {
		return tableName(actual.expression);
	}
	return undefined;
}
