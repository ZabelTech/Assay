// The limits of the PDF parser. WHY: anyone can upload a file, a few hundred KB can inflate to
// gigabytes, and the whole server has to fit a machine of 512 MB.
import { createDeflate } from "node:zlib";
import { describe, expect, it } from "vitest";
import { UnpdfParser } from "../../../src/adapters/pdf_parser.js";
import { pdfOf, pdfWith } from "../../helpers/match.js";

const MB = 1024 * 1024;

// Takes the parser much longer than a file of one line.
const longPdf = () => pdfWith("hello world ".repeat(200_000));

// Built by a streaming deflate, so that this process never holds the inflated megabytes.
function inflatingPdf(megabytes: number): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const deflate = createDeflate();
		const out: Buffer[] = [];
		deflate.on("data", (chunk: Buffer) => out.push(chunk));
		deflate.on("error", reject);
		deflate.on("end", () => resolve(pdfOf([Buffer.concat(out)], "/Filter/FlateDecode")));
		const block = Buffer.alloc(MB, " ");
		let written = 0;
		const write = () => {
			while (written < megabytes) {
				written++;
				if (!deflate.write(block)) return deflate.once("drain", write);
			}
			deflate.end();
		};
		write();
	});
}

describe("PDF parser limits", () => {
	it(
		"stops files that inflate far beyond their size and keeps none of their memory",
		{
			timeout: 60_000,
		},
		async () => {
			// WHY: memory that a stopped file leaves behind adds up until the machine ends the server.
			const bomb = await inflatingPdf(400);
			expect(bomb.length).toBeLessThan(MB);
			const parser = new UnpdfParser();
			const before = process.memoryUsage.rss();
			for (let i = 0; i < 3; i++) await expect(parser.extractText(bomb)).rejects.toThrow("150 MB");
			expect((process.memoryUsage.rss() - before) / MB).toBeLessThan(100);
			expect(await parser.extractText(pdfWith("Still working"))).toContain("Still working");
		},
	);

	it("measures the parser and not the server", { timeout: 60_000 }, async () => {
		// WHY: a harmless file was refused whenever other requests used memory during its parse.
		const outcome = new UnpdfParser().extractText(longPdf()).then(
			(text) => text.slice(0, 11),
			(err: Error) => err.message,
		);
		let settled = false;
		void outcome.then(() => {
			settled = true;
		});
		await new Promise((r) => setTimeout(r, 10));
		// Filled, so that the pages are really in use, and held until the end. One turn of the event
		// loop after each buffer, so that a check of the memory can run in between.
		const held: Buffer[] = [];
		for (let i = 0; i < 50; i++) {
			held.push(Buffer.alloc(5 * MB, 1));
			await new Promise((r) => setImmediate(r));
		}
		const allocatedWhileParsing = !settled;
		expect(await outcome).toBe("hello world");
		// If this fails, the file was parsed too early for the test to mean anything: use a longer text.
		expect(allocatedWhileParsing).toBe(true);
		expect(held).toHaveLength(50);
	});

	it("parses one file at a time", { timeout: 60_000 }, async () => {
		// WHY: two parsers of up to 150 MB each do not fit next to the server.
		const parser = new UnpdfParser();
		const settled: string[] = [];
		await Promise.all([
			parser.extractText(longPdf()).then(() => settled.push("long")),
			parser.extractText(pdfWith("Still working")).then(() => settled.push("short")),
		]);
		expect(settled).toEqual(["long", "short"]);
	});

	it("starts the parser without the environment of the server", async () => {
		// WHY: the parser reads strangers' files, so keys and settings of the server have no place there.
		// A process that inherits this option cannot start.
		const before = process.env.NODE_OPTIONS;
		process.env.NODE_OPTIONS = "--require=/nonexistent/preload.cjs";
		try {
			const text = await new UnpdfParser().extractText(pdfWith("Still working"));
			expect(text).toContain("Still working");
		} finally {
			if (before === undefined) Reflect.deleteProperty(process.env, "NODE_OPTIONS");
			else process.env.NODE_OPTIONS = before;
		}
	});

	it("gives up on a file that takes too long", async () => {
		// WHY: files are parsed one after the other, so one that never ends would block all later ones.
		const parser = new UnpdfParser({ timeoutMs: 1, memoryMb: 150 });
		await expect(parser.extractText(pdfWith("Still working"))).rejects.toThrow("1 ms");
	});

	it("survives a process that ends before it has read its file", async () => {
		// WHY: writing to a process that is gone is an error of its own. Unheard, it ends the server.
		const parser = new UnpdfParser({ timeoutMs: 1, memoryMb: 150 });
		await expect(parser.extractText(Buffer.alloc(5 * MB))).rejects.toThrow("1 ms");
	});

	it("reports why a file is refused and not what the PDF library prints about it", async () => {
		// WHY: the library can print a line for every fault in a stranger's file, and the reason is logged.
		await expect(new UnpdfParser().extractText(Buffer.from("not a pdf"))).rejects.toThrow(
			/^InvalidPDFException: Invalid PDF structure\.$/,
		);
	});

	it("stops reading only once the text is longer than the limit", async () => {
		// WHY: a caller tells a text that was cut off by its length. One that ends at the limit or
		// before it would pass for the whole file, and the visitor would get a result for half a job.
		const read = (maxChars: number, ...pages: string[]) =>
			new UnpdfParser({ timeoutMs: 15_000, memoryMb: 150, maxChars }).extractText(
				pdfWith(...pages),
			);
		expect(await read(4, "first", "second", "third")).toBe("first");
		// Exactly at the limit there may be more to come, and blank space does not count.
		expect(await read(5, "first", "second", "third")).toBe("first\nsecond");
		expect(await read(5, "first", "   ", "second")).toBe("first\nsecond");
		expect(await read(18, "first", "second", "third")).toBe("first\nsecond\nthird");
	});

	it("leaves the server responsive while it parses", { timeout: 60_000 }, async () => {
		// WHY: a parse in this process would hold up every other visitor.
		let ticks = 0;
		const ticker = setInterval(() => ticks++, 10);
		const started = performance.now();
		await new UnpdfParser().extractText(longPdf());
		const elapsed = performance.now() - started;
		clearInterval(ticker);
		expect(ticks).toBeGreaterThanOrEqual(elapsed / 20);
	});
});
