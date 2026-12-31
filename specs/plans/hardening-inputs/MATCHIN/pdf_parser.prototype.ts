// #7 PDF parsing abstraction. Tests use the mock where the PDF itself doesn't matter.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

export interface PdfParser {
	extractText(buffer: Buffer): Promise<string>;
}

export interface PdfLimits {
	timeoutMs: number;
	// Total memory of the parser process. Fits the 512 MB machine in fly.toml.
	memoryMb: number;
}

// Inline, so that it runs the same from dist, tsx and vitest. The child watches its own memory from
// the main thread; the parse runs in a worker thread of the child, because inflating is synchronous.
const PARSE = `
const { parentPort, workerData } = require("node:worker_threads");
import(workerData.unpdf).then(async ({ extractText, getDocumentProxy }) => {
	const pdf = await getDocumentProxy(new Uint8Array(workerData.pdf));
	const { text } = await extractText(pdf, { mergePages: true });
	parentPort.postMessage(text);
}).catch((err) => {
	// A plain Error: PDF.js's own error classes lose their message on the way out of the worker.
	setImmediate(() => { throw new Error(err.name + ": " + err.message); });
});
`;

const CHILD = `
const { Worker } = require("node:worker_threads");
const [unpdf, memoryMb] = process.argv.slice(1);
const chunks = [];
process.stdin.on("data", (c) => chunks.push(c)).on("end", () => {
	const done = (code, stream, text) => stream.write(text, () => process.exit(code));
	const worker = new Worker(${JSON.stringify(PARSE)}, { eval: true, workerData: { unpdf, pdf: Buffer.concat(chunks) } });
	worker.on("message", (text) => done(0, process.stdout, text));
	worker.on("error", (err) => done(1, process.stderr, err.message));
	setInterval(() => {
		if (process.memoryUsage.rss() > Number(memoryMb) * 1048576) done(1, process.stderr, "PDF needed more than " + memoryMb + " MB");
	}, 5);
});
`;

// Parses strangers' files. A few hundred KB can hold thousands of pages or inflate to gigabytes, so
// each file is parsed in its own short-lived process, one at a time. When it ends, the system has
// all of its memory back.
export class UnpdfParser implements PdfParser {
	private last: Promise<unknown> = Promise.resolve();

	constructor(private limits: PdfLimits = { timeoutMs: 15_000, memoryMb: 150 }) {}

	extractText(buffer: Buffer): Promise<string> {
		const result = this.last.then(() => parseInChild(buffer, this.limits));
		this.last = result.catch(() => undefined);
		return result;
	}
}

function parseInChild(pdf: Buffer, { timeoutMs, memoryMb }: PdfLimits): Promise<string> {
	const unpdf = pathToFileURL(createRequire(import.meta.url).resolve("unpdf")).href;
	return new Promise<string>((resolve, reject) => {
		// No environment: the child reads strangers' files and needs no key or setting of the server.
		const child = spawn(process.execPath, ["-e", CHILD, unpdf, String(memoryMb)], {
			env: {},
			stdio: ["pipe", "pipe", "pipe"],
		});
		const out: Buffer[] = [];
		let err = "";
		child.stdout.on("data", (d: Buffer) => out.push(d));
		child.stderr.on("data", (d: Buffer) => {
			err += d.toString("utf8");
		});
		const timer = setTimeout(() => {
			err = `PDF took longer than ${timeoutMs} ms`;
			child.kill("SIGKILL");
		}, timeoutMs);
		child.on("error", (e) => {
			clearTimeout(timer);
			reject(e);
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			if (code === 0) resolve(Buffer.concat(out).toString("utf8"));
			else reject(new Error(err || `PDF process ended with code ${code}`));
		});
		child.stdin.on("error", () => {});
		child.stdin.end(pdf);
	});
}

export class MockPdfParser implements PdfParser {
	private fixtures = new Map<string, string>();

	register(contentHashHex: string, text: string): void {
		this.fixtures.set(contentHashHex, text);
	}

	async extractText(buffer: Buffer): Promise<string> {
		// Default: return the buffer as UTF-8 (lets tests pass plain text bytes as a "PDF").
		// A registered fixture (keyed by hex hash) takes precedence.
		const hex = await import("node:crypto").then((m) =>
			m.createHash("sha256").update(buffer).digest("hex"),
		);
		const fix = this.fixtures.get(hex);
		if (fix !== undefined) return fix;
		return buffer.toString("utf8");
	}
}
