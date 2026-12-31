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
				...floor(94, 86, 92),
				"src/adapters/**": floor(90, 85, 88),
				"src/admin/**": floor(93, 82, 99),
				"src/cli/**": floor(77, 63, 59),
				"src/domain/**": floor(95, 99, 89),
				"src/match/**": floor(96, 89, 95),
				"src/mcp/**": floor(95, 86, 90),
				"src/resources/**": floor(99, 99, 99),
				"src/storage/**": floor(95, 94, 95),
				"src/tools/**": floor(95, 81, 99),
				"src/verification/**": floor(95, 70, 99),
			},
		},
		testTimeout: 10000,
	},
});
