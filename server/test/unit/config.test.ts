// Settings: every setting is parsed, mapped and documented in one place.
// WHY: a setting that is misspelt must stop the start and name the variable. A setting that is
// silently replaced by a default changes limits, mail or access without anyone noticing.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as config from "../../src/config.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "../../src");
const ROOT = join(HERE, "../../..");
const loadConfig = config.loadConfig as (env: Record<string, string | undefined>) => any;

// Every setting stands in exactly one kind. A new setting adds its name here.
const KINDS: Record<string, string[]> = {
	number: [
		"PORT",
		"SHUTDOWN_GRACE_SECONDS",
		"SMTP_PORT",
		"RATE_LIMIT_WINDOW_MS",
		"RATE_LIMIT_MAX",
		"IP_MATCHES_PER_DAY",
		"IP_QUESTIONS_PER_DAY",
		"MATCHES_PER_DAY_TOTAL",
		"QUESTIONS_PER_DAY_TOTAL",
		"QUERY_ANSWERS_PER_DAY_TOTAL",
		"MATCH_RETENTION_DAYS",
		"MATCH_MAX_DB_MB",
	],
	flag: ["SMTP_SECURE", "MCP_PUBLIC"],
	choice: ["OPERATOR_TYPE", "MAILER", "LLM_EFFORT"],
	url: ["OPERATOR_URL"],
	hostNames: ["OLD_HOSTS"],
	origins: ["CORS_ORIGINS"],
	address: ["SUBJECT", "SMTP_FROM"],
	commit: ["GIT_SHA"],
	// Pinned: free text cannot be checked. Adding a name here needs a reason in the review.
	text: [
		"DB_PATH",
		"SMTP_HOST",
		"SMTP_USER",
		"SMTP_PASS",
		"CLIENT_IP_HEADER",
		"ANTHROPIC_API_KEY",
		"LLM_MODEL",
	],
};

// Values that a careless parser accepts: Number("") is 0, Number("1e3") is 1000, parseInt("20/day") is 20.
const JUNK: Record<string, string[]> = {
	number: ["", "ten", "20/day", "-1", "1.5", "1e3", "0x10", "99999999999999999999"],
	flag: ["", "TRUE", "True", "yes", "1", "0", "on", "off"],
	commit: ["v0.1.0", "ABCDEF1", "abc12", "a".repeat(41)],
	choice: ["nonsense"],
	url: [
		"",
		"not a url",
		"x.example",
		"ftp://x.example",
		"https://x.example/base",
		"https://x.example?a=1",
		"https://x.example/#top",
		"https://user:pw@x.example",
	],
	origins: [
		"*",
		"example.com",
		"https://a.example/",
		"https://a.example/path",
		"https://a.example,nonsense",
		"ftp://a.example",
	],
	hostNames: [
		"https://old.example",
		"old.example/",
		"old.example:8080",
		"Old.example",
		"*",
		"*.old.example",
		"a@old.example",
		"old.example?x",
		"old example",
		"old.example;b",
		"old..example",
		"-old.example",
	],
	address: [
		"alice",
		"alice@example",
		"alice@example.com, bob@example.com",
		"<alice@example.com>",
		"Alice <alice@example.com>",
		"alice@example.com\r\nBcc: bob@example.com",
	],
};
const OUT_OF_RANGE: Record<string, string[]> = {
	PORT: ["65536"],
	SHUTDOWN_GRACE_SECONDS: ["0", "301"],
	SMTP_PORT: ["0", "65536"],
	RATE_LIMIT_WINDOW_MS: ["0"],
	RATE_LIMIT_MAX: ["0"],
	MATCH_RETENTION_DAYS: ["0"],
	MATCH_MAX_DB_MB: ["0"],
};
const WRONG_CASE: Record<string, string[]> = {
	OPERATOR_TYPE: ["Hosted", "hostd", ""],
	MAILER: ["SMTP", "smpt", "capture", ""],
	LLM_EFFORT: ["HIGH", "extreme"],
};

function problemsOf(env: Record<string, string | undefined>): string[] {
	try {
		loadConfig(env);
	} catch (err) {
		const problems = (err as { problems?: unknown }).problems;
		return Array.isArray(problems)
			? (problems as string[])
			: [`<no problems list> ${(err as Error).message}`];
	}
	return [];
}

