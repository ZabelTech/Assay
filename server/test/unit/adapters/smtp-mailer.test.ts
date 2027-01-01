// SmtpMailer is what production sends with. No other test constructs it, so a new major of the
// mail library could change what reaches the wire without a red test.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SmtpMailer } from "../../../src/adapters/mailer.js";
import { type SmtpSink, startSmtpSink } from "../../helpers/smtp_sink.js";

describe("SmtpMailer against a local mail server", () => {
	let sink: SmtpSink;
	let mailer: SmtpMailer;
	beforeEach(async () => {
		sink = await startSmtpSink();
		mailer = new SmtpMailer({ host: "127.0.0.1", port: sink.port, from: "no-reply@example.com" });
	});
	afterEach(() => sink.close());

	it("delivers one message to exactly the address it was given", async () => {
		// WHY: verification and endorsement links are credentials; they must reach one mailbox.
		await mailer.send({
			to: "endorser@example.org",
			subject: "Please confirm",
			body: "first line\nsecond line",
		});
		expect(sink.mails).toHaveLength(1);
		const [mail] = sink.mails;
		expect(mail?.from).toContain("<no-reply@example.com>");
		expect(mail?.to).toEqual(["<endorser@example.org>"]);
		expect(mail?.data).toMatch(/^Subject: Please confirm\r$/m);
		expect(mail?.data).toMatch(/^To: endorser@example\.org\r$/m);
		expect(mail?.data).toContain("first line\r\nsecond line");
	});

	it("sends nothing when the address carries a line break", async () => {
		// WHY: a line break in a header lets a caller add a hidden recipient. The guard in
		// SmtpMailer.send must refuse before a connection is opened.
		await expect(
			mailer.send({
				to: "endorser@example.org\r\nBcc: thief@example.net",
				subject: "Please confirm",
				body: "x",
			}),
		).rejects.toThrow(/forbidden CR\/LF\/NUL/);
		expect(sink.mails).toHaveLength(0);
	});
});
