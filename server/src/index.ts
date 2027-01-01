// Entrypoint: load the configuration, compose the app, say what is off, serve.
import { serve } from "@hono/node-server";
import { composeApp } from "./compose.js";
import { ConfigError, loadConfig } from "./config.js";

try {
	const config = loadConfig();
	// Not a rule of the setting itself: the command line works without it.
	if (!config.subject) {
		throw new ConfigError(["SUBJECT is required: set it to the candidate's mail address"]);
	}
	const { app, startReport } = composeApp(config);
	for (const line of startReport) process.stdout.write(`${line}\n`);

	serve({ fetch: app.fetch, port: config.port }, (info) => {
		process.stdout.write(`Cairn server listening on http://localhost:${info.port}\n`);
	});
} catch (err) {
	if (!(err instanceof ConfigError)) throw err;
	for (const problem of err.problems) console.error(`Configuration error: ${problem}`);
	process.exit(1);
}
