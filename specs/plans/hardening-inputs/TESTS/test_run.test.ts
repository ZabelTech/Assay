// The two switches of the test run itself. If one of them stops working, the run it guards
// would stay green for the wrong reason.
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";

const DAY_MS = 86_400_000;
const days = Number(process.env.FUTURE_DAYS ?? "0");
// performance.timeOrigin + performance.now() is the real time: the shift does not touch it.
const shiftOf = (now: number) => now - (performance.timeOrigin + performance.now());

describe("the test run", () => {
	it("runs FUTURE_DAYS days ahead, in the test and in a child process it starts", () => {
		// WHY: `npm run test:future` proves that no test depends on today's date. Without the shift
		// that command would pass and prove nothing.
		expect(Math.abs(shiftOf(Date.now()) - days * DAY_MS)).toBeLessThan(60_000);
		expect(Math.abs(shiftOf(new Date().getTime()) - days * DAY_MS)).toBeLessThan(60_000);
		const child = Number(
			execFileSync(process.execPath, ["-e", "console.log(Date.now())"], { encoding: "utf8" }),
		);
		expect(Math.abs(child - Date.now())).toBeLessThan(60_000);
	});

	it("keeps what tests write to the temporary folder inside the run's own directory", () => {
		// WHY: that directory is removed when the run ends. A test that writes elsewhere leaves litter
		// on every machine that runs the suite.
		expect(basename(tmpdir())).toMatch(/^assay-test-run-/);
	});
});

// The globalSetup file that the second case guards, as it ran in the planning session
// (server/test/helpers/temp_root.mjs, named in server/vitest.config.ts under test.globalSetup):
//
//   import { mkdtempSync, rmSync } from "node:fs";
//   import { tmpdir } from "node:os";
//   import { join } from "node:path";
//
//   export default function setup() {
//   	const root = mkdtempSync(join(tmpdir(), "assay-test-run-"));
//   	for (const name of ["TMPDIR", "TMP", "TEMP"]) process.env[name] = root;
//   	return () => rmSync(root, { recursive: true, force: true });
//   }
//
// It runs in the main process before the workers start, so workers and their children inherit the
// three variables. Measured in an empty temporary folder: one run of the suite after the scope cut
// leaves 1 directory behind without it (prefix assay-cli-) and 0 with it. Node keeps its own
// compile cache in the outer folder; that is one fixed name and does not grow.
