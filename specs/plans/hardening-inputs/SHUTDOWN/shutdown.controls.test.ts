// Controls for a clean stop. They start the real entry file as a process, because a test of the
// stop function alone passes when the entry file never installs it. Written during planning: on
// the tree as found every case fails; with the prototype every case passes.
import { type ChildProcess, spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const INTERRUPTED = "The assessment was interrupted. Please submit the job description again.";

let dir: string;
let child: ChildProcess | undefined;
let output = "";

afterEach(() => {
	if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
	rmSync(dir, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): Promise<number> {
	return new Promise((resolve) => {
		const probe = createServer().listen(0, "127.0.0.1", () => {
			const { port } = probe.address() as { port: number };
			probe.close(() => resolve(port));
		});
	});
}

// Every path the server writes to lies in a temporary directory, and nothing of the caller's
// environment reaches it.
async function start(extra: Record<string, string> = {}): Promise<{ base: string; db: string }> {
	dir = mkdtempSync(join(tmpdir(), "cairn-stop-"));
	const port = await freePort();
	output = "";
	child = spawn(process.execPath, ["--import", "tsx", "server/src/index.ts"], {
		cwd: ROOT,
		env: {
			PATH: process.env.PATH ?? "",
			PORT: String(port),
			SUBJECT: "alice@example.com",
			DB_PATH: join(dir, "cairn.db"),
			EVIDENCE_DIR: join(dir, "evidence"),
			CORPUS_DIR: join(dir, "corpus"),
			WIKI_REPO_DIR: join(dir, "wiki-repo"),
			WIKI_SEED_DIR: join(ROOT, "wiki"),
			...extra,
		},
		stdio: ["ignore", "pipe", "pipe"],
	});
	child.stdout?.on("data", (d) => (output += d));
	child.stderr?.on("data", (d) => (output += d));
	const base = `http://127.0.0.1:${port}`;
	for (let i = 0; i < 150; i++) {
		if (child.exitCode !== null) throw new Error(`server ended early:\n${output}`);
		try {
			if ((await fetch(`${base}/healthz`)).ok) return { base, db: join(dir, "cairn.db") };
		} catch {}
		await sleep(100);
	}
	throw new Error(`server did not start:\n${output}`);
}

// Time limits of a real process are what these cases are about, so they may bound elapsed time. The
// bound is far more than five times what each took alone (at most 140 ms after the event it is
// measured from), and still below the 5 seconds of an idle connection.
const SOON_MS = 3_000;

function ended(): Promise<{ code: number | null; signal: string | null; at: number }> {
	return new Promise((resolve) =>
		child?.once("exit", (code, signal) => {
			const at = performance.now();
			if (process.env.SHOW_MS) console.log(`${expect.getState().currentTestName}: ${Math.round(at - since)} ms`);
			resolve({ code, signal, at });
		}),
	);
}
// The event a case measures from: the signal, or what the stop was waiting for.
let since = 0;
const now = () => {
	since = performance.now();
	return since;
};

// The current time, so that no retention rule of a later task sees the row as expired.
function addRunningMatch(path: string): Database.Database {
	const db = new Database(path);
	db.prepare(
		"INSERT INTO matches (match_id, created_at, status, job_text) VALUES ('m1', ?, 'running', 'x')",
	).run(new Date().toISOString());
	return db;
}

// A copy of the database file without its write-ahead log: what a backup or a snapshot takes.
function mainFileAlone<T>(path: string, read: (db: Database.Database) => T): T {
	const copy = join(dir, "copy.db");
	copyFileSync(path, copy);
	const alone = new Database(copy, { readonly: true });
	try {
		return read(alone);
	} finally {
		alone.close();
	}
}

const objectsInMainFileAlone = (path: string): number =>
	mainFileAlone(path, (db) => (db.prepare("SELECT COUNT(*) AS n FROM sqlite_master").get() as { n: number }).n);

describe("stopping the server", { timeout: 40_000 }, () => {
	it.each(["SIGTERM", "SIGINT"] as const)("ends with code 0 on %s and leaves everything in the main database file", async (signal) => {
		// WHY: a copy of the database file alone is what a backup or a volume snapshot takes.
		const { db } = await start();
		const exit = ended();
		const signalled = now();
		child?.kill(signal);
		const result = await exit;
		expect(result).toMatchObject({ code: 0, signal: null });
		expect(result.at - signalled).toBeLessThan(SOON_MS);
		expect(output).toContain(`${signal} received`);
		expect(objectsInMainFileAlone(db)).toBeGreaterThan(10);
	});

	it("waits for a running assessment and refuses new connections meanwhile", async () => {
		const { base, db } = await start({ SHUTDOWN_GRACE_SECONDS: "20" });
		const second = addRunningMatch(db);
		const exit = ended();
		child?.kill("SIGTERM");
		await sleep(1_000);
		// Both fields: a process that a signal ended has exitCode null too.
		expect([child?.exitCode, child?.signalCode]).toEqual([null, null]);
		await expect(fetch(`${base}/healthz`)).rejects.toThrow();
		const done = now();
		second.prepare("UPDATE matches SET status = 'done', result_json = '{}' WHERE match_id = 'm1'").run();
		const result = await exit;
		expect(result).toMatchObject({ code: 0, signal: null });
		expect(result.at - done).toBeLessThan(SOON_MS);
		expect(second.prepare("SELECT status FROM matches WHERE match_id = 'm1'").get()).toEqual({ status: "done" });
		second.close();
	});

	it("marks an assessment that outlasts the grace period as interrupted", async () => {
		const { db } = await start({ SHUTDOWN_GRACE_SECONDS: "1" });
		const second = addRunningMatch(db);
		const exit = ended();
		const signalled = now();
		child?.kill("SIGTERM");
		const result = await exit;
		expect(result).toMatchObject({ code: 0, signal: null });
		// Not before the grace period of 1 second, and soon after it.
		expect(result.at - signalled).toBeGreaterThan(900);
		expect(result.at - signalled).toBeLessThan(1_000 + SOON_MS);
		// WHY: another connection, such as a CLI command, may be open when the server stops. Closing
		// alone then leaves the last writes in the write-ahead log. The copy must hold the mark itself:
		// a checkpoint that runs before the marking leaves the row as running in the main file.
		const row = mainFileAlone(db, (alone) =>
			alone.prepare("SELECT status, error FROM matches WHERE match_id = 'm1'").get(),
		);
		expect(row).toEqual({ status: "failed", error: INTERRUPTED });
		second.close();
	});

	it("ends at once on a second signal", async () => {
		const { db } = await start({ SHUTDOWN_GRACE_SECONDS: "30" });
		const second = addRunningMatch(db);
		const exit = ended();
		child?.kill("SIGTERM");
		await sleep(500);
		const signalled = now();
		child?.kill("SIGTERM");
		const result = await exit;
		expect(result.code).toBe(1);
		expect(result.at - signalled).toBeLessThan(SOON_MS);
		second.close();
	});
	it("answers a request that was in flight, then ends without waiting for its idle connection", async () => {
		// WHY: a kept-alive connection that falls idle after the stop began would hold the process
		// for its idle timeout of about 5 seconds.
		const { base } = await start({ SHUTDOWN_GRACE_SECONDS: "20" });
		const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
		const socket = connect(Number(new URL(base).port), "127.0.0.1");
		let answer = "";
		socket.on("data", (d) => (answer += d)).on("error", () => {});
		await new Promise((r) => socket.once("connect", r));
		socket.write(
			`POST /mcp HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: ${body.length}\r\n\r\n${body.slice(0, 10)}`,
		);
		await sleep(300);
		const exit = ended();
		child?.kill("SIGTERM");
		await sleep(500);
		expect([child?.exitCode, child?.signalCode]).toEqual([null, null]);
		// The request is still open: the server has read half of the body and answered nothing.
		expect(answer).toBe("");
		const released = now();
		socket.write(body.slice(10));
		const result = await exit;
		expect(answer).toMatch(/^HTTP\/1\.1 \d{3}/);
		expect(result).toMatchObject({ code: 0, signal: null });
		// Well under the idle timeout of the connection.
		expect(result.at - released).toBeLessThan(SOON_MS);
		// On a line of its own: if a later task changes what a ping without a session answers, only
		// this line fails, and it says why.
		expect(answer).toContain("HTTP/1.1 200");
		socket.destroy();
	});
});
