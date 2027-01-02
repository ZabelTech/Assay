// Every setting is read, checked and given its default here. docs/configuration.md is the table for operators.
import { z } from "zod";
import { parseEmail } from "./domain/address.js";

type Env = Record<string, string | undefined>;

const REFUSED = Symbol("refused");

// One setting: raw text → typed value. `rule` is all that a refusal says, so the value, which may be
// a secret, cannot get into the message. `read` gets undefined for an unset name and supplies the
// fallback itself, because zod does not pass a `.default()` through the checks.
function setting<T>(rule: string, read: (raw: string | undefined) => T | typeof REFUSED) {
	return z
		.string()
		.optional()
		.transform((raw, ctx): T => {
			const value = read(raw);
			if (value !== REFUSED) return value;
			ctx.addIssue({ code: "custom", message: rule });
			return z.NEVER;
		});
}

function whole(fallback: number, min: number, max?: number) {
	const range = max === undefined ? `of at least ${min}` : `from ${min} to ${max}`;
	return setting(`must be a whole number ${range}`, (raw) => {
		if (raw === undefined) return fallback;
		// Digits only: Number() alone reads "" as 0 and "1e3" as 1000.
		const n = /^\d+$/.test(raw.trim()) ? Number(raw) : Number.NaN;
		return Number.isSafeInteger(n) && n >= min && n <= (max ?? n) ? n : REFUSED;
	});
}

// Any other spelling is refused, so that a typo neither opens nor closes anything.
function flag(fallback: boolean) {
	return setting("must be true or false", (raw) => {
		if (raw === undefined) return fallback;
		if (raw === "true") return true;
		if (raw === "false") return false;
		return REFUSED;
	});
}

// With a fallback an empty value is refused. Without one, empty means unset.
function oneOf<const T extends string, F extends T | undefined>(
	allowed: readonly T[],
	fallback: F,
) {
	return setting<T | F>(`must be one of: ${allowed.join(", ")}`, (raw) => {
		if (raw === undefined || (raw === "" && fallback === undefined)) return fallback;
		return allowed.find((a) => a === raw) ?? REFUSED;
	});
}

// Free text. Empty means unset: `docker run -e NAME=$NAME` passes an empty value when NAME is not set.
function text<F extends string | undefined>(fallback: F) {
	return setting<string | F>("must be text", (raw) => raw || fallback);
}

// One mail address, kept as typed: the database may hold the subject in mixed case. Empty means unset.
function address() {
	return setting("must be one plain mail address", (raw) => {
		if (!raw) return undefined;
		try {
			parseEmail(raw);
			return raw;
		} catch {
			return REFUSED;
		}
	});
}

function httpUrl(raw: string): URL | undefined {
	const url = URL.canParse(raw) ? new URL(raw) : undefined;
	return url && /^https?:$/.test(url.protocol) ? url : undefined;
}

// Every link is this value plus a path, so it is stored as the origin, without a slash at the end.
function baseUrl(fallback: string) {
	return setting(
		"must be an http or https address without path, query, fragment or credentials",
		(raw) => {
			const url = httpUrl(raw ?? fallback);
			if (!url || url.pathname !== "/") return REFUSED;
			return url.search || url.hash || url.username || url.password ? REFUSED : url.origin;
		},
	);
}

const HOST_NAME =
	/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/;

function hostNames() {
	return setting(
		"must be a comma-separated list of lowercase host names such as old.example.com",
		(raw) => {
			const list = (raw ?? "")
				.split(",")
				.map((entry) => entry.trim())
				.filter((entry) => entry.length > 0);
			return list.every(
				(entry) => HOST_NAME.test(entry) && httpUrl(`https://${entry}`)?.hostname === entry,
			)
				? list
				: REFUSED;
		},
	);
}

