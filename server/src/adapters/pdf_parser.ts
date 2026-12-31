// #7 PDF parsing abstraction. Tests use the mock where the PDF itself doesn't matter.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

export interface PdfParser {
	extractText(buffer: Buffer): Promise<string>;
}

export interface PdfLimits {
	timeoutMs: number;
	// How far the whole process may grow during one parse. Fits the 512 MB machine in fly.toml.
	memoryMb: number;
}

// Inline, so that it runs the same from dist, tsx and vitest.
const WORKER = `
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

// Parses strangers' files. A few hundred KB can hold thousands of pages or inflate to gigabytes, so
// the work happens in a worker that can be stopped, and one file at a time.
export class UnpdfParser implements PdfParser {
	private last: Promise<unknown> = Promise.resolve();

	constructor(private limits: PdfLimits = { timeoutMs: 15_000, memoryMb: 200 }) {}

	extractText(buffer: Buffer): Promise<string> {
		const result = this.last.then(() => parseInWorker(buffer, this.limits));
		this.last = result.catch(() => undefined);
		return result;
	}
}

async function parseInWorker(pdf: Buffer, { timeoutMs, memoryMb }: PdfLimits): Promise<string> {
	const unpdf = pathToFileURL(createRequire(import.meta.url).resolve("unpdf")).href;
	const maxRss = process.memoryUsage.rss() + memoryMb * 1024 * 1024;
	const worker = new Worker(WORKER, { eval: true, execArgv: [], workerData: { unpdf, pdf } });
	let timer: NodeJS.Timeout | undefined;
	let memoryCheck: NodeJS.Timeout | undefined;
	try {
		return await new Promise<string>((resolve, reject) => {
			worker.on("message", resolve);
			worker.on("error", reject);
			worker.on("exit", () => reject(new Error("PDF worker stopped without a result")));
			timer = setTimeout(
				() => reject(new Error(`PDF took longer than ${timeoutMs} ms`)),
				timeoutMs,
			);
			// resourceLimits would not help: inflated streams live outside the JS heap.
			memoryCheck = setInterval(() => {
				if (process.memoryUsage.rss() > maxRss)
					reject(new Error(`PDF needed more than ${memoryMb} MB`));
			}, 20);
		});
	} finally {
		clearTimeout(timer);
		clearInterval(memoryCheck);
		await worker.terminate();
	}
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
