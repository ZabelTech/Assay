// MCP transport: the credential step and the Hono routes for /mcp with three token forms;
// JSON-RPC dispatch; rate limit; who gets an audit row. Also the ban check, which stands behind the
// credentials, and the fault line, which the app's last-resort handler shares.

import { randomBytes } from "node:crypto";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { z } from "zod";
import { CairnError } from "../domain/errors.js";
import { readIdentityResource } from "../resources/identity.js";
import { readSchemaResource } from "../resources/schema.js";
import { readServerInfoResource } from "../resources/server_info.js";
import type { AuditRepo } from "../storage/audit.repo.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { IpGuardRepo } from "../storage/ip_guard.repo.js";
import type { SubjectRepo } from "../storage/subject.repo.js";
import type { TokensRepo } from "../storage/tokens.repo.js";
import type { AnswerWriter } from "../tools/career_answer.js";
import type { RequestAuth, ToolContext } from "../tools/context.js";
import { handleGetClaim } from "../tools/get_claim.js";
import { handleListClaims } from "../tools/list_claims.js";
import { MAX_CLAIMS, MAX_QUERY_CHARS, handleQueryCareer } from "../tools/query_career.js";
import { extractToken } from "./auth.js";
import { clientIp } from "./client_ip.js";

// What the chain in front of the routes leaves for a handler: `c.get(name)`.
declare module "hono" {
	interface ContextVariableMap {
		// Made by the server, one per HTTP request. Log lines, audit rows and 500 answers carry it.
		requestId: string;
		// Who calls, or why the token does not count. Set on every path under /mcp.
		mcpAuth: RequestAuth | CairnError;
	}
}

// One JSON-RPC 2.0 message. What `params` holds is checked by the method that reads it.
const MessageZ = z.object({
	jsonrpc: z.literal("2.0"),
	id: z.union([z.string(), z.number()]).optional(),
	method: z.string(),
	params: z.record(z.string(), z.unknown()).optional(),
});
type RpcMessage = z.infer<typeof MessageZ>;

const PROTOCOL_VERSION = "2025-06-18";

const TOOLS = [
	{
		name: "query_career",
		description:
			"Answers a question about this person's career. selection.by says how. \"model\": a model wrote the first claim (attestation level derived) from the stored claims that follow it and that derived_from names; read those to check it, because the server cannot prove that the text is faithful to them. \"keywords\": no model answer, and selection.reason says why (off, no_claims, daily_total, timeout, model_error, no_answer). The result is then a keyword search: the stored claims whose text holds at least one word of information_needed as a whole word, best match first. A word that names a claim type, or its plural (project, projects, education, talks), also matches every claim of that type. Such a claim is a word match, not a judgement that it answers the question. An empty list means that no word matched, not that the person lacks the experience; visible_claims_by_type then says how many claims of each type you can read with list_claims and its type argument. Function words of English are ignored in the keyword search, so a question in another language also matches on its function words. max_claims counts the derived claim too.",
		inputSchema: {
			type: "object",
			properties: {
				information_needed: { type: "string", minLength: 1, maxLength: MAX_QUERY_CHARS },
				client: {
					type: "object",
					properties: {
						audience_email: { type: "string" },
						audience_hint: { type: "string" },
						role_context: { type: "string", maxLength: MAX_QUERY_CHARS },
					},
				},
				max_claims: { type: "integer", minimum: 1, maximum: MAX_CLAIMS },
			},
			required: ["information_needed"],
		},
	},
	{
		name: "list_claims",
		description: "Structured listing of claims with optional filters.",
		inputSchema: {
			type: "object",
			properties: {
				type: { type: "string" },
				since: { type: "string" },
				limit: { type: "integer", minimum: 1, maximum: 500 },
				cursor: { type: "string" },
			},
		},
	},
	{
		name: "get_claim",
		description: "Retrieve a single claim by id.",
		inputSchema: {
			type: "object",
			properties: { claim_id: { type: "string", minLength: 1 } },
			required: ["claim_id"],
		},
	},
];

const RESOURCES = [
	{ uri: "cairn://identity", name: "identity", description: "The subject's identity claim." },
	{ uri: "cairn://schema", name: "schema", description: "Schema version and JSON-LD context." },
	{
		uri: "cairn://server_info",
		name: "server_info",
		description: "Server metadata, per spec §10.3.",
	},
];

