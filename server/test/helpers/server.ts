// Test harness: the app that ships, built by composeApp from an explicit environment map, with an
// in-memory database and stand-ins for the ports that would leave the process. It never reads the
// environment of the test process. request() sends JSON-RPC through the same Hono pipeline real clients hit.
import type { Llm } from "../../src/adapters/llm.js";
import type { CapturedEmail, Mailer } from "../../src/adapters/mailer.js";
import type { PdfParser } from "../../src/adapters/pdf_parser.js";
import type { PublicFetch } from "../../src/adapters/public_fetch.js";
import type { LogLine } from "../../src/app.js";
import { composeApp } from "../../src/compose.js";
import { loadConfig } from "../../src/config.js";
import type { Claim } from "../../src/domain/types.js";
import { CaptureMailer } from "../doubles/mailer.js";
import { MockPdfParser } from "../doubles/pdf_parser.js";

export type TokenForm = "header" | "query" | "path";

type Composed = ReturnType<typeof composeApp>;

export interface BuildTestServerOpts {
	// Settings, by the names an operator uses. Merged over the defaults below.
	env?: Record<string, string>;
	// Ports. `mailer: null` passes no mailer, so the server wires what its settings say.
	mailer?: Mailer | null;
	llm?: Llm; // none by default, like a server without an API key
	pdfParser?: PdfParser;
	publicFetch?: PublicFetch;
	now?: () => number;
	version?: string;
	// State before the first request.
	subject?: string;
	subjectVerified?: boolean; // default true
	claims?: Claim[];
	// Older spellings of four settings, kept for the tests that use them. Each becomes its environment name.
	rateLimit?: { window_ms: number; max: number };
	ipLimits?: Record<string, number>;
	clientIpHeader?: string;
	mcpPublic?: boolean;
}

// `close` is the one composeApp returns, passed through, so a change of what closing means reaches every test.
export interface TestServer extends Omit<Composed, "mailer"> {
	subject: string;
	operatorUrl: string;
	mailer: CaptureMailer;
	pdfParser: MockPdfParser;
	logLines: LogLine[]; // what the server logged, collected instead of printed
	adminToken: string;
	issueToken(opts?: {
		expires_at?: string;
		audience_hint?: string;
		purpose?: string;
		revoked?: boolean;
	}): {
		token: string;
		token_id: string;
	};
	request(opts: {
		method: string;
		params?: unknown;
		id?: number | string;
		token?: string;
		tokenForm?: TokenForm;
		extraHeaders?: Record<string, string>;
		extraQuery?: Record<string, string>;
	}): Promise<{ status: number; body: any; headers: Record<string, string> }>;
	rawFetch(path: string, init?: RequestInit): Promise<Response>;
	adminFetch(path: string, init?: RequestInit & { noAuth?: boolean }): Promise<Response>;
	outbox(): CapturedEmail[];
}

export async function buildTestServer(opts: BuildTestServerOpts = {}): Promise<TestServer> {
	const env: Record<string, string> = {
		SUBJECT: opts.subject ?? "alice@example.com",
		DB_PATH: ":memory:",
		OPERATOR_URL: "https://test.invalid",
		...(opts.rateLimit && {
			RATE_LIMIT_WINDOW_MS: String(opts.rateLimit.window_ms),
			RATE_LIMIT_MAX: String(opts.rateLimit.max),
		}),
		...Object.fromEntries(
			Object.entries(opts.ipLimits ?? {}).map(([k, v]) => [`IP_${k.toUpperCase()}`, String(v)]),
		),
		...(opts.clientIpHeader && { CLIENT_IP_HEADER: opts.clientIpHeader }),
		...(opts.mcpPublic !== undefined && { MCP_PUBLIC: String(opts.mcpPublic) }),
		...opts.env,
	};
	const config = loadConfig(env);

	const mailer = new CaptureMailer();
	const pdfParser = new MockPdfParser();
	const logLines: LogLine[] = [];
	const composed = composeApp(config, {
		mailer: opts.mailer === null ? undefined : (opts.mailer ?? mailer),
		llm: opts.llm,
		pdfParser: opts.pdfParser ?? pdfParser,
		publicFetch:
			opts.publicFetch ??
			(async () => {
				throw new Error("no network in tests");
			}),
		now: opts.now,
		log: (line) => logLines.push(line),
		version: opts.version,
	});
	const { app, claims, tokens, subjects, adminTokens } = composed;

	const { token: adminToken } = adminTokens.issue();

	// Seed the subject row + current_subject pointer so the dynamic-subject MCP gate works
	// from the start. seedSubject is idempotent and does not flip verification state.
	subjects.seedSubject(config.subject);
	if (opts.subjectVerified ?? true) {
		subjects.markVerified(config.subject, { challenge_method: "click_through_link" });
	}
	for (const claim of opts.claims ?? []) {
		claims.insert(claim);
	}

	function buildUrl(
		token: string | undefined,
		form: TokenForm,
		extraQuery?: Record<string, string>,
	) {
		const url = new URL("http://localhost/mcp");
		if (token && form === "query") url.searchParams.set("t", token);
		if (extraQuery) {
			for (const [k, v] of Object.entries(extraQuery)) url.searchParams.set(k, v);
		}
		if (token && form === "path") {
			url.pathname = `/mcp/t/${token}`;
		}
		return url.toString();
	}

	return {
		...composed,
		subject: config.subject,
		operatorUrl: config.operatorUrl,
		mailer,
		pdfParser,
		logLines,
		adminToken,
		issueToken(o = {}) {
			return tokens.issue({
				expires_at: o.expires_at ?? new Date(Date.now() + 86400000).toISOString(),
				audience_hint: o.audience_hint,
				purpose: o.purpose,
				revoked: o.revoked ?? false,
			});
		},
		async request(req) {
			const form: TokenForm = req.tokenForm ?? "header";
			const url = buildUrl(req.token, form, req.extraQuery);
			const headers: Record<string, string> = {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				...(req.extraHeaders ?? {}),
			};
			if (req.token && form === "header") {
				headers.authorization = `Bearer ${req.token}`;
			}
			const body = JSON.stringify({
				jsonrpc: "2.0",
				id: req.id ?? 1,
				method: req.method,
				params: req.params,
			});
			const res = await app.fetch(new Request(url, { method: "POST", headers, body }));
			const text = await res.text();
			let parsed: any;
			try {
				parsed = JSON.parse(text);
			} catch {
				parsed = text;
			}
			// For tools/call, MCP wraps tool output in { content, structuredContent }.
			// Unwrap structuredContent into `result` so tests can read result.claims directly.
			if (req.method === "tools/call" && parsed?.result?.structuredContent) {
				parsed.result = parsed.result.structuredContent;
			}
			const outHeaders: Record<string, string> = {};
			res.headers.forEach((v, k) => {
				outHeaders[k] = v;
			});
			return { status: res.status, body: parsed, headers: outHeaders };
		},
		async rawFetch(path, init) {
			return app.fetch(new Request(`http://localhost${path}`, init));
		},
		async adminFetch(path, init = {}) {
			const { noAuth, headers, ...rest } = init as RequestInit & { noAuth?: boolean };
			const merged = new Headers(headers);
			if (!noAuth && !merged.has("authorization")) {
				merged.set("authorization", `Bearer ${adminToken}`);
			}
			return app.fetch(new Request(`http://localhost${path}`, { ...rest, headers: merged }));
		},
		outbox() {
			return mailer.outbox();
		},
	};
}
