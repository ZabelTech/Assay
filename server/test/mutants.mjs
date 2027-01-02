import { execFileSync, spawn } from "node:child_process";
import {
	copyFileSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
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
const root = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));

export function plant(source, find, replace) {
	const at = source.indexOf(find);
	if (at === -1) throw new Error("search text does not occur");
	if (source.includes(find, at + 1)) throw new Error("search text occurs more than once");
	return source.slice(0, at) + replace + source.slice(at + find.length);
}

function listProblems(list) {
	const problems = [];
	const names = new Set();
	if (list.length < 24 || list.length > 30) {
		problems.push(`expected 24 to 30 faults, found ${list.length}`);
	}
	for (const [index, fault] of list.entries()) {
		const at = `fault ${index + 1} (${fault.name ?? "no name"})`;
		for (const key of ["name", "area", "file", "find", "replace", "test"]) {
			if (typeof fault[key] !== "string" || (key !== "replace" && fault[key] === "")) {
				problems.push(`${at}: field ${key} is missing`);
			}
		}
		if (names.has(fault.name)) problems.push(`${at}: name is used twice`);
		names.add(fault.name);
		if (!AREAS.includes(fault.area)) problems.push(`${at}: unknown area`);
		if (fault.find === fault.replace) problems.push(`${at}: replacement equals the search text`);
		if (!/^server\/test\/.+\.test\.ts$/.test(fault.test)) {
			problems.push(`${at}: expected one server test file`);
		}
	}
	for (const area of AREAS) {
		const count = list.filter((fault) => fault.area === area).length;
		if (count < MIN_PER_AREA) {
			problems.push(`area "${area}" has ${count} faults, at least ${MIN_PER_AREA} are required`);
		}
	}
	return problems;
}

function copyTrackedFiles(to) {
	const files = execFileSync("git", ["ls-files", "--cached", "--deduplicate", "-z"], {
		cwd: root,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	}).split("\0");
	const copied = new Set();
	for (const file of files) {
		if (
			!file ||
			/^(?:data|\.local)\/|(?:^|\/)\.env(?:\.|$)|\.(?:env|db(?:-wal|-shm|-journal)?)$/.test(file)
		) {
			continue;
		}
		const source = join(root, file);
		const info = lstatSync(source, { throwIfNoEntry: false });
		if (!info) continue;
		if (!info.isFile() || realpathSync(source) !== source) {
			throw new Error(`${file}: expected a regular tracked file`);
		}
		const target = join(to, file);
		mkdirSync(dirname(target), { recursive: true });
		copyFileSync(source, target);
		copied.add(file);
	}
	symlinkSync(join(root, "node_modules"), join(to, "node_modules"), "dir");
	return copied;
}

// The test runner and its workers belong to one process group on POSIX. Kill the whole
// group before deleting the checkout so an interrupted worker cannot keep using it.
function stop(child) {
	if (!child.pid) return;
	try {
		if (process.platform === "win32") child.kill("SIGKILL");
		else process.kill(-child.pid, "SIGKILL");
	} catch (error) {
		if (error.code !== "ESRCH") throw error;
	}
}

async function runTests(copy, testFiles, signal) {
	signal.throwIfAborted();
	const reportFile = join(copy, "mutants-report.json");
	rmSync(reportFile, { force: true });
	const tmp = join(copy, "tmp");
	mkdirSync(tmp, { recursive: true });
	const child = spawn(
		process.execPath,
		[
			join(root, "node_modules/vitest/vitest.mjs"),
			"run",
			"--root",
			"server",
			"--reporter=json",
			"--coverage.enabled=false",
			`--outputFile=${reportFile}`,
			...testFiles.map((test) => test.replace(/^server\//, "")),
		],
		{
			cwd: copy,
			env: { ...process.env, CI: "1", TMPDIR: tmp, TMP: tmp, TEMP: tmp },
			detached: process.platform !== "win32",
			stdio: ["ignore", "pipe", "pipe"],
		},
	);
	let diagnostic = "";
	const record = (chunk) => {
		if (diagnostic.length < 4096) diagnostic += String(chunk).slice(0, 4096 - diagnostic.length);
	};
	child.stdout.on("data", record);
	child.stderr.on("data", record);

	const interrupted = () => stop(child);
	signal.addEventListener("abort", interrupted, { once: true });
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		stop(child);
	}, RUN_TIMEOUT_MS);
	const outcome = await new Promise((done) => {
		let error;
		child.once("error", (err) => {
			error = err;
		});
		child.once("close", (code, endedBy) => done({ code, endedBy, error }));
	}).finally(() => {
		clearTimeout(timer);
		signal.removeEventListener("abort", interrupted);
	});
	signal.throwIfAborted();
	if (timedOut) return { error: `Vitest timed out after ${RUN_TIMEOUT_MS} ms` };
	if (outcome.error) return { error: outcome.error.message };
	if (outcome.endedBy) return { error: `Vitest ended on ${outcome.endedBy}` };
	if (outcome.code !== 0 && outcome.code !== 1) {
		return { error: `Vitest exited with code ${outcome.code}` };
	}
	try {
		const report = JSON.parse(readFileSync(reportFile, "utf8"));
		return { report, code: outcome.code };
	} catch {
		return { error: diagnostic.split("\n").find((line) => line.trim()) ?? "no Vitest report" };
	}
}