// What the MCP routes read. The app's deps object carries more.
export interface McpRouteDeps {
	operatorUrl: string;
	operatorType: "hosted" | "self_hosted" | "experimental";
	claims: ClaimsRepo;
	tokens: TokensRepo;
	audit: Pick<AuditRepo, "record">;
	subjects: SubjectRepo;
	rateLimit: { window_ms: number; max: number };
	ipGuard: IpGuardRepo;
	clientIpHeader?: string;
	mcpPublic: boolean;
	now: () => number;
	log: (line: { event: string } & Record<string, unknown>) => void;
	version: string;
	answers?: AnswerWriter;
}

// A fixed window per key, in memory: a restart gives every key a new window, and no more. What has
// to outlast a restart, the daily limits and the bans, is stored by IpGuardRepo.
export class RateLimiter {
	private buckets = new Map<string, { count: number; reset_at: number }>();
	private next_sweep = 0;

	constructor(
		private window_ms: number,
		private max: number,
	) {
		// Any other value would switch the limit off or block for ever.
		for (const [name, value] of Object.entries({ window_ms, max })) {
			if (!Number.isInteger(value) || value < 1) {
				throw new Error(`rate limit ${name} must be a whole number of at least 1`);
			}
		}
	}

	// Keys held at the moment.
	get size(): number {
		return this.buckets.size;
	}

	check(key: string, now: number): { ok: boolean; retry_after_seconds: number } {
		// Once per window: callers choose how many keys there are, and a sweep visits them all.
		if (now >= this.next_sweep) {
			for (const [k, bucket] of this.buckets) {
				if (bucket.reset_at <= now) this.buckets.delete(k);
			}
			this.next_sweep = now + this.window_ms;
		}
		const b = this.buckets.get(key);
		if (!b || b.reset_at <= now) {
			this.buckets.set(key, { count: 1, reset_at: now + this.window_ms });
			return { ok: true, retry_after_seconds: 0 };
		}
		b.count += 1;
		if (b.count > this.max) {
			return { ok: false, retry_after_seconds: Math.ceil((b.reset_at - now) / 1000) };
		}
		return { ok: true, retry_after_seconds: 0 };
	}
}

// Every answer under these paths is JSON-RPC, also the one to a fault or to an unknown path.
export function isMcpPath(path: string): boolean {
	return path === "/mcp" || path.startsWith("/mcp/");
}

// The pattern of the route, never the path: the path form of the address carries the token. The
// first match counts, because /mcp/t/:token/* also matches the plain path form. Method ALL is a
// middleware.
export function routeOf(c: Context): string {
	return matchedRoutes(c).find((r) => r.method !== "ALL")?.path ?? "(unmatched)";
}

// The one line for a fault of the server.
export function logFault(log: McpRouteDeps["log"], c: Context, err: unknown): void {
	log({
		event: "fault",
		request_id: c.get("requestId"),
		method: c.req.method,
		route: routeOf(c),
		error: err instanceof Error ? (err.stack ?? String(err)) : String(err),
	});
}

// Runs for every method and before a byte of the body is read, so that a closed server costs a
// stranger nothing and a route added under /mcp is closed too. 401 per §10.4.
export function mcpCredentials(
	deps: Pick<McpRouteDeps, "tokens" | "mcpPublic">,
): MiddlewareHandler {
	return async (c, next) => {
		const extracted = extractToken(c.req.raw);
		if (extracted.mismatch) {
			throw new CairnError("token_mismatch", "tokens disagree across transport forms");
		}
		const auth = resolveAuth(deps, extracted.token);
		if (!deps.mcpPublic && (auth instanceof CairnError || !auth.authenticated)) {
			c.header("WWW-Authenticate", "Bearer");
			throw auth instanceof CairnError
				? auth
				: new CairnError("token_invalid", "this server requires a token");
		}
		c.set("mcpAuth", auth);
		await next();
	};
}

// A ban is set by hand and blocks what a stranger can post: the recruiter API, and MCP without a
// valid token. Never a page, a token holder, the admin API or a mailed link, because people share
// addresses. One function, so that this rule stands in one place.
export function banCheck(
	deps: Pick<McpRouteDeps, "ipGuard" | "clientIpHeader" | "now">,
): MiddlewareHandler {
	return async (c, next) => {
		const path = c.req.path;
		const isMcp = isMcpPath(path);
		if (c.req.method !== "POST" || !(isMcp || path.startsWith("/api/"))) return next();
		if (isMcp) {
			const auth = c.get("mcpAuth");
			if (!(auth instanceof CairnError) && auth.authenticated) return next();
		}
		const now = deps.now();
		const ban = deps.ipGuard.activeBan(clientIp(c, deps.clientIpHeader), now);
		if (!ban) return next();
		if (!isMcp) return c.json({ error: "Your address is temporarily blocked." }, 403);
		const blocked = new CairnError("rate_limited", "this address is temporarily blocked", {
			retry_after_seconds: Math.ceil((ban.until - now) / 1000),
		});
		// Answers by itself: the status table gives this symbol 429, which stands for a spent limit.
		return c.json(rpcError(null, blocked), 403);
	};
}