describe("settings: the class", () => {
	it("every setting of the schema stands in exactly one kind", () => {
		const listed = Object.values(KINDS).flat();
		expect(new Set(listed).size, "a name stands in two kinds").toBe(listed.length);
		expect([...listed].sort()).toEqual(Object.keys((config as any).SETTINGS?.shape ?? {}).sort());
	});

	const cases: [string, string][] = [];
	for (const [kind, names] of Object.entries(KINDS)) {
		for (const name of names) {
			for (const value of [
				...(JUNK[kind] ?? []),
				...(OUT_OF_RANGE[name] ?? []),
				...(WRONG_CASE[name] ?? []),
			]) {
				cases.push([name, value]);
			}
		}
	}
	it("has invalid settings to check", () => {
		expect(cases.length).toBeGreaterThan(0);
	});

	it.each(cases)("%s=%j stops the start and names the variable", (name, value) => {
		const problems = problemsOf({ [name]: value });
		expect(problems.filter((p) => p.startsWith(`${name} `))).toHaveLength(1);
	});

	it("names every bad variable in one error, and never repeats a value", () => {
		const problems = problemsOf({
			PORT: "abc",
			RATE_LIMIT_MAX: "sixty",
			MCP_PUBLIC: "1",
			OPERATOR_TYPE: "hostd",
			SMTP_PASS: "invented-secret-1",
			SMTP_USER: "",
			ANTHROPIC_API_KEY: "invented-secret-2",
		});
		for (const name of ["PORT", "RATE_LIMIT_MAX", "MCP_PUBLIC", "OPERATOR_TYPE", "SMTP_USER"]) {
			expect(
				problems.some((p) => p.startsWith(name)),
				name,
			).toBe(true);
		}
		const text = problems.join("\n");
		for (const value of ["abc", "sixty", "hostd", "invented-secret-1", "invented-secret-2"]) {
			expect(text).not.toContain(value);
		}
	});

	it("a rule over two settings names the setting to change", () => {
		expect(problemsOf({ MAILER: "smtp" }).some((p) => p.startsWith("SMTP_HOST "))).toBe(true);
		expect(
			problemsOf({ SMTP_PASS: "x" }).some(
				(p) => p.includes("SMTP_USER") && p.includes("SMTP_PASS"),
			),
		).toBe(true);
		expect(
			problemsOf({ MAILER: "smtp", SMTP_HOST: "mail.example", SMTP_USER: "u", SMTP_PASS: "p" }),
		).toEqual([]);
	});

	it("refuses the operator's host among old hosts, even when its URL has a port", () => {
		// A redirect to the current host would repeat indefinitely.
		expect(
			problemsOf({ OPERATOR_URL: "https://CV.example:8443", OLD_HOSTS: "old.example,cv.example" }),
		).toEqual(["OLD_HOSTS must exclude the host of OPERATOR_URL"]);
		expect(problemsOf({ OLD_HOSTS: "localhost", PORT: "bad" })).toContain(
			"OLD_HOSTS must exclude the host of OPERATOR_URL",
		);
	});
});