// Browsers send an origin in exactly one spelling, and the list is compared literally. That is also
// why * is refused: it would match nobody. Unset allows no other origin, because opening the server
// to other sites is a choice that the operator has to make.
function origins() {
	return setting(
		"must be a comma-separated list of origins such as https://app.example.com",
		(raw) => {
			const list = (raw ?? "")
				.split(",")
				.map((s) => s.trim())
				.filter((s) => s.length > 0);
			return list.every((entry) => httpUrl(entry)?.origin === entry) ? list : REFUSED;
		},
	);
}

const OPERATOR_TYPES = ["hosted", "self_hosted", "experimental"] as const;
const MAILERS = ["off", "smtp"] as const;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

// One key per environment variable, named like it.
export const SETTINGS = z.object({
	PORT: whole(3000, 0, 65535),
	GIT_SHA: setting("must be 7 to 40 lowercase hex characters, or unset", (raw) => {
		if (!raw) return undefined;
		return /^[0-9a-f]{7,40}$/.test(raw) ? raw : REFUSED;
	}),
	SHUTDOWN_GRACE_SECONDS: whole(8, 1, 300),
	DB_PATH: text("/data/cairn.db"),
	SUBJECT: address(),
	OPERATOR_URL: baseUrl("http://localhost:3000"),
	OLD_HOSTS: hostNames(),
	OPERATOR_TYPE: oneOf(OPERATOR_TYPES, "self_hosted"),
	MAILER: oneOf(MAILERS, "off"),
	SMTP_HOST: text(undefined),
	SMTP_PORT: whole(25, 1, 65535),
	SMTP_SECURE: flag(false),
	SMTP_USER: text(undefined),
	SMTP_PASS: text(undefined),
	SMTP_FROM: address(),
	CORS_ORIGINS: origins(),
	RATE_LIMIT_WINDOW_MS: whole(60_000, 1),
	RATE_LIMIT_MAX: whole(60, 1),
	CLIENT_IP_HEADER: text(undefined),
	IP_MATCHES_PER_DAY: whole(20, 0),
	IP_QUESTIONS_PER_DAY: whole(100, 0),
	MATCHES_PER_DAY_TOTAL: whole(50, 0),
	QUESTIONS_PER_DAY_TOTAL: whole(250, 0),
	QUERY_ANSWERS_PER_DAY_TOTAL: whole(250, 0),
	MATCH_RETENTION_DAYS: whole(90, 1),
	MATCH_MAX_DB_MB: whole(500, 1),
	MCP_PUBLIC: flag(true),
	ANTHROPIC_API_KEY: text(undefined),
	LLM_MODEL: text(undefined),
	LLM_EFFORT: oneOf(EFFORTS, undefined),
});

// What the operator has to change before a start can work: one line per problem, each beginning with
// the name of its setting.
export class ConfigError extends Error {
	constructor(readonly problems: string[]) {
		super(`invalid configuration: ${problems.join("; ")}`);
	}
}

// The path is no secret, and without it a mistyped folder is hard to see.
export function databaseError(path: string, err: unknown): ConfigError {
	const reason = err instanceof Error ? err.message : String(err);
	return new ConfigError([`DB_PATH ${path} cannot be opened: ${reason}`]);
}

export function parseSettings(env: Env): z.output<typeof SETTINGS> {
	const result = SETTINGS.safeParse(env);
	const problems = (result.error?.issues ?? []).map((i) => `${String(i.path[0])} ${i.message}`);
	// Rules over two settings read the raw values: zod skips checks on the object when a key has
	// failed, and one start has to report every problem.
	if (env.MAILER === "smtp" && !env.SMTP_HOST) {
		problems.push("SMTP_HOST is required when MAILER is smtp");
	}
	if (!env.SMTP_USER !== !env.SMTP_PASS) {
		problems.push("SMTP_USER and SMTP_PASS must be set together or not at all");
	}
	if (env.OLD_HOSTS) {
		const oldHosts = SETTINGS.shape.OLD_HOSTS.safeParse(env.OLD_HOSTS).data;
		const operatorUrl = SETTINGS.shape.OPERATOR_URL.safeParse(env.OPERATOR_URL).data;
		if (operatorUrl && oldHosts?.includes(new URL(operatorUrl).hostname)) {
			problems.push("OLD_HOSTS must exclude the host of OPERATOR_URL");
		}
	}
	if (!result.success || problems.length > 0) throw new ConfigError(problems);
	return result.data;
}

