// Starts the built image the way a platform does and compares what it finds with what the image
// promises: no root, a volume that root owned becomes usable, the commit it was built from, a
// clean stop. Plain Node, no dependency. It needs docker.
//
//   node server/test/container-check.mjs --commit <40 hex>                 build, check, remove
//   node server/test/container-check.mjs --commit <40 hex> --dockerfile <path>   the same for another
//                                                                          Dockerfile
//   node server/test/container-check.mjs --commit <40 hex> --image <tag>   check an image that exists
//
// Prints `ok <name>` or `FAIL <name>: got ..., want ...` for every check. Exit code 1: a check
// failed or could not run. Exit code 2: docker does not answer.
import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const NAME = `assay-check-${randomBytes(6).toString("hex")}`;
const START_TIMEOUT_MS = 30_000;
const STOP_LIMIT_MS = 3_000;
const CALL_TIMEOUT_MS = 60_000;
const BUILD_TIMEOUT_MS = 15 * 60_000;
// The id of the user node in the base image. Written as a number: a name would also match a user
// node with another id, and then the files on an existing volume belong to somebody else.
const NODE_ID = "1000";

let failed = false;
let stoppedBy;

// A command that fails is a result like any other: the caller compares what it printed.
function docker(args, timeout = CALL_TIMEOUT_MS) {
	if (stoppedBy) throw new Error(`stopped by ${stoppedBy}`);
	return new Promise((done) => {
		execFile("docker", args, { cwd: ROOT, timeout, maxBuffer: 2 ** 26 }, (err, stdout, stderr) => {
			done({ code: err ? (err.code ?? err.signal) : 0, out: stdout.trim(), err: stderr.trim() });
		});
	});
}

// What a command printed. A failure is part of the text, so it never equals an expected value.
const printed = ({ code, out, err }) =>
	code === 0 ? out : [out, `exit ${code}`, err].filter(Boolean).join("\n");

function check(name, got, want) {
	if (got === want) {
		process.stdout.write(`ok ${name}\n`);
		return;
	}
	failed = true;
	process.stdout.write(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}\n`);
}

// Every container carries the label, so that the clean-up finds all of them.
const run = (...args) => docker(["run", "--rm", "--label", NAME, ...args]);
// A root shell on the volume, without the entry point that is being checked.
const onVolume = (image, script) =>
	run("--user", "0:0", "--entrypoint", "sh", "--volume", `${NAME}:/data`, image, "-c", script);

async function checkCommands(image) {
	const drop = 'id -u; id -g; id -G; touch "$HOME/probe" && echo home';
	check("drop", printed(await run(image, "sh", "-c", drop)), "1000\n1000\n1000\nhome");

	// A platform that forbids root starts the image like this, and nothing can change an owner then.
	const write = ["sh", "-c", "touch /data/probe && echo written"];
	check("data-dir", printed(await run("--user", "node", image, ...write)), "written");

	const git = await run(image, "sh", "-c", "command -v git || echo absent");
	check("git-absent", printed(git), "absent");

	const maps = await run(image, "node", "-p", "process.sourceMapsEnabled");
	check("source-maps", printed(maps), "true");

	const threshold = await run(image, "node", "-p", "process.env.MALLOC_MMAP_THRESHOLD_");
	check("allocator", printed(threshold), "131072");
}

const isRunning = async () =>
	printed(await docker(["inspect", "--format", "{{.State.Running}}", NAME]));

// The body of /healthz once it answers 200, or why it did not.
async function health() {
	const deadline = Date.now() + START_TIMEOUT_MS;
	let last = "no answer";
	while (Date.now() < deadline) {
		if ((await isRunning()) !== "true") {
			const { out, err } = await docker(["logs", "--tail", "5", NAME]);
			return { status: `container is not running: ${out}${err}`, body: "" };
		}
		const address = printed(await docker(["port", NAME, "3000/tcp"]));
		try {
			const res = await fetch(`http://${address}/healthz`, { signal: AbortSignal.timeout(2_000) });
			const body = await res.text();
			if (res.status === 200) return { status: 200, body };
			last = res.status;
		} catch {
			// not listening yet
		}
		await new Promise((r) => setTimeout(r, 200));
	}
	return { status: last, body: "" };
}

