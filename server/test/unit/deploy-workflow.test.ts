// The one workflow that can change the running server. It may only prepare: the owner approves each
// deployment in a GitHub environment, and what runs afterwards is the image that CI tested.
// WHY a test: the file is read by GitHub alone. A tag in place of the digest, a second trigger or a
// missing environment would look like an ordinary edit and would show only on the live server.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const WORKFLOWS = fileURLToPath(new URL("../../../.github/workflows/", import.meta.url));
const read = (name: string) => readFileSync(join(WORKFLOWS, name), "utf8");
// Without comment lines: a line that is commented out must not count.
const withoutComments = (text: string) =>
	text
		.split("\n")
		.filter((line) => !line.trim().startsWith("#"))
		.join("\n");
const ci = withoutComments(read("ci.yml"));
const rawWorkflow = read("deploy.yml");
const workflow = withoutComments(rawWorkflow);
const between = (text: string, start: string, end: string) => {
	const from = text.indexOf(start);
	if (from < 0) throw new Error(`${start} not found in deploy.yml`);
	const to = text.indexOf(end, from + start.length);
	return text.slice(from, to < 0 ? undefined : to);
};
const prepare = between(workflow, "\n  prepare:\n", "\n  deploy:\n");
const deploy = between(workflow, "\n  deploy:\n", "\n  no-further-job:\n");
const linesOf = (text: string) =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");
const DEPLOY = "Deploy the image by its digest";
const HEALTH = "See that the server reports this commit";
const stepBody = (job: string, name: string) => between(job, `- name: ${name}\n`, "\n      - ");
// The script of a named step as GitHub hands it to the shell.
const script = (name: string) => {
	const job = prepare.includes(`- name: ${name}\n`) ? prepare : deploy;
	return (stepBody(job, name).split("run: |\n")[1] ?? "").replace(/^ {10}/gm, "");
};

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const DIGEST = `sha256:${"ab".repeat(32)}`;
const IMAGE = `ghcr.io/zabeltech/assay@${DIGEST}`;

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "deploy-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Runs a step with a stand-in for the one program it calls. The stand-in writes down its arguments.
function run(step: string, program: string, answer: string, env: Record<string, string> = {}) {
	writeFileSync(
		join(dir, program),
		`#!/bin/sh\nprintf '%s\\n' "$*" >> "${dir}/calls"\n${answer}\n`,
		{ mode: 0o755 },
	);
	const text = script(step);
	expect(text.length, `script of the step ${step}`).toBeGreaterThan(20);
	const result = spawnSync("bash", ["-e", "-c", text], {
		cwd: dir,
		encoding: "utf8",
		timeout: 10_000,
		env: {
			PATH: `${dir}:${process.env.PATH}`,
			COMMIT,
			GITHUB_OUTPUT: join(dir, "output"),
			GITHUB_STEP_SUMMARY: join(dir, "summary"),
			...env,
		},
	});
	const file = (name: string) =>
		existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "";
	return {
		status: result.status,
		calls: file("calls"),
		output: file("output"),
		summary: file("summary"),
	};
}

describe("what starts a deployment", () => {
	it("is a finished run of CI on main, and nothing else", () => {
		const name = /^name: (.+)$/m.exec(ci)?.[1];
		expect(linesOf(between(workflow, "\non:\n", "\npermissions:\n"))).toEqual([
			"on:",
			"workflow_run:",
			`workflows: [${name}]`,
			"branches: [main]",
			"types: [completed]",
		]);
	});

	it("is a green run for a push, never one for a pull request", () => {
		const conditions = linesOf(workflow).filter((line) => /^(- )?if:/.test(line));
		// One condition, on the first job. A condition on the second could start it without the first.
		expect(conditions).toEqual([
			"if: github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push'",
		]);
		expect(prepare).toContain(`\n    ${conditions[0]}\n`);
		expect(deploy).toContain("\n    needs: prepare\n");
	});
});

describe("the approval of the owner", () => {
	it("stands in front of the only job that holds the token", () => {
		expect(deploy).toContain("\n    environment: production\n");
		expect(workflow.match(/secrets\.\w+/g)).toEqual([
			"secrets.GITHUB_TOKEN",
			"secrets.FLY_API_TOKEN",
		]);
		const step = stepBody(deploy, DEPLOY);
		expect(step).toContain(
			"\n        env:\n          FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}\n",
		);
		expect(workflow.replace(step, "")).not.toContain("FLY_API_TOKEN");
	});

	it("cannot be passed by through another workflow", () => {
		const others = readdirSync(WORKFLOWS).filter((name) => name !== "deploy.yml");
		expect(others).toContain("ci.yml");
		for (const name of others) {
			expect(withoutComments(read(name)), name).not.toMatch(
				/FLY_API_TOKEN|flyctl|pull_request_target/,
			);
		}
	});

	it("comes after a summary that names image, commit and the backup to take first", () => {
		expect(prepare).toContain("- name: Say what to do before the approval\n");
		const { status, summary } = run("Say what to do before the approval", "none", "", {
			IMAGE,
		});
		expect(status).toBe(0);
		for (const text of [
			COMMIT,
			IMAGE,
			"cairn backup /tmp/",
			"fly ssh sftp get /tmp/",
			"rm /tmp/before-deploy.db",
			"Review deployments",
		]) {
			expect(summary).toContain(text);
		}
	});
});

