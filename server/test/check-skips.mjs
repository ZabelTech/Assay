// Fails when the last test run left a test out. It reads the report that the run wrote, so it
// sees every way of not running a test: skip, skipIf, runIf, todo, a skip called inside the
// test, a focused test that hides its neighbours, and a test file the run never loaded.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REPORT = join(ROOT, "server/coverage/test-report.json");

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
			problems.push(`${test.status}: ${relative(ROOT, file.name)} > ${test.fullName}`);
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
					problems.push(`  ${relative(ROOT, file.name)}:${index + 1}: ${line.trim()}`);
			});
	}
}

// Every file of the repository, because a search in chosen folders or for chosen endings cannot see
// a test that lies elsewhere or has another ending. Git knows which files belong to it, also the new
// ones. Only `specs/` is left out: plans live there, and no code.
let listed;
try {
	listed = execFileSync(
		"git",
		["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ".", ":!specs/"],
		{ cwd: ROOT, encoding: "utf8" },
	)
		.split("\0")
		.filter(Boolean);
} catch (error) {
	process.stderr.write(`check:skips: Git could not list the files. ${error.message}\n`);
	process.exit(1);
}
if (listed.length === 0) {
	process.stderr.write("check:skips: Git lists no file, so no test file can be looked for.\n");
	process.exit(1);
}

const TEST_NAME = /\.(tests?|spec)\./;
// The import and not the bare word, which also stands in this file.
const TEST_IMPORT = /\b(from|import|require)\s*\(?\s*["'`]vitest["'`]/;
const testFiles = listed
	// Git also lists a tracked file that was deleted, and a link to a folder.
	.filter((name) => statSync(join(ROOT, name), { throwIfNoEntry: false })?.isFile())
	.filter(
		(name) =>
			TEST_NAME.test(name) ||
			// A document may show an import, so only its name counts.
			(!name.endsWith(".md") && TEST_IMPORT.test(readFileSync(join(ROOT, name), "utf8"))),
	);
const ran = new Set(report.testResults.map((file) => relative(ROOT, file.name)));
for (const name of testFiles) if (!ran.has(name)) problems.push(`not run: ${name}`);

if (problems.length > 0) {
	process.stderr.write(`check:skips: ${problems.length} problem(s)\n${problems.join("\n")}\n`);
	process.exit(1);
}
process.stdout.write(
	`check:skips: ${report.numTotalTests} tests in ${ran.size} files, none left out\n`,
);
