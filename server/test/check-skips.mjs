// Fails when the last test run left a test out. It reads the report that the run wrote, so it
// sees every way of not running a test: skip, skipIf, runIf, todo, a skip called inside the
// test, a focused test that hides its neighbours, and a test file the run never loaded.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../", import.meta.url));
const REPORT = join(SERVER, "coverage/test-report.json");

let report;
try {
	report = JSON.parse(readFileSync(REPORT, "utf8"));
} catch {
	process.stderr.write(`check:skips: no test report at ${REPORT}. Run the tests first.\n`);
	process.exit(1);
}

const problems = [];
for (const file of report.testResults) {
	for (const test of file.assertionResults) {
		if (test.status !== "passed" && test.status !== "failed") {
			problems.push(`${test.status}: ${relative(SERVER, file.name)} > ${test.fullName}`);
		}
	}
}
// The report counts a `describe.todo` but does not name it, so the source line has to.
if (report.numPendingTestSuites > 0) {
	problems.push(`${report.numPendingTestSuites} todo suite(s):`);
	for (const file of report.testResults) {
		readFileSync(file.name, "utf8")
			.split("\n")
			.forEach((line, index) => {
				if (/\b(describe|suite)\.todo\b/.test(line))
					problems.push(`  ${relative(SERVER, file.name)}:${index + 1}: ${line.trim()}`);
			});
	}
}

// Wider than the pattern of the runner on purpose. A search with the same pattern cannot see what
// the runner misses: a test file with another ending, or one that lies beside the source.
const SCRIPT = /\.[cm]?[jt]sx?$/;
const TEST_NAME = /\.(tests?|spec)\./;
// The import and not the bare word, which also stands in this file.
const TEST_IMPORT = /\b(from|import|require)\s*\(?\s*["'`]vitest["'`]/;
const onDisk = ["test", "src"]
	.flatMap((folder) =>
		readdirSync(join(SERVER, folder), { recursive: true }).map((name) => join(folder, name)),
	)
	.filter((name) => SCRIPT.test(name))
	.filter(
		(name) => TEST_NAME.test(name) || TEST_IMPORT.test(readFileSync(join(SERVER, name), "utf8")),
	);
const ran = new Set(report.testResults.map((file) => relative(SERVER, file.name)));
for (const name of onDisk) if (!ran.has(name)) problems.push(`not run: ${name}`);

if (problems.length > 0) {
	process.stderr.write(`check:skips: ${problems.length} problem(s)\n${problems.join("\n")}\n`);
	process.exit(1);
}
process.stdout.write(
	`check:skips: ${report.numTotalTests} tests in ${ran.size} files, none left out\n`,
);