async function checkServer(image, version) {
	// Docker gives an empty named volume the owner that /data has in the image. The file keeps the
	// volume from being empty, so that the server meets /data as root left it.
	const prepared = await onVolume(image, "chown 0:0 /data && touch /data/from-root");
	const before = printed(await onVolume(image, "stat -c %u /data /data/from-root"));
	process.stdout.write(
		`owner ids on the volume before the start: ${before.split("\n").join(" ")}\n`,
	);

	const server = ["--name", NAME, "--label", NAME, "--publish", "127.0.0.1::3000"];
	const volume = ["--volume", `${NAME}:/data`];
	const settings = ["--env", "SUBJECT=smoke@example.com"];
	const started = await docker(["run", "--detach", ...server, ...volume, ...settings, image]);
	const { status, body } =
		started.code === 0 ? await health() : { status: printed(started), body: "" };
	check(
		"start",
		`prepared ${prepared.code}, owners ${before}, /healthz ${status}`,
		"prepared 0, owners 0\n0, /healthz 200",
	);

	const logs = await docker(["logs", NAME]);
	const logged = /, version (\S+)$/m.exec(logs.out)?.[1];
	check("version", `${body}, log ${logged}`, `ok ${version}, log ${version}`);

	const exec = (...args) => docker(["exec", NAME, ...args]);
	// The command line and not the name of the process: Node gives its main thread another name.
	const pid1 = await exec("sh", "-c", "tr '\\0' '\\n' < /proc/1/cmdline | head -n 1");
	const state = await exec("grep", "-E", "^(Uid|Gid|Groups):", "/proc/1/status");
	const ids = printed(state)
		.replace(/[^\S\n]+/g, " ")
		.replace(/ $/gm, "");
	const four = Array(4).fill(NODE_ID).join(" ");
	check("pid1", `${printed(pid1)}\n${ids}`, `node\nUid: ${four}\nGid: ${four}\nGroups: ${NODE_ID}`);

	const owners = await exec("stat", "-c", "%u", "/data", "/data/from-root");
	const cli = await docker([
		"exec",
		"--env",
		"DB_PATH=/data/probe.db",
		NAME,
		"cairn",
		"claim",
		"list",
	]);
	const probe = await exec("stat", "-c", "%u", "/data/probe.db");
	const others = await exec("sh", "-c", 'find /data ! -user node; echo "find $?"');
	check(
		"data-owner",
		[printed(owners), `cairn ${cli.code}`, printed(probe), printed(others)].join("\n"),
		[NODE_ID, NODE_ID, "cairn 0", NODE_ID, "find 0"].join("\n"),
	);

	// A container that had ended before would also be stopped at once.
	const running = await isRunning();
	const begin = Date.now();
	await docker(["stop", NAME]);
	const ms = Date.now() - begin;
	const exit = printed(await docker(["inspect", "--format", "{{.State.ExitCode}}", NAME]));
	const pace = ms <= STOP_LIMIT_MS ? "in time" : `after ${ms} ms`;
	check(
		"stop",
		`running ${running}, stopped ${pace}, exit ${exit}`,
		"running true, stopped in time, exit 0",
	);

	const files = printed(await onVolume(image, "ls -A /data")).split("\n");
	const database = files.filter((name) => name === "cairn.db" || name === "cairn.db-wal");
	check("wal", database.join(" "), "cairn.db");
}

// Does not go through docker(), which refuses to run after a signal.
function cleanUp(builtImage) {
	const quiet = {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "inherit"],
		timeout: CALL_TIMEOUT_MS,
	};
	const call = (...args) => execFileSync("docker", args, quiet);
	const containers = call("ps", "--all", "--quiet", "--filter", `label=${NAME}`).split("\n");
	for (const id of containers.filter(Boolean)) call("rm", "--force", "--volumes", id);
	for (const id of call("volume", "ls", "--quiet", "--filter", `name=${NAME}`).split("\n"))
		if (id) call("volume", "rm", id);
	if (builtImage && call("image", "ls", "--quiet", builtImage).trim())
		call("image", "rm", builtImage);
}

async function main() {
	const { values } = parseArgs({
		options: {
			image: { type: "string" },
			commit: { type: "string" },
			dockerfile: { type: "string" },
		},
	});
	if (!/^[0-9a-f]{40}$/.test(values.commit ?? ""))
		throw new Error("--commit needs the 40 hex characters of the commit in the image");
	if (values.image && values.dockerfile) throw new Error("--dockerfile builds, --image does not");

	const answer = await docker(["version", "--format", "{{.Server.Version}}"]);
	if (answer.code !== 0) {
		process.stderr.write(`container-check: docker cannot run: ${printed(answer)}\n`);
		process.exitCode = 2;
		return;
	}

	const builtImage = values.image ? undefined : `${NAME}:check`;
	// The next docker call throws, and `finally` cleans up. Cleaning up at once would miss a container
	// that docker is just creating. A second signal ends this process without the clean-up.
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
		process.once(signal, () => {
			stoppedBy = signal;
		});
	}
	try {
		if (builtImage) {
			const file = values.dockerfile ? ["--file", resolve(values.dockerfile)] : [];
			const commit = ["--build-arg", `GIT_SHA=${values.commit}`];
			const build = ["build", ...commit, "--tag", builtImage, ...file, "."];
			const built = await docker(build, BUILD_TIMEOUT_MS);
			if (built.code !== 0) throw new Error(`the image does not build: ${printed(built)}`);
		}
		const image = builtImage ?? values.image;
		const pkg = JSON.parse(readFileSync(`${ROOT}package.json`, "utf8"));
		await checkCommands(image);
		await checkServer(image, `${pkg.version}+${values.commit.slice(0, 12)}`);
	} finally {
		cleanUp(builtImage);
	}
	if (failed) process.exitCode = 1;
}

try {
	await main();
} catch (err) {
	process.stderr.write(`container-check: FAILED: ${err instanceof Error ? err.message : err}\n`);
	process.exitCode = 1;
}
