// PROTOTYPE of server/src/config.ts. Not final code. It shows one zod schema keyed by variable name,
// errors that name every bad variable at once, and the mapping to the nested Config.
// Written against the zod 4 API. Import from "zod", as the code does.
import { z } from "zod/v4";
import { parseEmail } from "./domain/address.js";

type Raw = string | undefined;

// Builders: raw text from the environment -> typed value. A message states the rule and never repeats the value.
function whole(fallback: number, min: number, max = Number.MAX_SAFE_INTEGER) {
	return z
		.string()
		.optional()
		.transform((raw: Raw, ctx) => {
			if (raw === undefined) return fallback;
			const text = raw.trim();
			const n = /^\d+$/.test(text) ? Number(text) : Number.NaN;
			if (!Number.isSafeInteger(n) || n < min || n > max) {
				ctx.issues.push({
					code: "custom",
					message: `must be a whole number from ${min} to ${max}`,
					input: raw,
				});
				return z.NEVER;
			}
			return n;
		});
}

function flag(fallback: boolean) {
	return z
		.string()
		.optional()
		.transform((raw: Raw, ctx) => {
			if (raw === undefined) return fallback;
			if (raw === "true") return true;
			if (raw === "false") return false;
			ctx.issues.push({ code: "custom", message: "must be true or false", input: raw });
			return z.NEVER;
		});
}

// With a fallback an empty value is refused. Without one, empty means unset.
function oneOf<const T extends readonly string[]>(
	allowed: T,
): z.ZodType<T[number] | undefined, Raw>;
function oneOf<const T extends readonly string[]>(
	allowed: T,
	fallback: T[number],
): z.ZodType<T[number], Raw>;
function oneOf<const T extends readonly string[]>(
	allowed: T,
	fallback?: T[number],
): z.ZodType<T[number] | undefined, Raw> {
	return z
		.string()
		.optional()
		.transform((raw: Raw, ctx): T[number] | undefined => {
			if (raw === undefined || (raw === "" && fallback === undefined)) return fallback;
			if ((allowed as readonly string[]).includes(raw)) return raw as T[number];
			ctx.issues.push({
				code: "custom",
				message: `must be one of: ${allowed.join(", ")}`,
				input: raw,
			});
			return z.NEVER;
		});
}

// Free text. Empty means unset.
function text(): z.ZodType<string | undefined, Raw>;
function text(fallback: string): z.ZodType<string, Raw>;
function text(fallback?: string): z.ZodType<string | undefined, Raw> {
	return z
		.string()
		.optional()
		.transform((raw: Raw) => (raw === undefined || raw === "" ? fallback : raw));
}

// One mail address. Empty means unset. The spelling is kept: a stored subject may be in mixed case.
function address() {
	return z
		.string()
		.optional()
		.transform((raw: Raw, ctx) => {
			if (raw === undefined || raw === "") return undefined;
			try {
				parseEmail(raw);
				return raw;
			} catch {
				ctx.issues.push({ code: "custom", message: "must be one plain mail address", input: raw });
				return z.NEVER;
			}
		});
}

function baseUrl(fallback: string) {
	return z
		.string()
		.optional()
		.transform((raw: Raw, ctx) => {
			const value = raw ?? fallback;
			const url = URL.canParse(value) ? new URL(value) : undefined;
			const ok =
				url !== undefined &&
				(url.protocol === "http:" || url.protocol === "https:") &&
				url.pathname === "/" &&
				url.search === "" &&
				url.hash === "" &&
				url.username === "" &&
				url.password === "";
			if (!ok) {
				ctx.issues.push({
					code: "custom",
					message: "must be an http or https address without path, query, fragment or credentials",
					input: raw,
				});
				return z.NEVER;
			}
			return url.origin; // no trailing slash
		});
}

function origins() {
	return z
		.string()
		.optional()
		.transform((raw: Raw, ctx) => {
			const list = (raw ?? "")
				.split(",")
				.map((entry) => entry.trim())
				.filter((entry) => entry.length > 0);
			for (const entry of list) {
				const url = URL.canParse(entry) ? new URL(entry) : undefined;
				if (!url || !/^https?:$/.test(url.protocol) || url.origin !== entry) {
					ctx.issues.push({
						code: "custom",
						message: "must be a comma-separated list of origins such as https://app.example.com",
						input: raw,
					});
					return z.NEVER;
				}
			}
			return list;
		});
}

