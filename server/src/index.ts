// Entrypoint: load the configuration, compose the app, serve.
import { serve } from "@hono/node-server";
import { selectLlm } from "./adapters/llm.js";
import { composeApp } from "./compose.js";
import { loadConfig } from "./config.js";

const cfg = loadConfig();

if (!cfg.subject) {
	console.error("SUBJECT env var is required. Set it to the candidate's email address.");
	process.exit(1);
}

// The model settings are not part of Config, so the entry point passes the adapter in.
const llm = selectLlm(process.env);
if (!llm) console.warn("Assessments are off: set ANTHROPIC_API_KEY and LLM_MODEL to turn them on.");

const { app } = composeApp(cfg, { llm });

serve({ fetch: app.fetch, port: cfg.port }, (info) => {
	process.stdout.write(`Cairn server listening on http://localhost:${info.port}\n`);
});