export interface Config {
	port: number;
	buildCommit?: string;
	// How long a stop waits for requests and assessments in flight.
	shutdownGraceMs: number;
	dbPath: string;
	subject: string;
	operatorUrl: string;
	oldHosts: string[];
	operatorType: (typeof OPERATOR_TYPES)[number];
	// Present only when MAILER is smtp.
	smtp?: {
		host: string;
		port: number;
		secure: boolean;
		user?: string;
		pass?: string;
		from: string;
	};
	corsOrigins: string[];
	rateLimit: { window_ms: number; max: number };
	// Header the reverse proxy sets to the real client address (Fly: `Fly-Client-IP`). Unset =
	// use the socket address. Only name a header the proxy overwrites, or clients can forge it.
	clientIpHeader?: string;
	ipLimits: {
		matches_per_day: number;
		questions_per_day: number;
		// Over all addresses: what bounds the bill of the model.
		matches_per_day_total: number;
		questions_per_day_total: number;
		answers_per_day_total: number;
	};
	matchRetentionDays: number;
	matchMaxDbBytes: number;
	// False = MCP answers token holders only. The protocol default is public.
	mcpPublic: boolean;
	llm: { apiKey?: string; model?: string; effort?: (typeof EFFORTS)[number] };
}

// The only reader of process.env. One line per field, no parsing here.
export function loadConfig(env: Env = process.env): Config {
	const s = parseSettings(env);
	return {
		port: s.PORT,
		buildCommit: s.GIT_SHA,
		shutdownGraceMs: s.SHUTDOWN_GRACE_SECONDS * 1000,
		dbPath: s.DB_PATH,
		subject: s.SUBJECT ?? "",
		operatorUrl: s.OPERATOR_URL,
		oldHosts: s.OLD_HOSTS,
		operatorType: s.OPERATOR_TYPE,
		smtp:
			s.MAILER === "smtp" && s.SMTP_HOST
				? {
						host: s.SMTP_HOST,
						port: s.SMTP_PORT,
						secure: s.SMTP_SECURE,
						user: s.SMTP_USER,
						pass: s.SMTP_PASS,
						// hostname, not host: a port does not belong in a mail domain.
						from: s.SMTP_FROM ?? `no-reply@${new URL(s.OPERATOR_URL).hostname}`,
					}
				: undefined,
		corsOrigins: s.CORS_ORIGINS,
		rateLimit: { window_ms: s.RATE_LIMIT_WINDOW_MS, max: s.RATE_LIMIT_MAX },
		clientIpHeader: s.CLIENT_IP_HEADER,
		ipLimits: {
			matches_per_day: s.IP_MATCHES_PER_DAY,
			questions_per_day: s.IP_QUESTIONS_PER_DAY,
			matches_per_day_total: s.MATCHES_PER_DAY_TOTAL,
			questions_per_day_total: s.QUESTIONS_PER_DAY_TOTAL,
			answers_per_day_total: s.QUERY_ANSWERS_PER_DAY_TOTAL,
		},
		matchRetentionDays: s.MATCH_RETENTION_DAYS,
		matchMaxDbBytes: s.MATCH_MAX_DB_MB * 1024 ** 2,
		mcpPublic: s.MCP_PUBLIC,
		llm: { apiKey: s.ANTHROPIC_API_KEY, model: s.LLM_MODEL, effort: s.LLM_EFFORT },
	};
}
