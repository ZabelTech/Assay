// The HTTP app: one ordered chain that every request passes, the error answers, then the three
// route groups. A route added to a group gets the chain without code of its own.
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Llm } from "./adapters/llm.js";
import type { Mailer } from "./adapters/mailer.js";
import type { PdfParser } from "./adapters/pdf_parser.js";
import type { PublicFetch } from "./adapters/public_fetch.js";
import { mountAdminRoutes } from "./admin/routes.js";
import type { createCounters } from "./admin/stats.js";
import { CairnError, HTTP_STATUS } from "./domain/errors.js";
import { mountMatchRoutes } from "./match/routes.js";
import {
	banCheck,
	isMcpPath,
	logFault,
	makeRequestId,
	mcpCredentials,
	mountMcpRoutes,
	routeOf,
	rpcError,
} from "./mcp/transport.js";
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
	operatorUrl: string;
	oldHosts: string[];
	operatorType: "hosted" | "self_hosted" | "experimental";
	db: Database;
	claims: ClaimsRepo;
	tokens: TokensRepo;
	audit: AuditRepo;
	subjects: SubjectRepo;
	adminTokens: AdminTokensRepo;
	adminAudit: AdminAuditRepo;
	mailer: Mailer | undefined;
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
	counters: ReturnType<typeof createCounters>;
	version: string;
}

const DEFAULT_MAX_BODY_BYTES = 128 * 1024;

// The admin API puts its limit behind its own gate, and the upload takes a file of 5 MB.
const hasOwnLimit = (method: string, path: string) =>
	path.startsWith("/admin/api/") || (method === "POST" && path === "/api/match");

export function buildApp(deps: BuildAppDeps) {
	const app = new Hono();

	// First, so that every answer below has its id and its line. An operator's health check asks
	// every few seconds and would bury the rest.
	app.use("*", async (c, next) => {
		const requestId = makeRequestId();
		c.set("requestId", requestId);
		const started = deps.now();
		await next();
		if (c.req.path === "/healthz") return;
		deps.log({
			event: "request",
			request_id: requestId,
			method: c.req.method,
			route: routeOf(c),
			status: c.res.status,
			duration_ms: deps.now() - started,
		});
	});

	// Four headers for every answer. What a route sets itself stays, such as the policy of a page.
	app.use(
		"*",
		secureHeaders({
			overwrite: false,
			xFrameOptions: "DENY",
			// Without includeSubDomains: the operator's other hosts are not ours to decide on.
			strictTransportSecurity: "max-age=15552000",
			// Would keep other sites from loading /og.png, and with it every link preview.
			crossOriginResourcePolicy: false,
			crossOriginOpenerPolicy: false,
			originAgentCluster: false,
			xDnsPrefetchControl: false,
			xDownloadOptions: false,
			xPermittedCrossDomainPolicies: false,
			xXssProtection: false,
		}),
	);

	const handleCors = cors({
		origin: deps.corsOrigins,
		allowHeaders: [
			"Authorization",
			"Content-Type",
			"Accept",
			"MCP-Protocol-Version",
			"Mcp-Session-Id",
		],
		// No PUT and DELETE: only the admin API has them, and no page on another origin uses it.
		allowMethods: ["GET", "POST", "OPTIONS"],
		credentials: false,
	});

	app.get("/healthz", handleCors, (c) => c.text(`ok ${deps.version}`));

	app.use("*", async (c, next) => {
		if (deps.oldHosts.length === 0) return next();
		const { hostname } = new URL(c.req.url);
		if (!deps.oldHosts.includes(hostname)) return next();
		const pathAndQuery = c.req.url.match(/^https?:\/\/[^/?#]+(\/[^#]*)/)?.[1] ?? "/";
		// Append the request target to the configured origin so a path starting with // stays a path.
		return c.redirect(`${deps.operatorUrl}${pathAndQuery}`, 308);
	});

	app.use("*", handleCors);

	// The steps up to the ban check need no body, so they come before the limit: the limit reads a
	// body that has no Content-Length.

	// The recruiter API acts without a credential, so a page on another site could make a visitor's
	// browser post to it. Not for /mcp, where a listed origin is another site by design.
	const operatorOrigin = new URL(deps.operatorUrl).origin;
	app.use("/api/*", async (c, next) => {
		if (["GET", "HEAD", "OPTIONS"].includes(c.req.method)) return next();
		const site = c.req.header("sec-fetch-site");
		const origin = c.req.header("origin");
		// Sec-Fetch-Site decides alone: a second domain in front of the server is not in OPERATOR_URL.
		// A client that sends neither header is no browser.
		const isOurs =
			site !== undefined
				? site === "same-origin"
				: origin === undefined || origin === new URL(c.req.url).origin || origin === operatorOrigin;
		if (!isOurs) return c.json({ error: "This request came from another site." }, 403);
		await next();
	});

	app.use("/mcp/*", mcpCredentials(deps));
	app.use("*", banCheck(deps));

	const defaultLimit = bodyLimit({
		maxSize: DEFAULT_MAX_BODY_BYTES,
		// Answers by itself: the status table has no 413, so a thrown error would become 400.
		onError: (c) => {
			if (!isMcpPath(c.req.path)) return c.json({ error: "The request body is too large." }, 413);
			const tooLarge = new CairnError("malformed_input", "request body exceeds size limit");
			return c.json(rpcError(null, tooLarge), 413);
		},
	});
	app.use("*", (c, next) =>
		hasOwnLimit(c.req.method, c.req.path) ? next() : defaultLimit(c, next),
	);

	// The one place that turns an error into an answer. A handler throws CairnError for a refusal;
	// anything else is a fault of the server: logged once, and answered without its text.
	app.onError((err, c) => {
		// A refusal of the framework, such as a body limit, brings its own answer.
		if (err instanceof HTTPException) return err.getResponse();
		const isRefusal = err instanceof CairnError;
		if (!isRefusal) logFault(deps.log, c, err);
		const known = isRefusal
			? err
			: new CairnError("internal_error", "internal error", { request_id: c.get("requestId") });
		const status = HTTP_STATUS[known.symbol] as ContentfulStatusCode;
		const path = c.req.path;
		if (isMcpPath(path)) return c.json(rpcError(null, known), status);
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
