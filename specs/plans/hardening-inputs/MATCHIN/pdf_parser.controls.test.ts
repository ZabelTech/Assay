// Controls for the PDF parser limits. Written during planning. On the worker-thread parser three
// fail: the memory is not given back (+420 MB), the harmless file is refused (5 of 5 runs), and the
// worker inherits NODE_OPTIONS. The queue case passes there and needs its planted fault. On the
// child-process prototype all four pass (39 s on a loaded machine).
import { createDeflate, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { UnpdfParser } from "../../../src/adapters/pdf_parser.js";

function pdfOf(stream: Buffer, filter = ""): Buffer {
	const head = [
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[3 0 R]/Count 1>>",
		"<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
	];
	const parts: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
	const offsets: number[] = [];
	let at = parts[0]!.length;
	const add = (n: number, body: Buffer) => {
		const object = Buffer.concat([Buffer.from(`${n} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")]);
		offsets.push(at);
		at += object.length;
		parts.push(object);
	};
	head.forEach((h, i) => add(i + 1, Buffer.from(h, "latin1")));
	add(
		4,
		Buffer.concat([
			Buffer.from(`<</Length ${stream.length}${filter}>>\nstream\n`, "latin1"),
			stream,
			Buffer.from("\nendstream", "latin1"),
		]),
	);
	add(5, Buffer.from("<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>", "latin1"));
	const xref = `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
	parts.push(Buffer.from(`${xref}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`, "latin1"));
	return Buffer.concat(parts);
}

function pdfWith(text: string): Buffer {
	const lines = (text.match(/.{1,60}/g) ?? []).map((line) => `(${line}) Tj 0 -14 Td`);
	return pdfOf(Buffer.from(`BT /F1 12 Tf 40 700 Td ${lines.join(" ")} ET`, "latin1"));
}

// Built by a streaming deflate, so that this process never holds the inflated megabytes.
function inflatingPdf(megabytes: number): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const deflate = createDeflate();
		const out: Buffer[] = [];
		deflate.on("data", (chunk: Buffer) => out.push(chunk));
		deflate.on("error", reject);
		deflate.on("end", () => resolve(pdfOf(Buffer.concat(out), "/Filter/FlateDecode")));
		const block = Buffer.alloc(1024 * 1024, " ");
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

const MB = 1024 * 1024;
const SLOW_OPS = Number(process.env.SLOW_OPS ?? 3_000_000);

describe("PDF parser limits", () => {
	it("gives the memory back after a stopped file", { timeout: 60_000 }, async () => {
		// WHY: three stopped files of 400 KB each used to take the server past the 512 MB of the machine.
		const bomb = await inflatingPdf(400);
		expect(bomb.length).toBeLessThan(MB);
		const parser = new UnpdfParser();
		const before = process.memoryUsage.rss();
		for (let i = 0; i < 3; i++) await expect(parser.extractText(bomb)).rejects.toThrow("150 MB");
		expect((process.memoryUsage.rss() - before) / MB).toBeLessThan(100);
	});

	it("measures the parser, not the server", { timeout: 60_000 }, async () => {
		// WHY: a harmless file was refused whenever other requests allocated memory during its parse.
		// The text is long, so that the parse outlasts the allocation: a one-line file can finish
		// first, and then the test passes on a parser that measures the whole server.
		const outcome = new UnpdfParser().extractText(pdfWith("hello world ".repeat(200_000))).then(
			(text) => ({ parsed: true, text }),
			(err: Error) => ({ parsed: false, text: err.message }),
		);
		let settled = false;
		void outcome.then(() => {
			settled = true;
		});
		await new Promise((r) => setTimeout(r, 10));
		// Filled, so that the pages are really resident. One turn of the event loop after each
		// buffer, so that a memory check of the parser can run in between. Held until the end.
		const held: Buffer[] = [];
		for (let i = 0; i < 50; i++) {
			held.push(Buffer.alloc(5 * MB, 1));
			await new Promise((r) => setImmediate(r));
		}
		const allocatedWhileParsing = !settled;
		const result = await outcome;
		expect(result.text.slice(0, 60)).toContain("hello world");
		expect(result.parsed).toBe(true);
		// If this fails, the machine was too slow for the test to mean anything: use a longer text.
		expect(allocatedWhileParsing).toBe(true);
		expect(held).toHaveLength(50);
	});

	it("parses one file at a time", { timeout: 30_000 }, async () => {
		// WHY: two parser processes of up to 150 MB each do not fit next to the server.
		const slow = pdfOf(deflateSync(Buffer.from(`BT /F1 12 Tf 40 700 Td ${"(x) Tj ".repeat(SLOW_OPS)}ET`, "latin1")), "/Filter/FlateDecode");
		const parser = new UnpdfParser({ timeoutMs: 20_000, memoryMb: 1_000 });
		let firstSettled = false;
		const mark = () => {
			firstSettled = true;
		};
		const started = performance.now();
		const first = parser.extractText(slow).then(
			() => "parsed",
			(err: Error) => err.message,
		);
		void first.then(mark);
		const text = await parser.extractText(pdfWith("Still working"));
		expect(text).toContain("Still working");
		// By order, not by clock: the second file may only start once the first has settled.
		expect(firstSettled).toBe(true);
		console.log("first:", await first, "total ms", Math.round(performance.now() - started));
	});
	it("starts the parser without the server's environment", { timeout: 30_000 }, async () => {
		// WHY: the parser reads strangers' files; keys and settings of the server have no place there.
		// A child that inherits this NODE_OPTIONS cannot start, so the parse succeeds only without it.
		const before = process.env.NODE_OPTIONS;
		process.env.NODE_OPTIONS = "--require=/nonexistent/preload.cjs";
		try {
			expect(await new UnpdfParser().extractText(pdfWith("Still working"))).toContain("Still working");
		} finally {
			if (before === undefined) delete process.env.NODE_OPTIONS;
			else process.env.NODE_OPTIONS = before;
		}
	});
});
