// Prototype of the runner for planted faults (planning session, 30 December 2026).
// It replays every fault of mutants.list.mjs on a temporary copy of the tracked files and never
// changes the working tree. A fault is caught only when its named test file reports at least one
// failed test case. Exit code 0 means: every fault caught. Anything else is 1.
//
// usage: node server/test/mutants.mjs [text that the fault name must contain]
import { execFileSync, spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import faults from "./mutants.list.mjs";

const AREAS = ["access", "visibility", "disclosure", "limits", "stored data"];
const MIN_PER_AREA = 3;
const RUN_TIMEOUT_MS = 120_000;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const only = process.argv[2];

// The source text with the fault planted. Throws unless the search text occurs exactly once.
export function plant(source, find, replace) {
	const count = source.split(find).length - 1;
	if (count !== 1) throw new Error(`search text occurs ${count} times, expected 1`);
	return source.replace(find, () => replace);
}

// What one run of one test file says. Only test cases count: a file that does not load proves nothing.
export function verdict(report, testFile) {
	const file = (report?.testResults ?? []).find((r) => r.name.endsWith(testFile));
	const cases = file?.assertionResults ?? [];
	const failed = cases.filter((c) => c.status === "failed").map((c) => c.fullName);
	const passed = cases.filter((c) => c.status === "passed").length;
	if (cases.length === 0)
		return { kind: "broken", detail: file?.message?.split("\n")[0] ?? "no test case ran" };
	if (failed.length > 0) return { kind: "red", detail: failed[0], failed: failed.length };
	return { kind: "green", detail: `${passed} passed` };
}

function listProblems(list) {
	const problems = [];
	const names = new Set();
	for (const [i, f] of list.entries()) {
		const at = `fault ${i + 1} (${f.name ?? "no name"})`;
		for (const key of ["name", "area", "file", "find", "replace", "test"]) {
			if (typeof f[key] !== "string" || (key !== "replace" && f[key] === ""))
				problems.push(`${at}: field ${key} is missing`);
		}
		if (names.has(f.name)) problems.push(`${at}: name is used twice`);
		names.add(f.name);
		if (!AREAS.includes(f.area)) problems.push(`${at}: area must be one of ${AREAS.join(", ")}`);
		if (f.find === f.replace) problems.push(`${at}: replacement equals the search text`);
	}
	for (const area of AREAS) {
		const n = list.filter((f) => f.area === area).length;
		if (n < MIN_PER_AREA)
			problems.push(`area "${area}" has ${n} faults, at least ${MIN_PER_AREA} are required`);
	}
	return problems;
}

function copyTrackedFiles(to) {
	// Tracked and staged files only: owner data is never tracked, so it is never copied.
	const files = execFileSync("git", ["ls-files", "-z"], {
		cwd: root,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	})
		.split("\0")
		.filter(Boolean);
	for (const file of files) {
		if (!existsSync(join(root, file))) continue; // deleted in the working tree
		mkdirSync(dirname(join(to, file)), { recursive: true });
		cpSync(join(root, file), join(to, file));
	}
	symlinkSync(join(root, "node_modules"), join(to, "node_modules"), "dir");
	return files.length;
}

function runTests(copy, testFiles) {
	const out = join(copy, "mutants-report.json");
	rmSync(out, { force: true });
	const relative = testFiles.map((t) => t.replace(/^server\//, ""));
	const run = spawnSync(
		process.execPath,
		[
			join(root, "node_modules/vitest/vitest.mjs"),
			"run",
			"--root",
			"server",
			"--reporter=json",
			// Coverage thresholds are for the whole suite. One file alone would miss them.
			"--coverage.enabled=false",
			`--outputFile=${out}`,
			...relative,
		],
		{ cwd: copy, encoding: "utf8", timeout: RUN_TIMEOUT_MS, env: { ...process.env, CI: "1" } },
	);
	if (!existsSync(out))
		return {
			testResults: [],
			note: (run.stderr || run.stdout || String(run.error ?? "")).split("\n")[0],
		};
	return JSON.parse(readFileSync(out, "utf8"));
}

function main() {
	const problems = only ? [] : listProblems(faults);
	if (problems.length > 0) {
		for (const p of problems) console.error(`LIST     ${p}`);
		return 1;
	}
	const chosen = faults.filter((f) => !only || f.name.includes(only));
	if (chosen.length === 0) {
		console.error(`no fault name contains "${only}"`);
		return 1;
	}
	const copy = mkdtempSync(join(tmpdir(), "mutants-"));
	const started = Date.now();
	let bad = 0;
	try {
		const copied = copyTrackedFiles(copy);
		console.info(`copy     ${copied} tracked files`);

		// Without a fault every named test file has to be green. The same function decides this and "caught",
		// so a runner that calls everything caught fails here.
		const testFiles = [...new Set(chosen.map((f) => f.test))];
		const clean = runTests(copy, testFiles);
		for (const test of testFiles) {
			const v = verdict(clean, test);
			if (v.kind !== "green") {
				console.error(
					`RED      ${test} fails without any fault: ${v.detail}${clean.note ? ` (${clean.note})` : ""}`,
				);
				bad++;
			}
		}
		if (bad > 0) return 1;
		console.info(`clean    ${testFiles.length} test files green without a fault`);

		for (const f of chosen) {
			const path = join(copy, f.file);
			let original;
			try {
				original = readFileSync(path, "utf8");
				writeFileSync(path, plant(original, f.find, f.replace));
			} catch (err) {
				console.error(
					`STALE    ${f.name}: ${f.file}: ${err.code === "ENOENT" ? "file not found" : err.message}`,
				);
				bad++;
				continue;
			}
			const v = verdict(runTests(copy, [f.test]), f.test);
			writeFileSync(path, original);
			if (v.kind === "red") {
				console.info(`caught   ${f.name}  <- ${f.test} (${v.failed} failed, first: ${v.detail})`);
			} else {
				console.error(
					`${v.kind === "green" ? "SURVIVED" : "BROKEN  "} ${f.name}: ${f.test} ${v.kind === "green" ? "stays green" : `did not run: ${v.detail}`}`,
				);
				bad++;
			}
		}
	} finally {
		rmSync(copy, { recursive: true, force: true });
	}
	const seconds = Math.round((Date.now() - started) / 1000);
	console.info(`${chosen.length - bad} of ${chosen.length} faults caught in ${seconds} s`);
	return bad === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
	process.exit(main());
