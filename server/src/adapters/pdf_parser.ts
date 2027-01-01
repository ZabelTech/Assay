// PDF parsing port and the parser production runs. The test double lives under server/test/doubles.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { MAX_CHARS } from "../match/job_source.js";

export interface PdfParser {
	extractText(buffer: Buffer): Promise<string>;
}

export interface PdfLimits {
	timeoutMs: number;
	// Total memory of the parser process. Fits next to the server on the 512 MB machine in fly.toml.
	memoryMb: number;
	// Reading stops after the page on which the text gets longer than this. What is returned then is
	// longer than the limit too, so a caller with the same limit refuses it and never takes it for whole.
	maxChars?: number;
}

// Both scripts are inline, so that they run the same from dist, tsx and vitest.
const PARSE = `
const { parentPort, workerData } = require("node:worker_threads");
import(workerData.unpdf).then(async ({ extractText, getDocumentProxy }) => {
	const pdf = await getDocumentProxy(new Uint8Array(workerData.pdf));
	let text = "";
	for (let n = 1; n <= pdf.numPages && text.length <= workerData.maxChars; n++) {
		const page = await extractText(pdf, { pages: [n], mergePages: true });
		// Trimmed, so that blank space at the edges does not count as text.
		text = (text + "\\n" + page.text).trim();
	}
	parentPort.postMessage(text);
}).catch((err) => {
	// A plain Error: PDF.js's own error classes lose their message on the way out of the worker.
	setImmediate(() => { throw new Error(err.name + ": " + err.message); });
});
`;

// Inflating blocks its thread, so the parse gets a worker and the main thread watches the memory.
// The look every 5 ms is part of the limit: a file can inflate by many megabytes between two looks.
const CHILD = `
const { Worker } = require("node:worker_threads");
const [unpdf, memoryMb, maxChars] = process.argv.slice(1);
const chunks = [];
process.stdin.on("data", (chunk) => chunks.push(chunk)).on("end", () => {
	const finish = (code, stream, text) => stream.write(text, () => process.exit(code));
	const workerData = { unpdf, pdf: Buffer.concat(chunks), maxChars: Number(maxChars) };
	// PDF.js prints warnings about the file. Kept apart, they get neither into the text nor the reason.
	const options = { eval: true, workerData, stdout: true, stderr: true };
	const worker = new Worker(${JSON.stringify(PARSE)}, options);
	worker.on("message", (text) => finish(0, process.stdout, text));
	worker.on("error", (err) => finish(1, process.stderr, err.message));
	setInterval(() => {
		if (process.memoryUsage.rss() > memoryMb * 1024 * 1024)
			finish(1, process.stderr, "PDF needed more than " + memoryMb + " MB");
	}, 5);
});
`;

// Parses strangers' files. A few hundred KB can hold thousands of pages or inflate to gigabytes, so
// each file gets a process of its own that can be stopped, and one file is parsed at a time. When the
// process ends, the system has all of its memory back.
export class UnpdfParser implements PdfParser {
	private last: Promise<unknown> = Promise.resolve();

	constructor(
		private limits: PdfLimits = { timeoutMs: 15_000, memoryMb: 150, maxChars: MAX_CHARS },
	) {}

	extractText(buffer: Buffer): Promise<string> {
		const result = this.last.then(() => parseInChild(buffer, this.limits));
		this.last = result.catch(() => undefined);
		return result;
	}
}

function parseInChild(
	pdf: Buffer,
	{ timeoutMs, memoryMb, maxChars = Number.POSITIVE_INFINITY }: PdfLimits,
): Promise<string> {
	const unpdf = pathToFileURL(createRequire(import.meta.url).resolve("unpdf")).href;
	return new Promise((resolve, reject) => {
		const child = spawn(
			process.execPath,
			["-e", CHILD, unpdf, String(memoryMb), String(maxChars)],
			{
				// The process reads strangers' files and needs no key or setting of the server.
				env: {},
			},
		);
		// First of all: a process that could not start has no streams, and an unheard error would end
		// the server.
		child.on("error", reject);
		const text: Buffer[] = [];
		const problem: Buffer[] = [];
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			child.kill("SIGKILL");
		}, timeoutMs);
		// Settled on "close", when the process is gone and the next one may start.
		child.on("close", (code) => {
			clearTimeout(timer);
			if (code === 0) return resolve(Buffer.concat(text).toString("utf8"));
			if (timedOut) return reject(new Error(`PDF took longer than ${timeoutMs} ms`));
			const reason = Buffer.concat(problem).toString("utf8");
			reject(new Error(reason || "PDF process stopped without a result"));
		});
		child.stdout.on("data", (chunk: Buffer) => text.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => problem.push(chunk));
		// A process that was stopped early no longer reads its input. "close" tells why.
		child.stdin.on("error", () => {});
		child.stdin.end(pdf);
	});
}
