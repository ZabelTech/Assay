// Environment config parsing with sensible defaults.

import type { IpLimits } from "./storage/ip_guard.repo.js";

export interface Config {
	port: number;
	dbPath: string;
	subject: string;
	operatorUrl: string;
	operatorType: "hosted" | "self_hosted" | "experimental";
	mailer: "capture" | "smtp";
	smtp: {
		host?: string;
		port?: number;
		secure?: boolean;
		user?: string;
		pass?: string;
		from?: string;
	};
	corsOrigins: string[];
	rateLimit: { window_ms: number; max: number };
	evidenceDir: string;
	wikiRepoDir: string;
	wikiSeedDir: string;
	corpusDir: string;
	// Header the reverse proxy sets to the real client address (Fly: `Fly-Client-IP`). Unset =
	// use the socket address. Only name a header the proxy overwrites, or clients can forge it.
	clientIpHeader?: string;
	ipLimits: IpLimits;
	// False = MCP answers token holders only. The protocol default is public.
	mcpPublic: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
	return {
		port: Number.parseInt(env.PORT ?? "3000", 10),
		dbPath: env.DB_PATH ?? "/data/cairn.db",
		subject: env.SUBJECT ?? "",
		operatorUrl: env.OPERATOR_URL ?? "http://localhost:3000",
		operatorType: (env.OPERATOR_TYPE ?? "self_hosted") as Config["operatorType"],
		mailer: (env.MAILER ?? "capture") as Config["mailer"],
		smtp: {
			host: env.SMTP_HOST,
			port: env.SMTP_PORT ? Number.parseInt(env.SMTP_PORT, 10) : undefined,
			secure: env.SMTP_SECURE === "true",
			user: env.SMTP_USER,
			pass: env.SMTP_PASS,
			from: env.SMTP_FROM,
		},
		// Default to same-origin only. Operators that need cross-origin access (recruiter
		// agents in a browser, hosted UI on a different host) MUST set CORS_ORIGINS
		// explicitly — defaulting to "*" would silently broaden the trust surface beyond
		// what most self-hosters want.
		corsOrigins: (env.CORS_ORIGINS ?? "")
			.split(",")
			.map((s) => s.trim())
			.filter((s) => s.length > 0),
		rateLimit: {
			window_ms: Number.parseInt(env.RATE_LIMIT_WINDOW_MS ?? "60000", 10),
			max: Number.parseInt(env.RATE_LIMIT_MAX ?? "60", 10),
		},
		evidenceDir: env.EVIDENCE_DIR ?? "/data/evidence",
		wikiRepoDir: env.WIKI_REPO_DIR ?? "/data/wiki-repo",
		wikiSeedDir: env.WIKI_SEED_DIR ?? "/app/wiki",
		corpusDir: env.CORPUS_DIR ?? "/data/candidate-corpus",
		clientIpHeader: env.CLIENT_IP_HEADER || undefined,
		ipLimits: {
			matches_per_day: limit(env, "IP_MATCHES_PER_DAY", 20),
			questions_per_day: limit(env, "IP_QUESTIONS_PER_DAY", 100),
			ban_after_violations: limit(env, "IP_BAN_AFTER_VIOLATIONS", 10),
			ban_hours: limit(env, "IP_BAN_HOURS", 24),
		},
		// Anything but "true" closes it, so a typo cannot leave it open.
		mcpPublic: (env.MCP_PUBLIC ?? "true") === "true",
	};
}

// Throws on anything but a whole number: NaN compares false with every count, which would silently
// switch the limit off.
function limit(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
	const raw = env[name];
	if (raw === undefined) return fallback;
	if (!/^\d+$/.test(raw.trim())) throw new Error(`${name} must be a whole number, got "${raw}"`);
	return Number(raw);
}
