// Starts what ships and asks it four questions. Plain Node, no test runner, no dependency:
// it must run against `server/dist` exactly as the container runs it.
//
//   node server/test/smoke.mjs                 start `node server/dist/index.js` on a free port
//                                              with a temporary database, check it, run the built
//                                              CLI against the same database, stop everything
//   node server/test/smoke.mjs --url <base>    check a server that already runs (the container)
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const START_TIMEOUT_MS = 15_000;
// One request or one CLI call. Without a limit a server that accepts and never answers hangs the run.
const CALL_TIMEOUT_MS = 10_000;
const BANNED = "203.0.113.9";

function fail(message) {
	throw new Error(message);
}

const get = (url) => fetch(url, { signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
const hasEnded = (child) => child.exitCode !== null || child.signalCode !== null;

async function freePort() {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const { port } = probe.address();
			probe.close(() => resolve(port));
		});
	});
}

async function waitForHealth(base, child) {
	const deadline = Date.now() + START_TIMEOUT_MS;
	while (Date.now() < deadline) {
		if (child && hasEnded(child))
			fail(`the server ended with ${child.exitCode ?? child.signalCode} before it answered`);
		try {
			const res = await get(`${base}/healthz`);
			if (res.status === 200) return;
		} catch {
			// not listening yet
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	fail(`no answer from ${base}/healthz within ${START_TIMEOUT_MS} ms`);
}

async function rpc(base, method, params) {
	const res = await fetch(`${base}/mcp`, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
		signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
	});
	if (res.status !== 200) fail(`${method} answered HTTP ${res.status}`);
	const body = await res.json();
	if (body.error) fail(`${method} answered the error ${JSON.stringify(body.error)}`);
	return body.result;
}

async function checkServer(base) {
	const page = await get(`${base}/`);
	const html = await page.text();
	if (page.status !== 200) fail(`GET / answered ${page.status}`);
	if (!(page.headers.get("content-type") ?? "").startsWith("text/html")) fail("GET / is not HTML");
	if (!html.includes("<html")) fail("GET / holds no <html element");

	const tools = (await rpc(base, "tools/list")).tools.map((t) => t.name).sort();
	const expected = ["get_claim", "list_claims", "query_career"];
	if (JSON.stringify(tools) !== JSON.stringify(expected)) fail(`tools/list named ${tools}`);

	const schema = await rpc(base, "resources/read", { uri: "cairn://schema" });
	const context = JSON.parse(schema.contents[0].text).context?.["@context"] ?? {};
	if (Object.keys(context).length === 0) fail("cairn://schema holds an empty @context");
}

function cli(env, ...args) {
	const run = spawnSync(process.execPath, [join(ROOT, "server/dist/cli/index.js"), ...args], {
		env,
		encoding: "utf8",
		timeout: CALL_TIMEOUT_MS,
	});
	if (run.status !== 0) fail(`cairn ${args.join(" ")} exited with ${run.status}: ${run.stderr}`);
	return run.stdout;
}

async function startAndCheck() {
	const dir = mkdtempSync(join(tmpdir(), "cairn-smoke-"));
	const port = await freePort();
	// Only what the server needs. Nothing is taken over from the caller's shell.
	const env = {
		PATH: process.env.PATH,
		NODE_ENV: "production",
		PORT: String(port),
		DB_PATH: join(dir, "smoke.db"),
		SUBJECT: "smoke@example.com",
		OPERATOR_URL: `http://127.0.0.1:${port}`,
	};
	const child = spawn(process.execPath, [join(ROOT, "server/dist/index.js")], {
		env,
		stdio: ["ignore", "inherit", "inherit"],
	});
	const ended = new Promise((resolve) => child.once("exit", resolve));
	// `finally` does not run when a signal ends this process, and the server would live on.
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
		process.once(signal, () => {
			child.kill("SIGKILL");
			rmSync(dir, { recursive: true, force: true });
			process.exit(1);
		});
	}
	try {
		const base = `http://127.0.0.1:${port}`;
		await waitForHealth(base, child);
		await checkServer(base);
		// The built CLI on the database the server has open: a write, then a read that prints it.
		cli(env, "ban", "add", BANNED, "--hours", "1");
		if (!cli(env, "ban", "list").includes(BANNED)) fail("cairn ban list did not print the ban");
	} finally {
		child.kill("SIGTERM");
		const hard = setTimeout(() => child.kill("SIGKILL"), 5_000);
		await ended;
		clearTimeout(hard);
		rmSync(dir, { recursive: true, force: true });
	}
}

const urlFlag = process.argv.indexOf("--url");
try {
	if (urlFlag === -1) {
		await startAndCheck();
	} else {
		const base = (process.argv[urlFlag + 1] ?? "").replace(/\/$/, "");
		if (!base) fail("--url needs a base address");
		await waitForHealth(base, undefined);
		await checkServer(base);
	}
	process.stdout.write("smoke: ok\n");
} catch (err) {
	process.stderr.write(`smoke: FAILED: ${err instanceof Error ? err.message : String(err)}\n`);
	process.exitCode = 1;
}
