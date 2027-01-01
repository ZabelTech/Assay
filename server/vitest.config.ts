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
			// It runs in a process of its own, where nothing is measured: `start.test.ts` starts the
			// source and the smoke script starts the build.
			exclude: ["src/index.ts"],
			thresholds: {
				...floor(91, 83, 91, 93),
				"src/adapters/**": floor(94, 80, 94, 95),
				"src/admin/**": floor(90, 80, 85, 94),
				"src/cli/**": floor(73, 70, 70, 80),
				"src/domain/**": floor(92, 90, 92, 92),
				"src/match/**": floor(93, 87, 91, 95),
				"src/mcp/**": floor(94, 84, 91, 93),
				"src/resources/**": floor(99, 99, 99, 99),
				"src/storage/**": floor(94, 92, 96, 94),
				"src/tools/**": floor(94, 79, 99, 94),
				"src/verification/**": floor(88, 77, 99, 94),
			},
		},
		testTimeout: 10000,
	},
});
