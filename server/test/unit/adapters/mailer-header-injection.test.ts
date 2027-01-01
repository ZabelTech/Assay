// Mailer header-injection guard.
import { describe, expect, it } from "vitest";
import { SmtpMailer, assertSafeMailHeaders } from "../../../src/adapters/mailer.js";
import { CaptureMailer } from "../../doubles/mailer.js";

const NOT_ONE_PLAIN_ADDRESS = [
	"a@evil.test(stripe.test)",
	"stripe.test:a@evil.test;",
	"<a@evil.test>",
	"bob@stripe.test,eve",
	"../../x@y.test",
	"a@stripe.test;b",
	'"x"<a@evil.test>',
	"a@stripe.test,<b%40evil.test>",
	"a@stripe.test>",
	"bob@-acme.test",
	"bob@acme..test",
	"x@stripe.test@evil.test",
	"bob@stripe.test, eve@evil.test",
	"not-an-email",
];

describe("mailer CRLF injection guard", () => {
	it("rejects newlines in `to`", async () => {
		// WHY: a `to` like "user@example.com\nBcc: attacker@evil.com" is the
		// classic SMTP header-injection vector. nodemailer does not refuse every
		// form of it, so the adapter has to — invariant should hold for the
		// CaptureMailer used in tests too.
		const mailer = new CaptureMailer();
		await expect(
			mailer.send({
				to: "user@example.com\nBcc: attacker@evil.com",
				subject: "ok",
				body: "ok",
			}),
		).rejects.toThrow(/forbidden CR\/LF\/NUL/);
	});

	it("rejects carriage returns in `subject`", async () => {
		const mailer = new CaptureMailer();
		await expect(
			mailer.send({ to: "u@example.com", subject: "ok\rX-Injected: yes", body: "ok" }),
		).rejects.toThrow(/forbidden CR\/LF\/NUL/);
	});

	it("rejects NUL bytes", () => {
		expect(() =>
			assertSafeMailHeaders({ to: "u@example.com", subject: "x\0y", body: "ok" }),
		).toThrow(/forbidden CR\/LF\/NUL/);
	});

	it("allows newlines in `body` (bodies legitimately wrap)", async () => {
		const mailer = new CaptureMailer();
		await mailer.send({
			to: "u@example.com",
			subject: "Verify your endpoint",
			body: "Hi,\n\nClick the link below to verify.\n\nhttps://example.com/verify?challenge=abc\n",
		});
		expect(mailer.outbox().length).toBe(1);
	});
});

describe("the recipient of a mail", () => {
	it("SmtpMailer refuses a recipient that is not one plain address, with the message of the guard", async () => {
		// Port 1 on the loopback address refuses the connection, so a bare `rejects.toThrow()` would
		// pass without any guard. The message proves that the guard refused.
		const smtp = new SmtpMailer({ host: "127.0.0.1", port: 1, from: "no-reply@operator.test" });
		for (const to of NOT_ONE_PLAIN_ADDRESS) {
			await expect(smtp.send({ to, subject: "s", body: "b" }), to).rejects.toThrow(
				/one plain address/,
			);
		}
	});
	it("the capturing mailer applies the same rule, so a test cannot pass with a recipient that production refuses", async () => {
		const mailer = new CaptureMailer();
		await expect(
			mailer.send({ to: "bob@stripe.test, eve@evil.test", subject: "s", body: "b" }),
		).rejects.toThrow(/one plain address/);
		await mailer.send({ to: "Bob@Acme.test", subject: "s", body: "b" });
		expect(mailer.outbox().map((mail) => mail.to)).toEqual(["Bob@Acme.test"]);
	});
});
