// Entrypoint: load config, wire dependencies, start Hono on @hono/node-server.
import { serve } from "@hono/node-server";
import { selectLlm } from "./adapters/llm.js";
import { CaptureMailer, SmtpMailer } from "./adapters/mailer.js";
import { UnpdfParser } from "./adapters/pdf_parser.js";
import { createPublicFetch } from "./adapters/public_fetch.js";
import { StubSynthesizer } from "./adapters/synthesizer.js";
import { isAdminAuthBypassed } from "./admin/auth.js";
import { loadConfig } from "./config.js";
import { buildApp } from "./mcp/transport.js";
import { AdminAuditRepo } from "./storage/admin_audit.repo.js";
import { AdminTokensRepo } from "./storage/admin_tokens.repo.js";
import { AuditRepo } from "./storage/audit.repo.js";
import { ClaimsRepo } from "./storage/claims.repo.js";
import { openDatabase } from "./storage/db.js";
import { IpGuardRepo } from "./storage/ip_guard.repo.js";
import { MatchesRepo } from "./storage/matches.repo.js";
import { SubjectRepo } from "./storage/subject.repo.js";
import { TokensRepo } from "./storage/tokens.repo.js";

const cfg = loadConfig();

if (!cfg.subject) {
	console.error("SUBJECT env var is required. Set it to the candidate's email address.");
	process.exit(1);
}

const db = openDatabase(cfg.dbPath);

const mailer =
	cfg.mailer === "smtp"
		? new SmtpMailer({
				host: cfg.smtp.host ?? "localhost",
				port: cfg.smtp.port ?? 25,
				secure: cfg.smtp.secure,
				user: cfg.smtp.user,
				pass: cfg.smtp.pass,
				from: cfg.smtp.from ?? `no-reply@${new URL(cfg.operatorUrl).host}`,
			})
		: new CaptureMailer();

const claims = new ClaimsRepo(db);
const pdfParser = new UnpdfParser();
const synthesizer = new StubSynthesizer();

const matches = new MatchesRepo(db);
matches.failInterrupted();
const llm = selectLlm(process.env);
if (!llm) console.warn("Assessments are off: set ANTHROPIC_API_KEY and LLM_MODEL to turn them on.");

const app = buildApp({
	subject: cfg.subject,
	operatorUrl: cfg.operatorUrl,
	operatorType: cfg.operatorType,
	db,
	claims,
	tokens: new TokensRepo(db),
	audit: new AuditRepo(db),
	subjects: new SubjectRepo(db),
	adminTokens: new AdminTokensRepo(db),
	adminAudit: new AdminAuditRepo(db),
	pdfParser,
	mailer,
	synthesizer,
	rateLimit: cfg.rateLimit,
	corsOrigins: cfg.corsOrigins,
	matches,
	ipGuard: new IpGuardRepo(db, cfg.ipLimits),
	clientIpHeader: cfg.clientIpHeader,
	mcpPublic: cfg.mcpPublic,
	llm,
	publicFetch: createPublicFetch(),
});

if (isAdminAuthBypassed()) {
	console.warn(
		"WARNING: DEV_BYPASS_ADMIN_AUTH is set — /admin/api/* is unauthenticated. Local development only.",
	);
}

serve({ fetch: app.fetch, port: cfg.port }, (info) => {
	process.stdout.write(`Cairn server listening on http://localhost:${info.port}\n`);
});
