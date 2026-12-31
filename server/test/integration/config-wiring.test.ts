// The settings reach the parts they switch: the mailer.
import { afterEach, describe, expect, it } from "vitest";
import { SmtpMailer } from "../../src/adapters/mailer.js";
import { composeApp } from "../../src/compose.js";
import { loadConfig } from "../../src/config.js";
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
});

describe("wiring from settings", () => {
	it("without mail settings no mailer is wired and the mail route does not report success", async () => {
		const s = compose({});
		expect(s.mailer).toBeUndefined();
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
});
