// Scratch helper, not to be committed. It applies each planted fault of a list file in place,
// runs the listed tests, expects them to fail, prints the failing test names, and restores the
// file. A fault that leaves the tests green, or whose search text does not occur exactly once,
// counts as not caught and makes the helper exit with 1.
// Usage, from anywhere: node prove-mutants.mjs <repository root> <path of the list file>
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(process.argv[2]);
const list = (await import(pathToFileURL(resolve(process.argv[3])).href)).default;
let bad = 0;
for (const m of list) {
	const path = join(root, m.file);
	const original = readFileSync(path, "utf8");
	const count = original.split(m.find).length - 1;
	if (count !== 1) {
		console.log(`NOT APPLIED (search text occurs ${count} times): ${m.name}`);
		bad++;
		continue;
	}
	writeFileSync(path, original.replace(m.find, m.replace));
	let status;
	let why = [];
	try {
		const tests = m.tests.map((t) => t.replace(/^server\//, ""));
		const run = spawnSync("npx", ["vitest", "run", "--root", "server", ...tests], {
			cwd: root,
			encoding: "utf8",
		});
		status = run.status;
		why = (run.stdout + run.stderr)
			.split("\n")
			.filter((l) => /^\s+(×|→)/.test(l))
			.map((l) => l.trim().slice(0, 150));
	} finally {
		writeFileSync(path, original);
	}
	if (status === 0) {
		console.log(`SURVIVED: ${m.name}`);
		bad++;
	} else {
		console.log(`caught: ${m.name}`);
		for (const l of why) console.log(`    ${l}`);
	}
}
process.exit(bad === 0 ? 0 : 1);
