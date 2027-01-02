import { defineConfig } from "vitest/config";

// Floors are the measured value, rounded down, minus one point. Raise them when coverage rises.
// Never lower one to make a change pass: add the test.
// The order is that of the columns in the report.
const floor = (statements: number, branches: number, functions: number, lines: number) => ({
	statements,
	branches,
	functions,
	lines,
});

export default defineConfig({
	test: {
		include: ["test/**/*.test.ts"],
		environment: "node",
		setupFiles: ["./test/helpers/future_clock.mjs"],
		globalSetup: ["./test/helpers/temp_root.mjs"],
		// A focused test must fail the run everywhere, not only where CI is set.
		allowOnly: false,
		// A test that reaches no assertion proves nothing, so it fails.
		expect: { requireAssertions: true },
		reporters: ["default", "json"],
		outputFile: { json: "coverage/test-report.json" },
		coverage: {
			provider: "v8",
			reporter: ["text", "html", "lcov"],
			include: ["src/**/*.ts"],
			exclude: [
				// It runs in a process of its own, where nothing is measured: `start.test.ts` starts the
				// source and the smoke script starts the build.
				"src/index.ts",
				// A test is not source, and measured as source it stops the run at a floor before the
				// skip check can name it. No source can hide here: the skip check refuses each such name.
				"src/**/*.{test,tests,spec}.*",
			],
			thresholds: {
				...floor(97, 94, 98, 98),
				"src/adapters/**": floor(97, 85, 99, 97),
				"src/admin/**": floor(98, 95, 99, 99),
				"src/cli/**": floor(96, 93, 94, 96),
				"src/domain/**": floor(99, 99, 99, 99),
				"src/match/**": floor(96, 92, 97, 98),
				"src/mcp/**": floor(99, 95, 99, 99),
				"src/resources/**": floor(99, 99, 99, 99),
				"src/storage/**": floor(98, 97, 99, 99),
				"src/tools/**": floor(99, 93, 99, 99),
				"src/verification/**": floor(99, 99, 99, 99),
			},
		},
		testTimeout: 10000,
	},
});
