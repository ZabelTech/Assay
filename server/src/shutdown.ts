// Stops the server on SIGTERM or SIGINT: no new connections, a bounded wait for requests and
// assessments in flight, then the database is closed so that everything is in its main file.
import type { Server } from "node:http";

export interface ShutdownDeps {
	server: Pick<Server, "close" | "closeIdleConnections" | "closeAllConnections">;
	// Assessments that run in the background after their request was answered.
	running: () => number;
	// Marks what is still running as failed and returns how many that were.
	failRunning: () => number;
	// Closes the database.
	close: () => void;
	graceMs: number;
	log?: (line: string) => void;
	exit?: (code: number) => void;
	now?: () => number;
	// Where the two signals are registered. Tests pass their own and call the handler themselves.
	on?: (signal: "SIGTERM" | "SIGINT", handler: () => void) => void;
}

const POLL_MS = 100;

export function installShutdown(deps: ShutdownDeps): void {
	const { server, graceMs, log = console.log, exit = process.exit, now = Date.now } = deps;
	const on = deps.on ?? ((signal, handler) => void process.on(signal, handler));
	let stopping = false;
	const stop = (signal: string) => {
		// A second signal means: now.
		if (stopping) return exit(1);
		stopping = true;
		const started = now();
		log(`${signal} received: no new connections, waiting up to ${graceMs} ms for work in flight`);
		let closed = false;
		server.close(() => {
			closed = true;
		});
		const pass = () => {
			// A kept-alive connection would otherwise hold the close callback for its idle timeout.
			server.closeIdleConnections();
			if ((!closed || deps.running() > 0) && now() - started < graceMs)
				return void setTimeout(pass, POLL_MS);
			server.closeAllConnections();
			const failed = deps.failRunning();
			deps.close();
			log(`stopped after ${now() - started} ms, ${failed} assessment(s) marked as interrupted`);
			exit(0);
		};
		pass();
	};
	on("SIGTERM", () => stop("SIGTERM"));
	on("SIGINT", () => stop("SIGINT"));
}
