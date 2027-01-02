// The capturing mailer tests pass to the server. It keeps each mail instead of sending it, and applies
// the same guard as the mailer that ships.
import {
	type CapturedEmail,
	type Mailer,
	assertSafeMailHeaders,
} from "../../src/adapters/mailer.js";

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