export const OPERATOR_TYPES = ["hosted", "self_hosted", "experimental"] as const;
export const MAILERS = ["off", "smtp"] as const;
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

// One key per environment variable. The key is the variable name.
export const SETTINGS = z.object({
	PORT: whole(3000, 0, 65535),
	DB_PATH: text("/data/cairn.db"),
	SUBJECT: address(),
	OPERATOR_URL: baseUrl("http://localhost:3000"),
	OPERATOR_TYPE: oneOf(OPERATOR_TYPES, "self_hosted"),
	MAILER: oneOf(MAILERS, "off"),
	SMTP_HOST: text(),
	SMTP_PORT: whole(25, 1, 65535),
	SMTP_SECURE: flag(false),
	SMTP_USER: text(),
	SMTP_PASS: text(),
	SMTP_FROM: address(),
	CORS_ORIGINS: origins(),
	RATE_LIMIT_WINDOW_MS: whole(60_000, 1),
	RATE_LIMIT_MAX: whole(60, 1),
	CLIENT_IP_HEADER: text(),
	IP_MATCHES_PER_DAY: whole(20, 0),
	IP_QUESTIONS_PER_DAY: whole(100, 0),
	MCP_PUBLIC: flag(true),
	ANTHROPIC_API_KEY: text(),
	LLM_MODEL: text(),
	LLM_EFFORT: oneOf(EFFORTS),
});

export type Settings = z.output<typeof SETTINGS>;

export class ConfigError extends Error {
	constructor(readonly problems: string[]) {
		super(`Invalid configuration:\n${problems.map((p) => `  ${p}`).join("\n")}`);
		this.name = "ConfigError";
	}
}

// Parses the flat settings. Throws one ConfigError that lists every bad variable.
export function parseSettings(env: Record<string, string | undefined>): Settings {
	const result = SETTINGS.safeParse(env);
	const problems = result.success
		? []
		: result.error.issues.map((i) => `${String(i.path[0])} ${i.message}`);
	// Rules that span two settings. Checked on the raw values so that they are reported in the same pass.
	const set = (name: string) => env[name] !== undefined && env[name] !== "";
	if (env.MAILER === "smtp" && !set("SMTP_HOST"))
		problems.push("SMTP_HOST is required when MAILER=smtp");
	if (set("SMTP_USER") !== set("SMTP_PASS"))
		problems.push("SMTP_USER and SMTP_PASS must be set together");
	if (problems.length > 0 || !result.success) throw new ConfigError(problems);
	return result.data;
}

export interface Config {
	port: number;
	dbPath: string;
	subject: string;
	operatorUrl: string;
	operatorType: (typeof OPERATOR_TYPES)[number];
	// Present only when MAILER is smtp. Same shape as SmtpConfig in adapters/mailer.ts.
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
	clientIpHeader?: string;
	ipLimits: {
		matches_per_day: number;
		questions_per_day: number;
	};
	mcpPublic: boolean;
	llm: { apiKey?: string; model?: string; effort?: (typeof EFFORTS)[number] };
}

// The only reader of process.env. One line per field, no parsing here.
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
	const s = parseSettings(env);
	return {
		port: s.PORT,
		dbPath: s.DB_PATH,
		subject: s.SUBJECT ?? "",
		operatorUrl: s.OPERATOR_URL,
		operatorType: s.OPERATOR_TYPE,
		smtp:
			s.MAILER === "smtp" && s.SMTP_HOST !== undefined
				? {
						host: s.SMTP_HOST,
						port: s.SMTP_PORT,
						secure: s.SMTP_SECURE,
						user: s.SMTP_USER,
						pass: s.SMTP_PASS,
						from: s.SMTP_FROM ?? `no-reply@${new URL(s.OPERATOR_URL).hostname}`,
					}
				: undefined,
		corsOrigins: s.CORS_ORIGINS,
		rateLimit: { window_ms: s.RATE_LIMIT_WINDOW_MS, max: s.RATE_LIMIT_MAX },
		clientIpHeader: s.CLIENT_IP_HEADER,
		ipLimits: {
			matches_per_day: s.IP_MATCHES_PER_DAY,
			questions_per_day: s.IP_QUESTIONS_PER_DAY,
		},
		mcpPublic: s.MCP_PUBLIC,
		llm: { apiKey: s.ANTHROPIC_API_KEY, model: s.LLM_MODEL, effort: s.LLM_EFFORT },
	};
}
