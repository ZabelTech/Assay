// The gates are files that nothing else reads together: the workflow, the ruleset record, the
// Node version in four places, the ignore files. Each test here names the drift it stops.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const lines = (path: string) =>
	read(path)
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "" && !line.startsWith("#"));

// The workflow without its comment lines: a step that is commented out must not count.
const workflow = read(".github/workflows/ci.yml")
	.split("\n")
	.filter((line) => !line.trim().startsWith("#"))
	.join("\n");
// The two parts of the workflow: what starts it, and the jobs.
const triggers = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\njobs:"));
const jobs = workflow.slice(workflow.indexOf("\njobs:"));
// Text of one job: from its id at two spaces of indent to the next id at the same indent.
const job = (id: string) => {
	const match = new RegExp(`\\n  ${id}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`).exec(jobs);
	if (!match?.[1]) throw new Error(`job ${id} not found in ci.yml`);
	return match[1];
};
const jobIds = [...jobs.matchAll(/\n {2}([a-z-]+):\n {4}/g)].flatMap((m) => (m[1] ? [m[1]] : []));
// The lines of one job as a step list reads: trimmed, without the list dash.
const stepLines = (id: string) =>
	job(id)
		.split("\n")
		.map((line) => line.trim().replace(/^- /, ""));

describe("one Node version", () => {
	// WHY: the version was written by hand in four places, and they have disagreed before.
	const major = read(".nvmrc").trim();

	it("names a major version in .nvmrc", () => {
		expect(major).toMatch(/^\d+$/);
	});

	it("is what both image stages are built from", () => {
		const from = [...read("Dockerfile").matchAll(/^FROM node:(\d+)/gm)].map((m) => m[1]);
		expect(from).toEqual([major, major]);
	});

	it("is the only version package.json accepts", () => {
		expect(JSON.parse(read("package.json")).engines.node).toBe(`${major}.x`);
	});

	it("is read by every job that sets up Node, and no job names a version of its own", () => {
		expect(workflow).not.toMatch(/node-version:/);
		const setups = workflow.match(/actions\/setup-node@/g) ?? [];
		const fromFile = workflow.match(/node-version-file: \.nvmrc/g) ?? [];
		expect(setups.length).toBeGreaterThan(0);
		expect(fromFile.length).toBe(setups.length);
	});
});

describe("the workflow", () => {
	it("runs for every pushed commit and for pull requests", () => {
		// WHY: with push limited to main, a branch without a pull request was never built or
		// tested, and such a branch was deployed. No line may stand below either trigger: branches,
		// paths and tags all narrow it.
		expect(triggers).toMatch(/\n {2}push:\n(?! {3})/);
		expect(triggers).toMatch(/\n {2}pull_request:\n(?! {3})/);
	});

	it("also runs once a week, so a new advisory shows when nobody pushes", () => {
		expect(triggers).toMatch(/\n {2}schedule:\n {4}- cron: /);
	});

	it("runs the verify command, so CI and a developer run the same gates", () => {
		expect(stepLines("test")).toContain("run: npm run verify");
	});

	it("gives every job a time limit and lets no step fail quietly", () => {
		for (const id of jobIds) expect(job(id), id).toMatch(/\n {4}timeout-minutes: \d+\n/);
		expect(workflow).not.toMatch(/continue-on-error/);
		expect(workflow).not.toMatch(/\|\| true/);
	});

	it("starts the image before it pushes it, and pushes from main only", () => {
		const docker = job("docker");
		expect(docker).toMatch(/\n {4}needs: test\n/);
		expect(docker.indexOf("docker run")).toBeGreaterThan(-1);
		expect(docker.indexOf("smoke.mjs")).toBeGreaterThan(docker.indexOf("docker run"));
		expect(docker).not.toContain("push: true");
		expect(docker.indexOf("docker push")).toBeGreaterThan(docker.indexOf("smoke.mjs"));
		const pushStep = docker.slice(docker.lastIndexOf("- name:", docker.indexOf("docker push")));
		expect(pushStep).toContain("github.event_name == 'push' && github.ref == 'refs/heads/main'");
	});

	it("gives write access to packages to the docker job only", () => {
		expect(workflow.match(/packages: write/g)).toHaveLength(1);
		expect(job("docker")).toContain("packages: write");
		expect(workflow).toMatch(/\npermissions:\n {2}contents: read\n/);
	});

	it("checks advisories in what the image installs", () => {
		expect(stepLines("audit")).toContain("run: npm audit --omit=dev --audit-level=high");
	});
});

