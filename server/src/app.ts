// The HTTP app: CORS, health check, ban check, the error answers, then the three route groups.
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Llm } from "./adapters/llm.js";
import type { Mailer } from "./adapters/mailer.js";
import type { PdfParser } from "./adapters/pdf_parser.js";
import type { PublicFetch } from "./adapters/public_fetch.js";
import type { Synthesizer } from "./adapters/synthesizer.js";
import { mountAdminRoutes } from "./admin/routes.js";
import { CairnError, HTTP_STATUS } from "./domain/errors.js";
import { mountMatchRoutes } from "./match/routes.js";
import { clientIp } from "./mcp/client_ip.js";
import { mountMcpRoutes } from "./mcp/transport.js";
import type { AdminAuditRepo } from "./storage/admin_audit.repo.js";
import type { AdminTokensRepo } from "./storage/admin_tokens.repo.js";
import type { AuditRepo } from "./storage/audit.repo.js";
import type { ClaimsRepo } from "./storage/claims.repo.js";
import type { IpGuardRepo } from "./storage/ip_guard.repo.js";
import type { MatchesRepo } from "./storage/matches.repo.js";
import type { SubjectRepo } from "./storage/subject.repo.js";
import type { TokensRepo } from "./storage/tokens.repo.js";

// One thing that happened, as named fields. `event` says which kind. Never put a URL into it: the
// path form of the MCP address carries the token.
export type LogLine = { event: string } & Record<string, unknown>;

export interface BuildAppDeps {
	subject: string;
	operatorUrl: string;
	operatorType: "hosted" | "self_hosted" | "experimental";
	db: Database;
	claims: ClaimsRepo;
	tokens: TokensRepo;
	audit: AuditRepo;
	subjects: SubjectRepo;
	adminTokens: AdminTokensRepo;
	adminAudit: AdminAuditRepo;
	mailer: Mailer;
	synthesizer: Synthesizer;
	pdfParser: PdfParser;
	rateLimit: { window_ms: number; max: number };
	corsOrigins: string[];
	matches: MatchesRepo;
	ipGuard: IpGuardRepo;
	clientIpHeader?: string;
	mcpPublic: boolean;
	llm: Llm | undefined;
	publicFetch: PublicFetch;
	now: () => number;
	log: (line: LogLine) => void;
	version: string;
}

const isMcpPath = (path: string) => path === "/mcp" || path.startsWith("/mcp/");

export function buildApp(deps: BuildAppDeps) {
	const app = new Hono();

	app.use(
		"*",
		cors({
			origin: deps.corsOrigins,
			allowHeaders: ["Authorization", "Content-Type", "Accept"],
			allowMethods: ["GET", "POST", "OPTIONS"],
			credentials: false,
		}),
	);

	app.get("/healthz", (c) => c.text(`ok ${deps.version}`));

	app.use("*", async (c, next) => {
		if (deps.ipGuard.activeBan(clientIp(c, deps.clientIpHeader))) {
			return c.json({ error: "Your address is temporarily blocked." }, 403);
		}
		await next();
	});

	// The one place that turns an error into an answer. A handler throws CairnError for a refusal;
	// anything else is a fault of the server: logged once, and answered without its text.
	app.onError((err, c) => {
		// A refusal of the framework, such as a body limit, brings its own answer.
		if (err instanceof HTTPException) return err.getResponse();
		const isRefusal = err instanceof CairnError;
		if (!isRefusal) {
			deps.log({
				event: "fault",
				method: c.req.method,
				// The pattern, not the path: the path form of the MCP address carries the token.
				route: routePath(c),
				error: err.stack ?? String(err),
			});
		}
		const known = isRefusal ? err : new CairnError("internal_error", "internal error");
		const status = HTTP_STATUS[known.symbol] as ContentfulStatusCode;
		const path = c.req.path;
		if (isMcpPath(path)) {
			return c.json({ jsonrpc: "2.0", id: null, error: known.toRpcError() }, status);
		}
		if (path.startsWith("/admin/")) return c.json({ error: known.toRpcError() }, status);
		// The public page shows `error` as text.
		const sentence = isRefusal
			? err.message
			: "Something went wrong on our side. Please try again.";
		return c.json({ error: sentence }, status);
	});

	app.notFound((c) => {
		const path = c.req.path;
		if (isMcpPath(path) || path.startsWith("/admin/api/") || path.startsWith("/api/")) {
			throw new CairnError("claim_not_found", "no such path");
		}
		return c.text("404 Not Found", 404);
	});

	// Each route group declares the fields it reads; all three get the same object.
	mountMatchRoutes(app, deps);
	mountAdminRoutes(app, deps);
	mountMcpRoutes(app, deps);

	return app;
}
