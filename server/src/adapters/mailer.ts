// Mailer adapter. CaptureMailer used in tests; SmtpMailer in production.
import nodemailer, { type Transporter } from "nodemailer";
import { parseEmail } from "../domain/address.js";

export interface CapturedEmail {
	to: string;
	subject: string;
	body: string;
}

export interface Mailer {
	send(email: CapturedEmail): Promise<void>;
}

// Header-injection defence. `to` and `subject` are emitted as RFC 5322 headers;
// a CR/LF/NUL byte in either lets a caller inject a Bcc or rewrite the From
// line. Body is unconstrained — bodies legitimately contain newlines.
// nodemailer does not do this for us: it folds the line break and parses what
// follows as more recipients, so `x\r\nBcc: <other@host>` is delivered to
// other@host (seen with 11.4.1). Some forms fail there because no valid address
// is left, but only this check refuses every one, before a connection is opened.
// The library also reads lists, comments and display names in `to` and mails only a
// part of the string, so the recipient passes the one address rule, whatever the
// installed mail library accepts.
export function assertSafeMailHeaders(email: CapturedEmail): void {
	for (const field of ["to", "subject"] as const) {
		const v = email[field];
		if (typeof v !== "string") {
			throw new Error(`mail ${field} must be a string`);
		}
		if (/[\r\n\0]/.test(v)) {
			throw new Error(`mail ${field} contains a forbidden CR/LF/NUL byte`);
		}
	}
	try {
		parseEmail(email.to);
	} catch {
		throw new Error("mail to must be one plain address");
	}
}

export class CaptureMailer implements Mailer {
	private box: CapturedEmail[] = [];

	async send(email: CapturedEmail): Promise<void> {
		assertSafeMailHeaders(email);
		this.box.push(email);
	}

	outbox(): CapturedEmail[] {
		return [...this.box];
	}

	clear(): void {
		this.box = [];
	}
}

export interface SmtpConfig {
	host: string;
	port: number;
	secure?: boolean;
	user?: string;
	pass?: string;
	from: string;
}

export class SmtpMailer implements Mailer {
	private transporter: Transporter;

	constructor(private config: SmtpConfig) {
		this.transporter = nodemailer.createTransport({
			host: config.host,
			port: config.port,
			secure: config.secure ?? false,
			auth: config.user && config.pass ? { user: config.user, pass: config.pass } : undefined,
		});
	}

	async send(email: CapturedEmail): Promise<void> {
		assertSafeMailHeaders(email);
		await this.transporter.sendMail({
			from: this.config.from,
			to: email.to,
			subject: email.subject,
			text: email.body,
		});
	}
}