export function verdict(run, testFile) {
	if (run.error) return { kind: "broken", detail: run.error };
	const file = run.report?.testResults?.find((result) => result.name === testFile);
	const cases = file?.assertionResults ?? [];
	if (cases.length === 0) {
		return { kind: "broken", detail: file?.message?.split("\n")[0] || "no test case ran" };
	}
	if (cases.some(({ status }) => status !== "passed" && status !== "failed")) {
		return { kind: "broken", detail: "a test case did not run" };
	}
	const failed = cases.filter(({ status }) => status === "failed");
	if (run.code === 1 && failed.length > 0) {
		return { kind: "red", detail: failed[0].fullName, failed: failed.length };
	}
	if (failed.length === 0 && file.status === "passed") {
		return { kind: "green", detail: `${cases.length} passed` };
	}
	return { kind: "broken", detail: file.message?.split("\n")[0] || "test file did not finish" };
}

async function main(signal) {
	const problems = listProblems(faults);
	if (problems.length > 0) {
		for (const problem of problems) console.error(`LIST     ${problem}`);
		return 1;
	}

	const filter = process.argv[2];
	const chosen = faults.filter(({ name }) => !filter || name.includes(filter));
	if (chosen.length === 0) {
		console.error(`no fault name contains "${filter}"`);
		return 1;
	}

	const copy = mkdtempSync(join(tmpdir(), "mutants-"));
	const started = performance.now();
	try {
		const copied = copyTrackedFiles(copy);
		console.info(`copy     ${copied.size} tracked or staged files`);

		const prepared = [];
		for (const fault of chosen) {
			for (const file of [fault.file, fault.test]) {
				if (!copied.has(file)) {
					console.error(`MISSING  ${fault.name}: ${file}. Stage new files before running mutants.`);
					return 1;
				}
			}
			const path = join(copy, fault.file);
			const original = readFileSync(path, "utf8");
			try {
				prepared.push({
					fault,
					path,
					original,
					changed: plant(original, fault.find, fault.replace),
				});
			} catch (error) {
				console.error(`STALE    ${fault.name}: ${fault.file}: ${error.message}`);
			}
		}
		if (prepared.length !== chosen.length) return 1;

		const tests = [...new Set(chosen.map(({ test }) => test))];
		const clean = await runTests(copy, tests, signal);
		for (const test of tests) {
			const result = verdict(clean, join(copy, test));
			if (result.kind !== "green") {
				console.error(`RED      ${test} fails without any fault: ${result.detail}`);
				return 1;
			}
		}
		if (clean.code !== 0) {
			console.error("BROKEN   the clean run ended unsuccessfully outside the named test cases");
			return 1;
		}
		console.info(`clean    ${tests.length} test files green without a fault`);

		let caught = 0;
		for (const { fault, path, original, changed } of prepared) {
			const before = performance.now();
			let run;
			try {
				writeFileSync(path, changed);
				run = await runTests(copy, [fault.test], signal);
			} finally {
				writeFileSync(path, original);
			}
			const result = verdict(run, join(copy, fault.test));
			const seconds = ((performance.now() - before) / 1000).toFixed(2);
			if (result.kind === "red") {
				caught++;
				console.info(
					`caught   ${fault.name} <- ${fault.test} (${seconds} s, first: ${result.detail})`,
				);
			} else {
				const status = result.kind === "green" && run.code === 0 ? "SURVIVED" : "BROKEN";
				console.error(`${status}  ${fault.name}: ${fault.test} (${seconds} s): ${result.detail}`);
			}
		}
		console.info(
			`${caught} of ${chosen.length} faults caught in ${Math.round((performance.now() - started) / 1000)} s`,
		);
		return caught === chosen.length ? 0 : 1;
	} finally {
		rmSync(copy, { recursive: true, force: true });
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const controller = new AbortController();
	const interrupt = (signal) => controller.abort(new Error(`Interrupted by ${signal}`));
	process.on("SIGINT", interrupt);
	process.on("SIGTERM", interrupt);
	try {
		process.exitCode = await main(controller.signal);
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	} finally {
		process.off("SIGINT", interrupt);
		process.off("SIGTERM", interrupt);
	}
}
