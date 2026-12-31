import { defineConfig } from "vitest/config";

// Floors are the measured value, rounded down, minus one point. Raise them when coverage rises.
// Never lower one to make a change pass: add the test.
const floor = (lines: number, branches: number, functions: number) => ({
	lines,
	statements: lines,
	branches,
	functions,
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
			exclude: ["src/index.ts"],
			thresholds: {
				...floor(93, 84, 91),
				"src/adapters/**": floor(90, 85, 85),
				"src/admin/**": floor(92, 77, 99),
				"src/cli/**": floor(77, 63, 59),
				"src/domain/**": floor(95, 99, 84),
				"src/match/**": floor(96, 88, 96),
				"src/mcp/**": floor(95, 85, 90),
				"src/resources/**": floor(94, 80, 99),
				"src/storage/**": floor(95, 94, 94),
				"src/tools/**": floor(95, 81, 99),
				"src/verification/**": floor(95, 63, 99),
			},
		},
		testTimeout: 10000,
	},
});
