// Spawns `codex` for the structurer and the synthesizer.
import { spawn as nodeSpawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";

// Minimal shape of a spawned process the adapters need. Tests pass a stub that returns canned
// streams.
export interface SpawnedProcess {
	stdin: Writable;
	stdout: Readable;
	stderr: Readable;
	waitForExit(): Promise<{ code: number | null; signal: string | null }>;
}

export type Spawner = (command: string, args: string[]) => SpawnedProcess;

// Generous, because a run may research the web. It only has to end a run that would never finish.
const TIMEOUT_MS = 10 * 60_000;

export function spawnCodex(command: string, args: string[], timeoutMs = TIMEOUT_MS): SpawnedProcess {
	const child = nodeSpawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
	const { stdin, stdout, stderr } = child;

	// Listens from the start: 'exit' fires once, often before stdout has been read to its end.
	const exited = new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
		// Destroying stdout hands the error to whoever is reading it.
		const abort = (err: Error) => {
			clearTimeout(timer);
			reject(err);
			stdout.destroy(err);
		};
		const timer = setTimeout(() => {
			child.kill();
			abort(new Error(`codex did not finish within ${timeoutMs / 1000}s`));
		}, timeoutMs);
		child.on("error", abort);
		child.on("exit", (code, signal) => resolve({ code, signal }));
		child.on("close", () => clearTimeout(timer));
	});
	// Callers may fail on stdout first and never look at this promise.
	exited.catch(() => undefined);
	// EPIPE when codex quits before reading the whole prompt. The missing answer on stdout reports it.
	stdin.on("error", () => undefined);

	return { stdin, stdout, stderr, waitForExit: () => exited };
}