describe("settings: values", () => {
	// WHY: a setting that is parsed but never reaches Config has no effect, silently.
	const OTHER: Record<string, string> = {
		PORT: "8080",
		GIT_SHA: "abcdef1",
		SHUTDOWN_GRACE_SECONDS: "30",
		DB_PATH: "/var/lib/other.db",
		SUBJECT: "bob@example.com",
		OPERATOR_URL: "https://cv.example",
		OLD_HOSTS: "old.example, older.example,,",
		OPERATOR_TYPE: "hosted",
		MAILER: "smtp",
		SMTP_HOST: "mail.example",
		SMTP_PORT: "587",
		SMTP_SECURE: "true",
		SMTP_USER: "the-user",
		SMTP_PASS: "the-pass",
		SMTP_FROM: "cv@cv.example",
		CORS_ORIGINS: "https://a.example",
		RATE_LIMIT_WINDOW_MS: "1000",
		RATE_LIMIT_MAX: "5",
		CLIENT_IP_HEADER: "Fly-Client-IP",
		IP_MATCHES_PER_DAY: "1",
		IP_QUESTIONS_PER_DAY: "2",
		MATCHES_PER_DAY_TOTAL: "3",
		QUESTIONS_PER_DAY_TOTAL: "4",
		QUERY_ANSWERS_PER_DAY_TOTAL: "5",
		MATCH_RETENTION_DAYS: "7",
		MATCH_MAX_DB_MB: "1",
		MCP_PUBLIC: "false",
		ANTHROPIC_API_KEY: "invented-key",
		LLM_MODEL: "model-a",
		LLM_EFFORT: "low",
	};

	it("maps every setting to its field: all set, the whole configuration compared", () => {
		expect(Object.keys(OTHER)).toEqual(Object.keys((config as any).SETTINGS.shape));
		expect(loadConfig(OTHER)).toEqual({
			port: 8080,
			buildCommit: "abcdef1",
			shutdownGraceMs: 30_000,
			dbPath: "/var/lib/other.db",
			subject: "bob@example.com",
			operatorUrl: "https://cv.example",
			oldHosts: ["old.example", "older.example"],
			operatorType: "hosted",
			smtp: {
				host: "mail.example",
				port: 587,
				secure: true,
				user: "the-user",
				pass: "the-pass",
				from: "cv@cv.example",
			},
			corsOrigins: ["https://a.example"],
			rateLimit: { window_ms: 1000, max: 5 },
			clientIpHeader: "Fly-Client-IP",
			ipLimits: {
				matches_per_day: 1,
				questions_per_day: 2,
				matches_per_day_total: 3,
				questions_per_day_total: 4,
				answers_per_day_total: 5,
			},
			matchRetentionDays: 7,
			matchMaxDbBytes: 1024 ** 2,
			mcpPublic: false,
			llm: { apiKey: "invented-key", model: "model-a", effort: "low" },
		});
	});

	it("no key of the schema is without effect: each one alone changes the configuration", () => {
		const base = { MAILER: "smtp", SMTP_HOST: "first.example", SMTP_USER: "u", SMTP_PASS: "p" };
		const other = { ...OTHER, MAILER: "off", SMTP_HOST: "second.example" };
		const before = JSON.stringify(loadConfig(base));
		for (const key of Object.keys((config as any).SETTINGS.shape)) {
			expect(
				JSON.stringify(loadConfig({ ...base, [key]: (other as Record<string, string>)[key] })),
				key,
			).not.toBe(before);
		}
	});

	it("an empty environment gives the documented defaults", () => {
		expect(loadConfig({})).toEqual({
			port: 3000,
			buildCommit: undefined,
			shutdownGraceMs: 8000,
			dbPath: "/data/cairn.db",
			subject: "",
			operatorUrl: "http://localhost:3000",
			oldHosts: [],
			operatorType: "self_hosted",
			smtp: undefined,
			corsOrigins: [],
			rateLimit: { window_ms: 60000, max: 60 },
			clientIpHeader: undefined,
			ipLimits: {
				matches_per_day: 20,
				questions_per_day: 100,
				matches_per_day_total: 50,
				questions_per_day_total: 250,
				answers_per_day_total: 250,
			},
			matchRetentionDays: 90,
			matchMaxDbBytes: 500 * 1024 ** 2,
			mcpPublic: true,
			llm: { apiKey: undefined, model: undefined, effort: undefined },
		});
	});

	it("an empty value means unset for free text, addresses, LLM_EFFORT, CORS_ORIGINS, GIT_SHA and OLD_HOSTS", () => {
		// WHY: `docker run -e ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY` passes an empty string when the host has none.
		const empty = Object.fromEntries(
			[...KINDS.text!, ...KINDS.address!, "LLM_EFFORT", "CORS_ORIGINS", "GIT_SHA", "OLD_HOSTS"].map(
				(name) => [name, ""],
			),
		);
		expect(loadConfig(empty)).toEqual(loadConfig({}));
	});

	it("reads good values of every kind", () => {
		const cfg = loadConfig({
			PORT: "0",
			RATE_LIMIT_MAX: "5",
			SMTP_SECURE: "true",
			OPERATOR_TYPE: "hosted",
			LLM_EFFORT: "xhigh",
			MAILER: "smtp",
			SMTP_HOST: "mail.example",
			OPERATOR_URL: "https://cv.example:8443",
			CORS_ORIGINS: "https://a.example, https://b.example:8080,,",
			CLIENT_IP_HEADER: "Fly-Client-IP",
			ANTHROPIC_API_KEY: "invented-key",
			LLM_MODEL: "model-a",
		});
		expect(cfg.port).toBe(0);
		expect(cfg.rateLimit.max).toBe(5);
		expect(cfg.operatorType).toBe("hosted");
		expect(cfg.llm).toEqual({ apiKey: "invented-key", model: "model-a", effort: "xhigh" });
		expect(cfg.corsOrigins).toEqual(["https://a.example", "https://b.example:8080"]);
		expect(cfg.clientIpHeader).toBe("Fly-Client-IP");
		// WHY: the sender must be a mail domain. `URL.host` would add the port.
		expect(cfg.smtp).toEqual({
			host: "mail.example",
			port: 25,
			secure: true,
			user: undefined,
			pass: undefined,
			from: "no-reply@cv.example",
		});
		// WHY: mail settings without the switch must not send mail by accident.
		expect(loadConfig({ SMTP_HOST: "mail.example", SMTP_PORT: "587" }).smtp).toBeUndefined();
	});

	it("keeps the spelling of an address", () => {
		// WHY: a database may hold the subject in mixed case; a rewritten setting would look like another person.
		expect(loadConfig({ SUBJECT: "Alice@Example.com" }).subject).toBe("Alice@Example.com");
	});

	it("stores OPERATOR_URL without a trailing slash", () => {
		// WHY: every link is built as `${operatorUrl}/path`. A slash at the end gives //mcp, which answers 404.
		expect(loadConfig({ OPERATOR_URL: "https://x.example/" }).operatorUrl).toBe(
			"https://x.example",
		);
		expect(loadConfig({ OPERATOR_URL: "http://localhost:3000/" }).operatorUrl).toBe(
			"http://localhost:3000",
		);
	});

	it("the values that fly.toml and the Dockerfile set are accepted", () => {
		// WHY: a rule that refuses a deployed value stops the next deploy.
		const fly = readFileSync(join(ROOT, "fly.toml"), "utf8");
		const block = fly.slice(fly.indexOf("[env]") + 5).split(/\n\[/)[0]!;
		const flyEnv = Object.fromEntries(
			[...block.matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*"([^"]*)"/gm)].map((m) => [m[1]!, m[2]!]),
		);
		expect(Object.keys(flyEnv).length).toBeGreaterThan(0);
		expect(problemsOf(flyEnv)).toEqual([]);
		const docker = readFileSync(join(ROOT, "Dockerfile"), "utf8");
		const buildArgs = new Set(
			[...docker.matchAll(/^ARG[ \t]+([A-Z][A-Z0-9_]*)(?=[=\s]|$)/gm)].map((m) => m[1]),
		);
		const dockerEnv = Object.fromEntries(
			[...docker.matchAll(/^ENV\s+([A-Z][A-Z0-9_]*)=(\S+)/gm)]
				// A matching ARG supplies the value at build time, so there is no literal to validate.
				.filter((m) => m[2] !== `$${m[1]}` || !buildArgs.has(m[1]))
				.map((m) => [m[1]!, m[2]!]),
		);
		expect(Object.keys(dockerEnv)).toContain("DB_PATH");
		expect(problemsOf(dockerEnv)).toEqual([]);
	});

	it("MCP is closed by false only, and a misspelling never opens it", () => {
		expect(loadConfig({}).mcpPublic).toBe(true);
		expect(loadConfig({ MCP_PUBLIC: "true" }).mcpPublic).toBe(true);
		expect(loadConfig({ MCP_PUBLIC: "false" }).mcpPublic).toBe(false);
		for (const value of ["False", "0", "off", "no", "1", "TRUE", ""]) {
			expect(() => loadConfig({ MCP_PUBLIC: value }), value).toThrow("MCP_PUBLIC");
		}
	});
});

function sourceFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? sourceFiles(path) : path.endsWith(".ts") ? [path] : [];
	});
}

describe("settings: one place", () => {
	it("only config.ts reads the environment", () => {
		const offenders = sourceFiles(SRC)
			.filter((file) => file !== join(SRC, "config.ts"))
			.flatMap((file) =>
				readFileSync(file, "utf8")
					.split("\n")
					.filter((line) =>
						/\bprocess\b[^\n]*\benv\b|\benv\b[^\n]*\bprocess\b|node:process|from\s+["']process["']|require\(\s*["']process["']\s*\)/.test(
							line,
						),
					)
					.map((line) => `${file.slice(SRC.length + 1)}: ${line.trim()}`),
			);
		expect(offenders).toEqual([]);
	});

	it("config.ts parses through the schema only", () => {
		const source = readFileSync(join(SRC, "config.ts"), "utf8");
		for (const banned of ["parseInt(", "Number.parseInt(", "z.coerce", " as Config["]) {
			expect(source, banned).not.toContain(banned);
		}
	});
});

describe("settings: the table in docs/configuration.md", () => {
	const show = (value: unknown) =>
		value === undefined || value === "" || (Array.isArray(value) && value.length === 0)
			? "unset"
			: String(value);

	it("has one row per setting, with the default of the schema and a meaning", () => {
		const rows = readFileSync(join(ROOT, "docs/configuration.md"), "utf8")
			.split("\n")
			.filter((line) => /^\|\s*`[A-Z][A-Z0-9_]*`\s*\|/.test(line))
			.map((line) =>
				line
					.split("|")
					.slice(1, -1)
					.map((cell) => cell.trim()),
			);
		const names = rows.map((cells) => cells[0]!.replaceAll("`", ""));
		expect(names, "rows in the order of the schema, each name once").toEqual(
			Object.keys((config as any).SETTINGS?.shape ?? {}),
		);
		const defaults = (config as any).parseSettings({});
		for (const cells of rows) {
			const name = cells[0]!.replaceAll("`", "");
			expect(cells, name).toHaveLength(3);
			expect(cells[1]!.replaceAll("`", ""), `default of ${name}`).toBe(show(defaults[name]));
			expect(cells[2]!.length, `meaning of ${name}`).toBeGreaterThan(10);
		}
	});
});