describe("the ruleset record", () => {
	// GitHub does not read this file. The owner applies it, and this test keeps it in step with
	// the workflow: a renamed job would otherwise block every merge, or guard nothing.
	const ruleset = JSON.parse(read(".github/rulesets/main.json"));
	const rule = (type: string) => ruleset.rules.find((r: { type: string }) => r.type === type);

	it("requires exactly the checks test and docker, on the merged result", () => {
		const checks = rule("required_status_checks").parameters;
		const contexts = checks.required_status_checks.map((c: { context: string }) => c.context);
		expect(contexts.sort()).toEqual(["docker", "test"]);
		for (const context of contexts) expect(job(context)).toContain(`name: ${context}\n`);
		expect(checks.strict_required_status_checks_policy).toBe(true);
	});

	it("is active for the default branch, exempts nobody and asks for a pull request", () => {
		expect(ruleset.enforcement).toBe("active");
		expect(ruleset.bypass_actors).toEqual([]);
		expect(ruleset.conditions.ref_name.include).toEqual(["~DEFAULT_BRANCH"]);
		expect(ruleset.rules.map((r: { type: string }) => r.type).sort()).toEqual([
			"deletion",
			"non_fast_forward",
			"pull_request",
			"required_status_checks",
		]);
	});
});

describe("local data stays local", () => {
	// WHY: the repository is public and the image is built from the working tree.
	it.each([".gitignore", ".dockerignore"])(
		"%s names the database side files and .local",
		(file) => {
			const entries = lines(file).map((entry) => entry.replace(/\/$/, ""));
			for (const entry of ["*.db", "*.db-wal", "*.db-shm", ".local", ".env", "*.env"]) {
				expect(entries, entry).toContain(entry);
			}
		},
	);
});

describe("the update bot", () => {
	it("watches npm, the workflow actions and the base image", () => {
		const ecosystems = [...read(".github/dependabot.yml").matchAll(/package-ecosystem: (\S+)/g)];
		expect(ecosystems.map((m) => m[1]).sort()).toEqual(["docker", "github-actions", "npm"]);
	});
});

