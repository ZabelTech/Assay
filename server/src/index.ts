// Entrypoint: load the configuration, compose the app, say what is off, serve, stop on a signal.
import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { composeApp } from "./compose.js";
import { ConfigError, loadConfig } from "./config.js";
import { installShutdown } from "./shutdown.js";

try {
	const config = loadConfig();
	// Not a rule of the setting itself: the command line works without it.
	if (!config.subject) {
		throw new ConfigError(["SUBJECT is required: set it to the candidate's mail address"]);
	}
	const { app, db, matches, close, startReport, version } = composeApp(config);
	for (const line of startReport) process.stdout.write(`${line}\n`);

	// The declared type also allows HTTP/2 servers. Without a `createServer` option it is this one.
	const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
		process.stdout.write(
			`Cairn server listening on http://localhost:${info.port}, version ${version}\n`,
		);
	}) as Server;
	installShutdown({
		server,
		running: () => matches.countRunning(),
		failRunning: () => matches.failInterrupted(),
		close: () => {
			// Closing alone leaves the last writes beside the main file while another process, such
			// as the command line, has the database open.
			db.pragma("wal_checkpoint(TRUNCATE)");
			close();
		},
		graceMs: config.shutdownGraceMs,
	});
} catch (err) {
	if (!(err instanceof ConfigError)) throw err;
	for (const problem of err.problems) console.error(`Configuration error: ${problem}`);
	process.exit(1);
}
