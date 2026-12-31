// Entrypoint: load the configuration, compose the app, serve.
import { serve } from "@hono/node-server";
import { selectLlm } from "./adapters/llm.js";
import { isAdminAuthBypassed } from "./admin/auth.js";
import { composeApp } from "./compose.js";
import { loadConfig } from "./config.js";

const cfg = loadConfig();

if (!cfg.subject) {
	console.error("SUBJECT env var is required. Set it to the candidate's email address.");
	process.exit(1);
}

// The three LLM settings are not in the typed configuration yet, so the entry point passes the adapter in.
const llm = selectLlm(process.env);
if (!llm) console.warn("Assessments are off: set ANTHROPIC_API_KEY and LLM_MODEL to turn them on.");

const { app } = composeApp(cfg, { llm });

if (isAdminAuthBypassed()) {
	console.warn(
		"WARNING: DEV_BYPASS_ADMIN_AUTH is set - /admin/api/* is unauthenticated. Local development only.",
	);
}

serve({ fetch: app.fetch, port: cfg.port }, (info) => {
	console.log(`Cairn server listening on http://localhost:${info.port}`);
});
