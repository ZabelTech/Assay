// The settings reach the parts they switch: mailer, start report, command line.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SmtpMailer } from "../../src/adapters/mailer.js";
import { runCli } from "../../src/cli/index.js";
import { composeApp } from "../../src/compose.js";
import { SETTINGS, loadConfig } from "../../src/config.js";
import { openDatabase } from "../../src/storage/db.js";
import { startSmtpSink } from "../helpers/smtp_sink.js";

const base = { SUBJECT: "alice@example.com", DB_PATH: ":memory:" };
const open: { close(): void }[] = [];
// No port is replaced. Only the log of faults is dropped, because two cases below cause one on purpose.
const compose = (env: Record<string, string>) => {
	const s = composeApp(loadConfig({ ...base, ...env }), { log: () => {} });
	open.push(s);
	return s;
};
afterEach(() => {
	for (const s of open.splice(0)) s.close();
	vi.unstubAllEnvs();
});

describe("wiring from settings", () => {
	it("without mail settings no mailer is wired and the mail route does not report success", async () => {
		const s = compose({});
		expect(s.mailer).toBeUndefined();
		expect(s.startReport.some((l) => l.startsWith("Mail is off"))).toBe(true);
		const { token } = s.adminTokens.issue();
		const res = await s.app.fetch(
			new Request("http://localhost/admin/api/subject/verify/start", {
				method: "POST",
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
				body: "{}",
			}),
		);
		expect(res.status).toBeGreaterThanOrEqual(500);
	});

	it("without mail settings the endorsement request does not report success either", async () => {
		const s = compose({});
		s.subjects.markVerified("alice@example.com", { challenge_method: "click_through_link" });
		const { token } = s.adminTokens.issue();
		const res = await s.app.fetch(
			new Request("http://localhost/admin/api/endorsement/solicit", {
				method: "POST",
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
				body: JSON.stringify({
					endorser_email: "carol@example.com",
					value: { summary: "worked with her" },
				}),
			}),
		);
		expect(res.status).toBeGreaterThanOrEqual(500);
	});

	it("without a model key and model the report says that assessments are off", () => {
		const off = (env: Record<string, string>) =>
			compose(env).startReport.some((l) => l.startsWith("Assessments are off"));
		expect(off({})).toBe(true);
		expect(off({ ANTHROPIC_API_KEY: "invented", LLM_MODEL: "model-a" })).toBe(false);
	});

	it("with MAILER=smtp the mail settings reach the wire", async () => {
		// WHY: an SmtpMailer built from silent defaults instead of the settings would still be an SmtpMailer.
		const sink = await startSmtpSink();
		try {
			const s = compose({
				MAILER: "smtp",
				SMTP_HOST: "127.0.0.1",
				SMTP_PORT: String(sink.port),
				OPERATOR_URL: "https://example.org",
			});
			const { token } = s.adminTokens.issue();
			const res = await s.app.fetch(
				new Request("http://localhost/admin/api/subject/verify/start", {
					method: "POST",
					headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
					body: "{}",
				}),
			);
			expect(res.status).toBe(202);
			expect(sink.mails).toHaveLength(1);
			expect(sink.mails[0]?.from).toContain("<no-reply@example.org>");
			expect(sink.mails[0]?.to).toEqual(["<alice@example.com>"]);
		} finally {
			await sink.close();
		}
	});

	it("with MAILER=smtp the SMTP mailer is wired", () => {
		const s = compose({
			MAILER: "smtp",
			SMTP_HOST: "127.0.0.1",
			OPERATOR_URL: "https://example.org",
		});
		expect(s.mailer).toBeInstanceOf(SmtpMailer);
	});

	it("the report holds the MCP line alone when nothing is off", () => {
		const s = compose({
			MAILER: "smtp",
			SMTP_HOST: "127.0.0.1",
			OPERATOR_URL: "https://example.org",
			ANTHROPIC_API_KEY: "invented",
			LLM_MODEL: "model-a",
		});
		expect(s.startReport).toEqual(["MCP answers callers without a token"]);
	});

	it("says whether MCP answers callers without a token, as the server then does", async () => {
		// WHY: an operator who reads the wrong line believes that an open endpoint is closed.
		for (const [value, line, status] of [
			["true", "MCP answers callers without a token", 200],
			["false", "MCP refuses callers without a token", 401],
		] as const) {
			const s = compose({ MCP_PUBLIC: value });
			expect(s.startReport.filter((l) => l.startsWith("MCP "))).toEqual([line]);
			const res = await s.app.fetch(
				new Request("http://localhost/mcp", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
				}),
			);
			expect(res.status, value).toBe(status);
		}
	});

	it("says that SUBJECT differs from the stored subject", () => {
		const dir = mkdtempSync(join(tmpdir(), "assay-cfg-"));
		try {
			const first = composeApp(
				loadConfig({ SUBJECT: "alice@example.com", DB_PATH: join(dir, "a.db") }),
			);
			first.close();
			const same = composeApp(
				loadConfig({ SUBJECT: "Alice@Example.com", DB_PATH: join(dir, "a.db") }),
			);
			expect(same.startReport.filter((l) => l.startsWith("SUBJECT"))).toEqual([]);
			same.close();
			const other = composeApp(
				loadConfig({ SUBJECT: "bob@example.com", DB_PATH: join(dir, "a.db") }),
			);
			expect(other.startReport.filter((l) => l.startsWith("SUBJECT"))).toHaveLength(1);
			other.close();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("warns about plain http on a public host only", () => {
		expect(
			compose({ OPERATOR_URL: "http://cv.example" }).startReport.some((l) =>
				l.startsWith("OPERATOR_URL"),
			),
		).toBe(true);
		for (const local of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
			expect(
				compose({ OPERATOR_URL: local }).startReport.some((l) => l.startsWith("OPERATOR_URL")),
				local,
			).toBe(false);
		}
	});

	it("a ban set by hand lasts 24 hours", () => {
		// WHY: the command has its own default. The rule for automatic bans must be free to go without it.
		const out: string[] = [];
		const db = openDatabase(":memory:");
		open.push(db);
		runCli(["ban", "add", "192.0.2.1"], {
			db,
			config: loadConfig({}),
			io: {
				stdout: (l) => out.push(l),
				stderr: () => {},
				exit: () => {
					throw new Error("exit");
				},
			},
		});
		expect(out).toEqual(["banned 192.0.2.1 for 24h"]);
	});

	it("the CLI prints a bad setting as one line and exits 1", () => {
		// WHY: runCli reads the environment of the test runner. Without clearing it, a setting in the developer's shell changes the result.
		for (const key of Object.keys(SETTINGS.shape)) vi.stubEnv(key, undefined);
		vi.stubEnv("RATE_LIMIT_MAX", "sixty");
		const err: string[] = [];
		let code: number | undefined;
		const db = openDatabase(":memory:");
		open.push(db);
		expect(() =>
			runCli(["claim", "list"], {
				db,
				io: {
					stdout: () => {},
					stderr: (l) => err.push(l),
					exit: (c) => {
						code = c;
						throw new Error("exit");
					},
				},
			}),
		).toThrow("exit");
		expect(code).toBe(1);
		expect(err).toHaveLength(1);
		expect(err[0]).toContain("RATE_LIMIT_MAX");
	});

	it("the CLI prints a database that cannot be opened as one line and exits 1", () => {
		// WHY: a mistyped DB_PATH is the likeliest mistake on the command line, and a stack does not name it.
		const path = join(tmpdir(), "assay-no-such-folder", "a.db");
		const err: string[] = [];
		expect(() =>
			runCli(["claim", "list"], {
				config: loadConfig({ DB_PATH: path }),
				io: {
					stdout: () => {},
					stderr: (l) => err.push(l),
					exit: (c) => {
						throw new Error(`exit ${c}`);
					},
				},
			}),
		).toThrow("exit 1");
		expect(err).toHaveLength(1);
		expect(err[0]).toContain(`DB_PATH ${path}`);
	});
});
