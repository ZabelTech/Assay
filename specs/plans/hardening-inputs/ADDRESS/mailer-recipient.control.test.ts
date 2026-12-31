// To be added to server/test/unit/adapters/mailer-header-injection.test.ts.
import { describe, expect, it } from "vitest";
import { CaptureMailer, SmtpMailer } from "../../../src/adapters/mailer.js";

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

describe("the recipient of a mail", () => {
	it("SmtpMailer refuses a recipient that is not one plain address, with the message of the guard", async () => {
		// Port 1 on the loopback address refuses the connection, so a bare `rejects.toThrow()` would
		// pass without any guard. The message proves that the guard refused.
		const smtp = new SmtpMailer({ host: "127.0.0.1", port: 1, from: "no-reply@operator.test" });
		for (const to of NOT_ONE_PLAIN_ADDRESS) {
			await expect(smtp.send({ to, subject: "s", body: "b" }), to).rejects.toThrow(/one plain address/);
		}
	});
	it("the capturing mailer applies the same rule, so a test cannot pass with a recipient that production refuses", async () => {
		const mailer = new CaptureMailer();
		await expect(mailer.send({ to: "bob@stripe.test, eve@evil.test", subject: "s", body: "b" })).rejects.toThrow(/one plain address/);
		await mailer.send({ to: "Bob@Acme.test", subject: "s", body: "b" });
		expect(mailer.outbox().map((mail) => mail.to)).toEqual(["Bob@Acme.test"]);
	});
});
