// Composition root: builds every repository and adapter from the configuration and returns the app.
import { type Llm, selectLlm } from "./adapters/llm.js";
import { type Mailer, SmtpMailer } from "./adapters/mailer.js";
import { type PdfParser, UnpdfParser } from "./adapters/pdf_parser.js";
import { type PublicFetch, createPublicFetch } from "./adapters/public_fetch.js";
import { createCounters } from "./admin/stats.js";
import { type BuildAppDeps, type LogLine, buildApp } from "./app.js";
import { type Config, databaseError } from "./config.js";
import type { McpRouteDeps } from "./mcp/transport.js";
import { AdminAuditRepo } from "./storage/admin_audit.repo.js";
import { AdminTokensRepo } from "./storage/admin_tokens.repo.js";
import { AuditRepo } from "./storage/audit.repo.js";
import { ClaimsRepo } from "./storage/claims.repo.js";
import { openDatabase } from "./storage/db.js";
import { IpGuardRepo } from "./storage/ip_guard.repo.js";
import { MatchesRepo } from "./storage/matches.repo.js";
import { SubjectRepo } from "./storage/subject.repo.js";
import { TokensRepo } from "./storage/tokens.repo.js";
import { serverVersion } from "./version.js";

// The ports a caller may replace. Anything left out is what production runs.
export interface Overrides {
	mailer?: Mailer;
	llm?: Llm;
	pdfParser?: PdfParser;
	publicFetch?: PublicFetch;
	now?: () => number;
	dailyIntervalMs?: number;
	log?: (line: LogLine) => void;
	version?: string;
}

function openConfigured(path: string, log: (line: LogLine) => void) {
	try {
		return openDatabase(path, (text) => log({ event: "migration", text }));
	} catch (err) {
		throw databaseError(path, err);
	}
}

export function composeApp(config: Config, overrides: Overrides = {}) {
	const now = overrides.now ?? Date.now;
	const counters = createCounters(now());
	const writeLog = overrides.log ?? ((line) => process.stdout.write(`${JSON.stringify(line)}\n`));
	const log = (line: LogLine) => {
		counters.count(line);
		writeLog(line);
	};
	const version = overrides.version ?? serverVersion(config.buildCommit);
	const db = openConfigured(config.dbPath, log);

	const mailer = overrides.mailer ?? (config.smtp ? new SmtpMailer(config.smtp) : undefined);
	const llm = overrides.llm ?? selectLlm(config.llm, { log, now });

	const claims = new ClaimsRepo(db);
	const tokens = new TokensRepo(db);
	const audit = new AuditRepo(db);
	const subjects = new SubjectRepo(db);
	// The setting names the subject of a new database. After that the stored one counts.
	if (config.subject) subjects.seedSubject(config.subject);
	const adminTokens = new AdminTokensRepo(db);
	const adminAudit = new AdminAuditRepo(db);
	const ipGuard = new IpGuardRepo(db, config.ipLimits);
	const matches = new MatchesRepo(db, {
		retentionDays: config.matchRetentionDays,
		maxDbBytes: config.matchMaxDbBytes,
		now,
	});
	matches.prune();
	// Evaluations run in-process: whatever was running before this start will never finish.
	matches.failInterrupted();

	// One line for each part that is off or differs from its setting. The lines go to the log, so they
	// hold no secret and no address of a person.
	const startReport = [
		config.mcpPublic
			? "MCP answers callers without a token"
			: "MCP refuses callers without a token",
	];
	if (!mailer) startReport.push("Mail is off: set MAILER=smtp and SMTP_HOST to turn it on");
	if (!llm) {
		startReport.push(
			"Assessments are off. query_career answers by keyword. Set ANTHROPIC_API_KEY and LLM_MODEL to enable model use.",
		);
	}
	if (config.subject && config.subject.toLowerCase() !== subjects.currentSubject().toLowerCase()) {
		startReport.push("SUBJECT differs from the subject in the database, and the database counts");
	}
	const { protocol, hostname } = new URL(config.operatorUrl);
	if (protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
		startReport.push("OPERATOR_URL is plain http: links and the tokens in them travel unencrypted");
	}

	const deps: BuildAppDeps & Pick<McpRouteDeps, "answers"> = {
		operatorUrl: config.operatorUrl,
		oldHosts: config.oldHosts,
		operatorType: config.operatorType,
		db,
		claims,
		tokens,
		audit,
		subjects,
		adminTokens,
		adminAudit,
		mailer,
		pdfParser: overrides.pdfParser ?? new UnpdfParser(),
		rateLimit: config.rateLimit,
		corsOrigins: config.corsOrigins,
		matches,
		ipGuard,
		clientIpHeader: config.clientIpHeader,
		mcpPublic: config.mcpPublic,
		llm,
		answers:
			llm && config.ipLimits.answers_per_day_total > 0
				? { llm, take: (ip) => ipGuard.takeAnswer(ip, now()), log }
				: undefined,
		publicFetch: overrides.publicFetch ?? createPublicFetch(),
		now,
		log,
		counters,
		version,
	};
	const app = buildApp(deps);

	const dailyJobs = [
		{ name: "prune matches", run: () => matches.prune() },
		{ name: "delete old mail links", run: () => subjects.deleteOldLinkRows(now()) },
	];
	const dailyTimer = setInterval(() => {
		for (const { name, run } of dailyJobs) {
			try {
				run();
			} catch (err) {
				log({
					event: "daily job failed",
					job: name,
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
	}, overrides.dailyIntervalMs ?? 86_400_000).unref();

	return {
		app,
		version,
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
		counters,
		startReport,
		close: () => {
			clearInterval(dailyTimer);
			db.close();
		},
	};
}