describe("what is deployed", () => {
	const PUBLISH = "Confirm CI published the image from main";
	const READ = "Read the digest of the pushed image";

	it("is the digest of the image that CI pushed for this commit", () => {
		const env = { GITHUB_REPOSITORY: "example/assay", RUN_ID: "42", RUN_ATTEMPT: "2" };
		const published = run(PUBLISH, "gh", "echo success", env);
		expect(published.status).toBe(0);
		expect(published.calls).toContain("repos/example/assay/actions/runs/42/attempts/2/jobs");
		const publishStep = "Push the image that was started (main only)";
		expect(published.calls).toContain(`select(.name == "${publishStep}")`);
		expect(ci).toContain(
			`- name: ${publishStep}\n        if: github.event_name == 'push' && github.ref == 'refs/heads/main'\n`,
		);
		// A tag named main can look like a push to main in the upstream event, but skips this step.
		expect(run(PUBLISH, "gh", "echo skipped", env).status).toBe(1);
		expect(run(PUBLISH, "gh", "exit 1", env).status).toBe(1);
		expect(prepare.indexOf(PUBLISH)).toBeLessThan(prepare.indexOf(READ));

		const { status, calls, output } = run(READ, "docker", `echo ${DIGEST}`);
		expect(status).toBe(0);
		expect(output).toBe(`image=${IMAGE}\n`);
		// The name and the tag are the ones that CI pushes.
		expect(calls).toContain(`ghcr.io/zabeltech/assay:sha-${COMMIT}`);
		expect(ci).toContain("sha-${{ github.sha }}");
		expect(ci).toContain("docker push ghcr.io/zabeltech/assay:");
	});

	it("is nothing when the registry names no digest", () => {
		for (const answer of ["exit 1", "echo", "echo latest", "echo sha256:abc"]) {
			const { status, output } = run(READ, "docker", answer);
			expect(`${answer}: ${status}`).toBe(`${answer}: 1`);
			expect(output, answer).toBe("");
		}
	});

	it("reaches Fly as that digest, in one call", () => {
		expect(prepare).toContain("\n      image: ${{ steps.image.outputs.image }}\n");
		expect(deploy).toContain("\n      IMAGE: ${{ needs.prepare.outputs.image }}\n");
		expect(workflow.match(/fly(ctl)? deploy/g)).toHaveLength(1);
		const { status, calls } = run(DEPLOY, "flyctl", "", { IMAGE, FLY_API_TOKEN: "invented" });
		expect(status).toBe(0);
		expect(calls).toBe(`deploy --config fly.toml --image ${IMAGE} --ha=false\n`);
	});

	it("is nothing without the token of the environment", () => {
		// WHY: GitHub creates a missing environment by itself, without a reviewer. The token is only in
		// the one the owner made, so a deployment that nobody approved stops here.
		const { status, calls } = run(DEPLOY, "flyctl", "", { IMAGE, FLY_API_TOKEN: "" });
		expect(status).toBe(1);
		expect(calls).toBe("");
	});

	it("is never older than main", () => {
		const step = "Stop if main has moved on";
		expect(run(step, "git", `echo "${COMMIT}\trefs/heads/main"`).status).toBe(0);
		expect(run(step, "git", `echo "${"f".repeat(40)}\trefs/heads/main"`).status).toBe(1);
		expect(run(step, "git", "exit 1").status).toBe(1);
		expect(deploy.indexOf(step)).toBeLessThan(deploy.indexOf(DEPLOY));
	});
});

describe("how a deployment runs", () => {
	it("runs one at a time and succeeds only when the server reports the deployed commit", () => {
		expect(deploy).toContain(
			"\n    concurrency:\n      group: deploy-production\n      cancel-in-progress: false\n",
		);
		for (const job of [prepare, deploy]) expect(job).toMatch(/\n {4}timeout-minutes: \d+\n/);
		expect(workflow).not.toMatch(/continue-on-error/);

		expect(deploy.split("\n      - ").at(-1)).toContain(`name: ${HEALTH}\n`);
		writeFileSync(join(dir, "fly.toml"), 'app = "example-app"\n');
		writeFileSync(join(dir, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
		const healthy = run(HEALTH, "curl", `echo "ok 1.0.0+${COMMIT.slice(0, 12)}"`);
		expect(healthy.status).toBe(0);
		expect(healthy.calls).toContain("https://example-app.fly.dev/healthz");
		expect(run(HEALTH, "curl", 'echo "ok 1.0.0+ffffffffffff"').status).toBe(1);
		expect(run(HEALTH, "curl", "exit 0").status).toBe(1);
		expect(run(HEALTH, "curl", "exit 1").status).toBe(1);
	});

	it("pins the actions and Fly CLI and keeps expressions out of shell scripts", () => {
		// WHY: a tag can be moved to other code, and that code would run beside the token.
		const uses = linesOf(workflow).filter((line) => /^(- )?uses:/.test(line));
		expect(uses.length).toBeGreaterThan(0);
		for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40} # v?\d/);
		const setup = between(deploy, "uses: superfly/flyctl-actions/setup-flyctl@", "\n      - ");
		const version = /^ {10}version: (.+)$/m.exec(setup)?.[1];
		expect(version).toMatch(/^\d+\.\d+\.\d+$/);
		expect(workflow).not.toMatch(/<(?:version|commit)\b/);
		let inRun = false;
		for (const line of rawWorkflow.split("\n")) {
			if (!line.trim()) continue;
			if (!line.startsWith("          ")) inRun = /^ {6}(?:- | {2})run:/.test(line);
			if (inRun) expect(line).not.toContain("${{");
		}
	});
});
