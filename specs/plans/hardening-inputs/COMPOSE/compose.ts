// Composition root: builds every repository and adapter from the configuration and returns the app.
// index.ts and the test harness both call this, so tests run the wiring that ships.
import { CaptureMailer, type Mailer, SmtpMailer } from "./adapters/mailer.js";
import type { Llm } from "./adapters/llm.js";
import { type PdfParser, UnpdfParser } from "./adapters/pdf_parser.js";
import { type PublicFetch, createPublicFetch } from "./adapters/public_fetch.js";
import { StubSynthesizer } from "./adapters/synthesizer.js";
import { type LogLine, buildApp } from "./app.js";
import type { Config } from "./config.js";
import { AdminAuditRepo } from "./storage/admin_audit.repo.js";
import { AdminTokensRepo } from "./storage/admin_tokens.repo.js";
import { AuditRepo } from "./storage/audit.repo.js";
import { ClaimsRepo } from "./storage/claims.repo.js";
import { openDatabase } from "./storage/db.js";
import { IpGuardRepo } from "./storage/ip_guard.repo.js";
import { MatchesRepo } from "./storage/matches.repo.js";
import { SubjectRepo } from "./storage/subject.repo.js";
import { TokensRepo } from "./storage/tokens.repo.js";

// The ports a caller may replace. Anything left out is what production runs.
export interface Overrides {
	mailer?: Mailer;
	llm?: Llm;
	pdfParser?: PdfParser;
	publicFetch?: PublicFetch;
	now?: () => number;
	log?: (line: LogLine) => void;
	version?: string;
}

export function composeApp(config: Config, overrides: Overrides = {}) {
	const db = openDatabase(config.dbPath);

	const mailer =
		overrides.mailer ??
		(config.mailer === "smtp"
			? new SmtpMailer({
					host: config.smtp.host ?? "localhost",
					port: config.smtp.port ?? 25,
					secure: config.smtp.secure,
					user: config.smtp.user,
					pass: config.smtp.pass,
					from: config.smtp.from ?? `no-reply@${new URL(config.operatorUrl).host}`,
				})
			: new CaptureMailer());

	const claims = new ClaimsRepo(db);
	const tokens = new TokensRepo(db);
	const audit = new AuditRepo(db);
	const subjects = new SubjectRepo(db);
	const adminTokens = new AdminTokensRepo(db);
	const adminAudit = new AdminAuditRepo(db);
	const ipGuard = new IpGuardRepo(db, config.ipLimits);
	const matches = new MatchesRepo(db);
	// Evaluations run in-process: whatever was running before this start will never finish.
	matches.failInterrupted();

	const app = buildApp({
		subject: config.subject,
		operatorUrl: config.operatorUrl,
		operatorType: config.operatorType,
		db,
		claims,
		tokens,
		audit,
		subjects,
		adminTokens,
		adminAudit,
		mailer,
		synthesizer: new StubSynthesizer(),
		pdfParser: overrides.pdfParser ?? new UnpdfParser(),
		rateLimit: config.rateLimit,
		corsOrigins: config.corsOrigins,
		matches,
		ipGuard,
		clientIpHeader: config.clientIpHeader,
		mcpPublic: config.mcpPublic,
		llm: overrides.llm,
		publicFetch: overrides.publicFetch ?? createPublicFetch(),
		now: overrides.now ?? Date.now,
		log: overrides.log ?? ((line) => console.log(JSON.stringify(line))),
		version: overrides.version ?? "0.0.0",
	});

	return {
		app,
		db,
		claims,
		tokens,
		audit,
		subjects,
		adminTokens,
		adminAudit,
		ipGuard,
		matches,
		mailer,
		close: () => db.close(),
	};
}
