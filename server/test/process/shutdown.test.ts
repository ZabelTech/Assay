// A clean stop of the server process. Each case starts the real entry file, because a test of the
// stop function alone passes when the entry file never installs it.
import { type ChildProcess, spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const INTERRUPTED = "The assessment was interrupted. Please submit the job description again.";

// Time limits of a real process are what these cases are about, so they may bound elapsed time. The
// bound is far more than five times what each takes alone after the event it counts from, and still
// below the 5 seconds for which an idle connection is kept.
const SOON_MS = 3_000;

let dir: string;
let child: ChildProcess | undefined;
let output = "";

// A child that a signal ended has no exit code, so both fields say whether it still runs.
const alive = () => child !== undefined && child.exitCode === null && child.signalCode === null;

afterEach(async () => {
	if (child && alive()) {
		const exit = ended();
		child.kill("SIGKILL");
		await exit;
	}
	rmSync(dir, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Every path the server writes to lies in a temporary directory, and nothing of the caller's
// environment reaches it.
async function start(extra: Record<string, string> = {}): Promise<{ base: string; db: string }> {
	dir = mkdtempSync(join(tmpdir(), "cairn-stop-"));
	const db = join(dir, "cairn.db");
	output = "";
	child = spawn(process.execPath, ["--import", "tsx", "server/src/index.ts"], {
		cwd: ROOT,
		env: {
			PATH: process.env.PATH ?? "",
			TMPDIR: tmpdir(),
			PORT: "0",
			SUBJECT: "alice@example.com",
			DB_PATH: db,
			...extra,
		},
		stdio: ["ignore", "pipe", "pipe"],
	});
	child.stdout?.on("data", (d) => {
		output += d;
	});
	child.stderr?.on("data", (d) => {
		output += d;
	});
	// The limit only ends a broken run.
	for (let i = 0; i < 300 && alive(); i++) {
		const port = /listening on http:\/\/localhost:(\d+)/.exec(output)?.[1];
		if (port) return { base: `http://127.0.0.1:${port}`, db };
		await sleep(100);
	}
	throw new Error(`server did not start:\n${output}`);
}

function ended(): Promise<{ code: number | null; signal: string | null; at: number }> {
	return new Promise((resolve) =>
		child?.once("exit", (code, signal) => resolve({ code, signal, at: performance.now() })),
	);
}

// The current time, so that the row never counts as old.
function addRunningMatch(path: string): Database.Database {
	const db = new Database(path);
	db.prepare(
		"INSERT INTO matches (match_id, created_at, status, job_text) VALUES ('m1', ?, 'running', 'x')",
	).run(new Date().toISOString());
	return db;
}

// A copy of the database file without its write-ahead log: what a copy of the one file takes.
function mainFileAlone(path: string, sql: string): unknown {
	const copy = join(dir, "copy.db");
	copyFileSync(path, copy);
	const alone = new Database(copy, { readonly: true });
	try {
		return alone.prepare(sql).get();
	} finally {
		alone.close();
	}
}

describe("stopping the server", { timeout: 40_000 }, () => {
	it.each(["SIGTERM", "SIGINT"] as const)(
		"ends with code 0 on %s and leaves everything in the main database file",
		async (signal) => {
			// WHY: a copy of the database file alone is what a backup or a volume snapshot may take.
			const { db } = await start();
			const exit = ended();
			const signalled = performance.now();
			child?.kill(signal);
			const result = await exit;
			expect(result).toMatchObject({ code: 0, signal: null });
			expect(result.at - signalled).toBeLessThan(SOON_MS);
			expect(output).toContain(`${signal} received`);
			const { n } = mainFileAlone(db, "SELECT COUNT(*) AS n FROM sqlite_master") as { n: number };
			expect(n).toBeGreaterThan(10);
		},
	);

	it("waits for a running assessment and refuses new connections meanwhile", async () => {
		// WHY: an assessment runs on after its request was answered, so no open request shows it.
		const { base, db } = await start({ SHUTDOWN_GRACE_SECONDS: "20" });
		const second = addRunningMatch(db);
		const exit = ended();
		child?.kill("SIGTERM");
		await sleep(1_000);
		expect(alive()).toBe(true);
		await expect(fetch(`${base}/healthz`)).rejects.toThrow();
		const done = performance.now();
		second
			.prepare("UPDATE matches SET status = 'done', result_json = '{}' WHERE match_id = 'm1'")
			.run();
		const result = await exit;
		expect(result).toMatchObject({ code: 0, signal: null });
		expect(result.at - done).toBeLessThan(SOON_MS);
		expect(second.prepare("SELECT status FROM matches WHERE match_id = 'm1'").get()).toEqual({
			status: "done",
		});
		second.close();
	});

	it("marks an assessment that outlasts the grace period as interrupted", async () => {
		const { db } = await start({ SHUTDOWN_GRACE_SECONDS: "1" });
		const second = addRunningMatch(db);
		const exit = ended();
		const signalled = performance.now();
		child?.kill("SIGTERM");
		const result = await exit;
		expect(result).toMatchObject({ code: 0, signal: null });
		// Not before the grace period of 1 second, and soon after it.
		expect(result.at - signalled).toBeGreaterThan(900);
		expect(result.at - signalled).toBeLessThan(6_000);
		// WHY: another connection, such as a CLI command, may be open when the server stops. Closing
		// alone then leaves the last writes in the write-ahead log. The copy must hold the mark itself:
		// a checkpoint that runs before the marking leaves the row as running in the main file.
		expect(mainFileAlone(db, "SELECT name FROM sqlite_master WHERE name = 'matches'")).toEqual({
			name: "matches",
		});
		const row = mainFileAlone(db, "SELECT status, error FROM matches WHERE match_id = 'm1'");
		expect(row).toEqual({ status: "failed", error: INTERRUPTED });
		second.close();
	});

	it("ends at once on a second signal", async () => {
		// WHY: an operator who presses Ctrl-C twice wants out now, not after the grace period.
		const { db } = await start({ SHUTDOWN_GRACE_SECONDS: "30" });
		const second = addRunningMatch(db);
		const exit = ended();
		child?.kill("SIGTERM");
		await sleep(500);
		const signalled = performance.now();
		child?.kill("SIGTERM");
		const result = await exit;
		expect(result).toMatchObject({ code: 1, signal: null });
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
		socket
			.on("data", (d) => {
				answer += d;
			})
			.on("error", () => {});
		await new Promise((r) => socket.once("connect", r));
		socket.write(
			`POST /mcp HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: ${body.length}\r\n\r\n${body.slice(0, 10)}`,
		);
		await sleep(300);
		const exit = ended();
		child?.kill("SIGTERM");
		await sleep(500);
		expect(alive()).toBe(true);
		// The request is still open: the server has read half of the body and answered nothing.
		expect(answer).toBe("");
		const released = performance.now();
		socket.write(body.slice(10));
		const result = await exit;
		expect(answer).toMatch(/^HTTP\/1\.1 \d{3}/);
		expect(result).toMatchObject({ code: 0, signal: null });
		// Well under the idle timeout of the connection.
		expect(result.at - released).toBeLessThan(SOON_MS);
		// On a line of its own: if the answer to a ping without a session changes, only this line
		// fails, and it says why.
		expect(answer).toContain("HTTP/1.1 200");
		socket.destroy();
	});
});
