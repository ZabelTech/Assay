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
				...floor(94, 88, 95, 95),
				"src/adapters/**": floor(95, 81, 96, 96),
				"src/admin/**": floor(96, 91, 99, 96),
				"src/cli/**": floor(75, 72, 72, 82),
				"src/domain/**": floor(98, 99, 96, 98),
				"src/match/**": floor(93, 87, 91, 95),
				"src/mcp/**": floor(94, 86, 94, 93),
				"src/resources/**": floor(99, 99, 99, 99),
				"src/storage/**": floor(98, 97, 99, 99),
				"src/tools/**": floor(94, 79, 99, 94),
				"src/verification/**": floor(92, 86, 99, 99),
			},
		},
		testTimeout: 10000,
	},
});