// Tells the operator once that the log is full. From then on each new row removes an old one, and a
// line for each would bury the others.
function reportingAudit(deps: McpRouteDeps): McpRouteDeps["audit"] {
	let reported = false;
	return {
		record(entry) {
			const rows = deps.audit.record(entry);
			if (rows > 0 && !reported) {
				reported = true;
				deps.log({ event: "audit_rows_removed", rows });
			}
			return rows;
		},
	};
}

const SILENT_AUDIT: McpRouteDeps["audit"] = { record: () => 0 };

export function mountMcpRoutes(app: Hono, deps: McpRouteDeps): void {
	const limiter = new RateLimiter(deps.rateLimit.window_ms, deps.rateLimit.max);
	const dispatchDeps = { ...deps, audit: reportingAudit(deps) };

	// MCP transport: POST to /mcp, /mcp?t=, or /mcp/t/<token>
	const mcpHandler = async (c: Context) => {
		const raw = await c.req.text();
		const authResult: RequestAuth | CairnError = c.get("mcpAuth");

		let body: unknown;
		try {
			body = JSON.parse(raw);
		} catch {
			return c.json(rpcError(null, new CairnError("parse_error", "invalid JSON")), 200);
		}
		// Batches end here too: this revision of MCP has none.
		const message = MessageZ.safeParse(body);
		if (!message.success) {
			const invalid = new CairnError("invalid_request", "not a JSON-RPC 2.0 request");
			return c.json(rpcError(null, invalid), 200);
		}
		const payload = message.data;

		// After the handshake a client states the revision it speaks. `initialize` negotiates in its
		// body, and a client that states nothing is served.
		const revision = c.req.header("mcp-protocol-version");
		if (
			payload.method !== "initialize" &&
			revision !== undefined &&
			revision !== PROTOCOL_VERSION
		) {
			const unsupported = new CairnError(
				"invalid_request",
				`unsupported MCP-Protocol-Version, this server speaks ${PROTOCOL_VERSION}`,
			);
			return c.json(rpcError(payload.id ?? null, unsupported), 400);
		}

		// A message without an id is a notification: accepted, never answered and never run.
		if (payload.id === undefined) return c.body(null, 202);
		const id = payload.id;

		// Token errors are emitted ONLY for tools/call and identity resource reads
		// (the methods that return claim data). Discovery methods (initialize, tools/list,
		// resources/list, server_info/schema reads) treat invalid tokens as anonymous per §10:
		// capabilities and discovery surface MUST be identical regardless of auth state.
		if (authResult instanceof CairnError && returnsClaimData(payload)) {
			return c.json(rpcError(id, authResult), 200);
		}
		const auth: RequestAuth =
			authResult instanceof CairnError ? { authenticated: false, token_id: null } : authResult;

		const ip = clientIp(c, deps.clientIpHeader);
		// Every request for claim data counts: per token, or per address for a caller without one.
		if (returnsClaimData(payload)) {
			const rateKey = auth.token_id ?? `anon:${ip}`;
			const check = limiter.check(rateKey, deps.now());
			if (!check.ok) {
				return c.json(
					rpcError(
						id,
						new CairnError("rate_limited", "rate limit exceeded", {
							retry_after_seconds: check.retry_after_seconds,
						}),
					),
					200,
				);
			}
		}

		try {
			const result = await dispatch(dispatchDeps, payload, auth, c.get("requestId"), ip);
			return c.json({ jsonrpc: "2.0", id, result }, 200);
		} catch (err) {
			if (err instanceof CairnError) {
				return c.json(rpcError(id, err), 200);
			}
			logFault(deps.log, c, err);
			// The caller gets the id of that line and nothing of the cause.
			const fault = new CairnError("internal_error", "internal error", {
				request_id: c.get("requestId"),
			});
			return c.json(rpcError(id, fault), 200);
		}
	};

	for (const path of ["/mcp", "/mcp/t/:token", "/mcp/t/:token/*"]) {
		app.post(path, mcpHandler);
		// No event stream and no session is offered. A client asks for the stream with GET and reads
		// 405 as "not offered". By name and not with app.all: the log takes a route of method ALL for
		// a middleware. HEAD is answered as GET.
		app.on(["GET", "PUT", "PATCH", "DELETE"], path, (c) => c.body(null, 405, { Allow: "POST" }));
	}
}