describe("the verify command", () => {
	// WHY: CI runs one script. A step that leaves the script leaves CI too, and nothing else would
	// say so: every other gate would still pass.
	const scripts = JSON.parse(read("package.json")).scripts;
	// Every script file of the tests and the source.
	const code = ["test", "src"].flatMap((folder) =>
		readdirSync(new URL(`../../${folder}/`, import.meta.url), { recursive: true })
			.map((name) => `server/${folder}/${name}`)
			.filter((name) => /\.[cm]?[jt]sx?$/.test(name)),
	);

	it("runs the six gates in order and stops at the first failure", () => {
		expect(scripts.verify.split(" && ")).toEqual([
			"npm run lint",
			"npm run typecheck",
			"npm run build",
			"npm run test:coverage",
			"npm run check:skips",
			"npm run smoke",
		]);
	});

	it("keeps each gate strict", () => {
		expect(scripts.lint).toBe("biome ci --error-on-warnings .");
		expect(scripts.typecheck).toBe("tsc --noEmit -p tsconfig.json");
		expect(scripts.build).toBe("tsc -p server/tsconfig.json");
		expect(scripts["test:coverage"]).toBe("vitest run --root server --coverage");
		expect(scripts["check:skips"]).toBe("node server/test/check-skips.mjs");
		expect(scripts.smoke).toBe("node server/test/smoke.mjs");
	});

	it("keeps the test runner strict", () => {
		// WHY: these settings refuse a focused test, a test that asserts nothing, and a source file
		// that nobody measures. Compared as a whole, without comments and floors: a setting that is
		// added, such as a retry, also lets a run stay green and say less.
		const config = lines("server/vitest.config.ts").filter((line) => !line.startsWith("//"));
		const settings = config
			.slice(config.findIndex((line) => line.startsWith("export default")))
			.filter((line) => !line.includes("floor("));
		expect(settings).toEqual([
			"export default defineConfig({",
			"test: {",
			'include: ["test/**/*.test.ts"],',
			'environment: "node",',
			'setupFiles: ["./test/helpers/future_clock.mjs"],',
			'globalSetup: ["./test/helpers/temp_root.mjs"],',
			"allowOnly: false,",
			"expect: { requireAssertions: true },",
			'reporters: ["default", "json"],',
			'outputFile: { json: "coverage/test-report.json" },',
			"coverage: {",
			'provider: "v8",',
			'reporter: ["text", "html", "lcov"],',
			'include: ["src/**/*.ts"],',
			"exclude: [",
			'"src/index.ts",',
			'"src/**/*.{test,tests,spec}.*",',
			"],",
			"thresholds: {",
			"},",
			"},",
			"testTimeout: 10000,",
			"},",
			"});",
		]);
	});

	it("lets no test ask for a retry or for its own failure", () => {
		// WHY: a test that is repeated until it passes hides a fault that comes and goes, and a test
		// that is marked as failing is green because the behaviour it names is broken.
		// An option of a test or a call on it. The pattern does not match its own text.
		const asks = /(?:^|[{,.])\s*(?:retry|fails)\s*[:,}(.]/;
		for (const word of ["retry", "fails"]) {
			expect(asks.test(`it("x", { ${word}: 2 }, () => {`), word).toBe(true);
			expect(asks.test(`it.${word}("x", () => {`), word).toBe(true);
		}
		expect(code).toContain("server/test/unit/gates.test.ts");
		const found = code.flatMap((name) =>
			lines(name)
				.filter((line) => asks.test(line))
				.map((line) => `${name}: ${line}`),
		);
		expect(found).toEqual([]);
	});

	it("lets no test run over an empty list", () => {
		// WHY: such a test runs no case and passes, and the report does not name it. `for` is the
		// second spelling of `each`. The pattern does not match its own text.
		const empty = /\.(?:each|for)\s*(?:<[^(]*>)?\s*\(\s*\[\s*\]/;
		for (const word of ["each", "for"]) {
			expect(empty.test(`it.${word}([])("x", () => {`), word).toBe(true);
			expect(empty.test(`describe.${word}<string>([\n])("x", () => {`), word).toBe(true);
			expect(empty.test(`test.${word}([[]])("x", () => {`), word).toBe(false);
		}
		expect(code).toContain("server/test/unit/gates.test.ts");
		// Without the comment lines: a list whose cases are all commented out is empty too.
		const found = code.filter((name) =>
			empty.test(
				lines(name)
					.filter((line) => !line.startsWith("//"))
					.join("\n"),
			),
		);
		expect(found).toEqual([]);
	});

	it("keeps the type checker strict", () => {
		// WHY: one switch turns a rule off in every file at once. All switches are compared, because
		// a new one can take back a part of `strict`.
		const { compilerOptions, include, exclude } = JSON.parse(read("server/tsconfig.json"));
		const switches = Object.entries(compilerOptions).filter(([, on]) => typeof on === "boolean");
		expect(Object.fromEntries(switches)).toEqual({
			strict: true,
			noUncheckedIndexedAccess: true,
			noImplicitOverride: true,
			esModuleInterop: true,
			forceConsistentCasingInFileNames: true,
			resolveJsonModule: true,
			declaration: false,
			sourceMap: true,
			skipLibCheck: true,
		});
		expect(include).toEqual(["src/**/*"]);
		expect(exclude).toEqual(["dist", "test", "node_modules"]);
	});

	it("type-checks the source and every test", () => {
		// WHY: the build leaves the tests out, so a folder that is excluded here is checked nowhere.
		// Compared as a whole: an option here also overrides the one it inherits.
		expect(JSON.parse(read("tsconfig.json"))).toEqual({
			extends: "./server/tsconfig.json",
			compilerOptions: { rootDir: ".", outDir: "./server/dist", noEmit: true },
			include: ["server/src/**/*", "server/test/**/*"],
			exclude: ["node_modules", "server/dist"],
		});
	});

	it("hides no tracked file from the linter", () => {
		// WHY: the linter skips what .gitignore names, also when Git tracks the file. Git is asked,
		// because only it knows which files a pattern hits.
		const git = (...args: string[]) =>
			execFileSync("git", ["ls-files", ...args], {
				cwd: new URL("../../../", import.meta.url),
				encoding: "utf8",
			})
				.split("\n")
				.filter(Boolean);
		expect(git()).toContain("web/app.js");
		expect(git("--cached", "--ignored", "--exclude-per-directory=.gitignore")).toEqual([]);
	});

	it("keeps a coverage floor for the whole tree and for every source directory", () => {
		// WHY: a directory without a floor of its own can lose all its tests while the rest of the
		// tree hides it in the average.
		const config = lines("server/vitest.config.ts");
		expect(config.some((line) => /^\.\.\.floor\(\d+, \d+, \d+, \d+\),$/.test(line))).toBe(true);
		const withFloor = config.flatMap(
			(line) => /^"src\/([^/]+)\/\*\*": floor\(\d+, \d+, \d+, \d+\),$/.exec(line)?.[1] ?? [],
		);
		const directories = readdirSync(new URL("../../src/", import.meta.url), { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name);
		expect(withFloor.sort()).toEqual(directories.sort());
	});

	it("starts the server with source maps, so that a logged fault names the source line", () => {
		expect(scripts.start).toBe("node --enable-source-maps server/dist/index.js");
	});
});

describe("no job or step is switched off", () => {
	// WHY: a skipped job counts as a passed required check.
	const conditions = (id: string) => stepLines(id).filter((line) => line.startsWith("if:"));

	it("runs test and audit without a condition", () => {
		expect(conditions("test")).toEqual([]);
		expect(conditions("audit")).toEqual([]);
		expect(stepLines("test")).toContain("run: npm ci");
	});

	it("lets docker skip nothing but the log, the login and the push", () => {
		const onMain = "if: github.event_name == 'push' && github.ref == 'refs/heads/main'";
		expect(conditions("docker")).toEqual(["if: always()", onMain, onMain]);
		const conditional = job("docker")
			.split(/\n {6}- /)
			.filter((step) => /^ *if:/m.test(step))
			.map((step) => step.split("\n")[0]);
		expect(conditional).toEqual([
			"name: Container log",
			"name: Login to GHCR",
			"name: Push the image that was started (main only)",
		]);
	});

	it("lets a failed question to the image fail the job", () => {
		// WHY: the step must be the bare command. An added `|| echo` keeps the text and loses the gate.
		expect(stepLines("docker")).toContain("node server/test/smoke.mjs --url http://127.0.0.1:3000");
	});

	it("asks the image for a ban that the command line tool wrote", () => {
		// WHY: nothing else reads the database of the image with the command line tool. Without this
		// line an image whose tool finds no ban, or another database, is pushed. Compared as a whole
		// line, because an added `|| echo` would keep the text and lose the gate.
		expect(stepLines("docker")).toContain(
			"docker exec assay-ci cairn ban list | grep --fixed-strings 203.0.113.9",
		);
	});
});
