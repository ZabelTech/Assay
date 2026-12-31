// Scratch scan, not a gate: lists test cases whose assertions cannot show the behaviour in the title.
// Usage: node weak_scan.mjs <repository root>   (needs the typescript package of the repository)
// It prints one line per suspect test: file:line  kind  title
//   none      the test body holds no expect( call
//   absence   every matcher is an absence or existence check (not.* except not.toThrow, toBeUndefined, toBeDefined,
//             toBeTruthy, toBeInstanceOf, toBeNull)
//   loop      an expect( sits inside a for/forEach over a value, and the test asserts no length or exact set before it
//   branch    an expect( sits inside an if/else
//   vacuous   objectContaining({}) or toMatch(/.+/) or a regular expression that matches any string
// A suspect is a question, not a verdict: read the test, plant the fault its title names, and see.
//
// Result on the tree right after the scope cut: 29 suspect test cases of 306, in 15 files.
// Three of them are sound and only look weak to the scan, because they loop over a table that
// the test itself spells out: "all admin endpoints reject missing bearer", "refuses every request
// without a valid token, discovery included", "an existing database keeps them and their rows".
// Known blind spot: the scan does not see an assertion that compares a value with itself or with
// the fixture it came from, such as expect(fixture.claim_id).toMatch(/clm_/). Search for those by hand.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";

const root = resolve(process.argv[2] ?? ".");
const ts = createRequire(join(root, "package.json"))("typescript");

function walk(dir, out = []) {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) walk(p, out);
		else if (name.endsWith(".test.ts")) out.push(p);
	}
	return out;
}

const WEAK = new Set(["toBeUndefined", "toBeDefined", "toBeTruthy", "toBeInstanceOf", "toBeNull"]);
const SIZE = new Set(["toHaveLength", "toEqual", "toStrictEqual", "toBe"]);

function matcherChain(call) {
	// expect(x).not.toBe(y) -> { not: true, name: "toBe" }; returns undefined when `call` is not the outer matcher call
	if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return undefined;
	let node = call.expression;
	const name = node.name.text;
	let not = false;
	let inner = node.expression;
	while (ts.isPropertyAccessExpression(inner)) {
		if (inner.name.text === "not") not = true;
		inner = inner.expression;
	}
	if (ts.isCallExpression(inner) && ts.isIdentifier(inner.expression) && inner.expression.text === "expect") {
		return { not, name, subject: inner.arguments[0], args: call.arguments };
	}
	return undefined;
}

let suspects = 0;
let total = 0;
for (const file of walk(join(root, "server/test")).sort()) {
	const text = readFileSync(file, "utf8");
	const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
	const visit = (node) => {
		if (
			ts.isCallExpression(node) &&
			((ts.isIdentifier(node.expression) && (node.expression.text === "it" || node.expression.text === "test")) ||
				(ts.isPropertyAccessExpression(node.expression) &&
					ts.isIdentifier(node.expression.expression) &&
					(node.expression.expression.text === "it" || node.expression.expression.text === "test")))
		) {
			const title = node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) ? node.arguments[0].text : "(computed title)";
			const body = node.arguments[node.arguments.length - 1];
			if (body && (ts.isArrowFunction(body) || ts.isFunctionExpression(body))) {
				total++;
				const kinds = new Set();
				const matchers = [];
				let sizeAsserted = false;
				const inner = (n, ctx) => {
					const m = matcherChain(n);
					if (m) {
						matchers.push(m);
						const subjectText = m.subject ? m.subject.getText(sf) : "";
						if (ctx.loop && !sizeAsserted) kinds.add("loop");
						// outside a loop: an exact comparison, or a comparison of a length or size, fixes how many items there are
						if (!ctx.loop && !m.not && (m.name === "toEqual" || m.name === "toStrictEqual" || m.name === "toHaveLength")) sizeAsserted = true;
						if (!ctx.loop && !m.not && SIZE.has(m.name) && /\.length\b|\.size\b/.test(subjectText)) sizeAsserted = true;
						if (ctx.branch) kinds.add("branch");
						const argText = m.args.map((a) => a.getText(sf)).join(",");
						if (/objectContaining\(\{\}\)/.test(argText) || /^\/\.[+*]\/$/.test(argText)) kinds.add("vacuous");
					}
					let next = ctx;
					if (ts.isForOfStatement(n) || ts.isForInStatement(n)) {
						const src = n.expression.getText(sf);
						// a loop over a literal array is a table, not a data-dependent loop
						if (!ts.isArrayLiteralExpression(n.expression) && !/^\[/.test(src)) next = { ...ctx, loop: true };
					}
					if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "forEach") next = { ...ctx, loop: true };
					if (ts.isIfStatement(n) || ts.isConditionalExpression(n)) next = { ...ctx, branch: true };
					ts.forEachChild(n, (c) => inner(c, next));
				};
				inner(body, { loop: false, branch: false });
				if (matchers.length === 0) {
					// helper functions may assert; only flag when the body calls no function whose name starts with expect/assert
					if (!/expect|assert/i.test(body.getText(sf))) kinds.add("none");
				} else if (matchers.every((m) => (m.not && m.name !== "toThrow") || (!m.not && WEAK.has(m.name)))) kinds.add("absence");
				if (kinds.size > 0) {
					suspects++;
					const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
					console.log(`${relative(root, file)}:${line + 1}\t${[...kinds].join(",")}\t${title}`);
				}
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
}
console.log(`\n${suspects} suspect test cases of ${total}`);