function resolveAuth(
	deps: Pick<McpRouteDeps, "tokens">,
	token: string | undefined,
): RequestAuth | CairnError {
	if (!token) return { authenticated: false, token_id: null };
	const status = deps.tokens.check(token);
	switch (status.kind) {
		case "valid":
			return {
				authenticated: true,
				token_id: status.record.token_id,
				audience_hint: status.record.audience_hint,
				purpose: status.record.purpose,
			};
		case "expired":
			return new CairnError("token_expired", "token has expired");
		case "revoked":
			return new CairnError("token_revoked", "token has been revoked");
		case "invalid":
			return new CairnError("token_invalid", "token is unknown");
	}
}

async function dispatch(
	deps: McpRouteDeps,
	payload: RpcMessage,
	auth: RequestAuth,
	requestId: string,
	ip: string,
): Promise<unknown> {
	const method = payload.method;

	if (method === "ping") return {};
	if (method === "initialize") {
		return {
			protocolVersion: PROTOCOL_VERSION,
			capabilities: { tools: {}, resources: {} },
			serverInfo: { name: "cairn-server", version: deps.version },
		};
	}
	if (method === "tools/list") {
		return { tools: TOOLS };
	}
	if (method === "resources/list") {
		return { resources: RESOURCES };
	}
	// Built per request: the subject may have changed since the process started.
	const ctx: ToolContext = {
		subject: deps.subjects.currentSubject(),
		operatorUrl: deps.operatorUrl,
		claims: deps.claims,
		// Without a token a caller sees public claims only, so there is no disclosure to record, and a
		// row per call would let a stranger fill the disk.
		audit: auth.token_id ? deps.audit : SILENT_AUDIT,
		auth,
		requestId,
		ip,
		answers: deps.answers,
		now: deps.now,
	};

	if (method === "tools/call") {
		// Subject verification gate (§4.1).
		if (!deps.subjects.isVerified(ctx.subject)) {
			throw new CairnError("subject_unverified", "subject email not yet verified");
		}
		const { name, arguments: args } = payload.params ?? {};
		return await callTool(ctx, name, args);
	}
	if (method === "resources/read") {
		// Resources read does NOT require subject verification for server_info / schema
		// (these are bootstrap metadata), but identity DOES.
		const uri = payload.params?.uri;
		if (uri === "cairn://server_info") {
			return readServerInfoResource(deps);
		}
		if (uri === "cairn://schema") {
			return readSchemaResource();
		}
		if (uri === "cairn://identity") {
			if (!deps.subjects.isVerified(ctx.subject)) {
				throw new CairnError("subject_unverified", "subject email not yet verified");
			}
			return readIdentityResource(ctx);
		}
		throw new CairnError("malformed_input", `unknown resource uri: ${JSON.stringify(uri)}`);
	}
	throw new CairnError("method_not_found", `unknown method: ${method}`);
}

async function callTool(
	ctx: ToolContext,
	name: unknown,
	args: unknown,
): Promise<{
	content: { type: string; text: string }[];
	structuredContent: unknown;
	isError?: boolean;
}> {
	switch (name) {
		case "query_career": {
			const out = await handleQueryCareer(ctx, args);
			return wrapResult(out);
		}
		case "list_claims": {
			const out = await handleListClaims(ctx, args);
			return wrapResult(out);
		}
		case "get_claim": {
			const out = await handleGetClaim(ctx, args);
			return wrapResult(out);
		}
		default:
			throw new CairnError("malformed_input", `unknown tool: ${JSON.stringify(name)}`);
	}
}

function wrapResult(out: unknown) {
	return {
		content: [{ type: "text", text: JSON.stringify(out) }],
		structuredContent: out,
	};
}

// The one rule for which requests return claim data. Only these report a token error, and only these
// count against the rate limit.
function returnsClaimData(payload: RpcMessage): boolean {
	if (payload.method === "tools/call") return true;
	if (payload.method === "resources/read") {
		const uri = payload.params?.uri;
		// identity is the only resource that depends on subject verification + sees subject data.
		// schema and server_info are pure metadata and ignore token state.
		return uri === "cairn://identity";
	}
	return false;
}

export function rpcError(id: string | number | null, err: CairnError) {
	return { jsonrpc: "2.0", id, error: err.toRpcError() };
}

export function makeRequestId(): string {
	return `req_${randomBytes(8).toString("hex")}`;
}
