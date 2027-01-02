// A mail server for tests: it accepts every message on a local port and keeps it in memory.
// Nothing leaves the machine. It speaks only the commands a plain SMTP client sends.
import { type Server, createServer } from "node:net";

export interface SunkMail {
	from: string;
	to: string[];
	data: string;
}

export interface SmtpSink {
	port: number;
	mails: SunkMail[];
	close(): Promise<void>;
}

export async function startSmtpSink(): Promise<SmtpSink> {
	const mails: SunkMail[] = [];
	const server: Server = createServer((socket) => {
		let mail: SunkMail = { from: "", to: [], data: "" };
		let inData = false;
		let buffer = "";
		socket.setEncoding("utf8");
		socket.on("error", () => {});
		socket.write("220 sink ESMTP\r\n");
		socket.on("data", (chunk: string) => {
			buffer += chunk;
			for (;;) {
				if (inData) {
					const end = buffer.indexOf("\r\n.\r\n");
					if (end === -1) return;
					mail.data = buffer.slice(0, end);
					buffer = buffer.slice(end + 5);
					mails.push(mail);
					mail = { from: "", to: [], data: "" };
					inData = false;
					socket.write("250 queued\r\n");
					continue;
				}
				const eol = buffer.indexOf("\r\n");
				if (eol === -1) return;
				const line = buffer.slice(0, eol);
				buffer = buffer.slice(eol + 2);
				const command = line.toUpperCase();
				if (command.startsWith("MAIL FROM:")) mail.from = line.slice(10).trim();
				if (command.startsWith("RCPT TO:")) mail.to.push(line.slice(8).trim());
				if (command === "DATA") {
					inData = true;
					socket.write("354 end with a dot\r\n");
				} else if (command === "QUIT") {
					socket.end("221 bye\r\n");
				} else {
					socket.write("250 ok\r\n");
				}
			}
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (address === null || typeof address === "string") throw new Error("the sink has no port");
	return {
		port: address.port,
		mails,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}
