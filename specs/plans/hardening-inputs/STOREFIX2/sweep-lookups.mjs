// Planning aid, never to be committed outside this folder. Weakens every SQL condition of the form
// `column = ?` in five ways, one at a time, and runs the tests on each.
//   node sweep-lookups.mjs <private clone after npm ci> [--list] [--only 3,8] [test files ...]
// It changes files in the clone and puts them back. Without test files it runs the whole suite except
// four files that touch no storage rule. Prints one line per fault; exits 1 if one survives.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [root, ...rest] = process.argv.slice(2);
if (!root) throw new Error("name the private clone");
const list = rest.includes("--list");
const at = rest.indexOf("--only");
const only = at < 0 ? undefined : new Set(rest[at + 1].split(",").map(Number));
const tests = rest.filter((a, i) => !a.startsWith("--") && (at < 0 || i !== at + 1));
const storage = "server/src/storage";
const files = readdirSync(join(root, storage)).filter((f) => f.endsWith(".ts")).sort();
const paths = [...files.map((f) => `${storage}/${f}`), "server/src/admin/subject.ts"];
const ways = {
	pattern: (c) => `${c} LIKE ?`,
	above: (c) => `${c} >= ?`,
	below: (c) => `${c} <= ?`,
	case: (c) => `${c} = ? COLLATE NOCASE`,
	dropped: (c) => `(${c} = ? OR 1 = 1)`,
};
const faults = [];
let lookups = 0;
for (const path of paths) {
	const text = readFileSync(join(root, path), "utf8");
	for (const m of text.matchAll(/\b([a-z_]+) = \?/g)) {
		// An assignment after SET is no condition.
		const before = text.slice(0, m.index).split(/[`"]/).at(-1);
		if (/\bSET\b/.test(before) && !/\bWHERE\b/.test(before)) continue;
		lookups++;
		const line = text.slice(0, m.index).split("\n").length;
		for (const [way, make] of Object.entries(ways))
			faults.push({ path, text, line, way, at: m.index, old: m[0], put: make(m[1]) });
	}
}
console.log(`${lookups} lookups, ${faults.length} faults`);
const skipped = ["unit/match/job_source", "integration/start", "unit/gates", "unit/lint-policy"];
const run = () =>
	spawnSync(
		process.execPath,
		["node_modules/vitest/vitest.mjs", "run", "--root", "server", "--no-isolate", "--pool=threads",
			"--maxWorkers=1", "--bail=1", ...skipped.flatMap((f) => ["--exclude", `test/${f}.test.ts`]), ...tests],
		{ cwd: root, encoding: "utf8" },
	);
if (!list && run().status !== 0) throw new Error("the tests are red without a fault");
let survivors = 0;
for (const [i, f] of faults.entries()) {
	if (only && !only.has(i)) continue;
	let result = "";
	if (!list) {
		const file = join(root, f.path);
		try {
			writeFileSync(file, f.text.slice(0, f.at) + f.put + f.text.slice(f.at + f.old.length));
			const { status, stdout, stderr } = run();
			const out = `${stdout}${stderr}`.replace(/\u001b\[[0-9;]*m/g, "");
			if (status === 0) survivors++;
			result = status === 0 ? "SURVIVES" : `caught by ${out.match(/FAIL\s+(\S+)/)?.[1] ?? "no test: look at it"}`;
		} finally {
			writeFileSync(file, f.text);
		}
	}
	console.log(`${i} ${f.path}:${f.line} ${f.way}: ${f.old} -> ${f.put} ${result}`);
}
if (survivors) {
	console.log(`${survivors} survive`);
	process.exitCode = 1;
}
