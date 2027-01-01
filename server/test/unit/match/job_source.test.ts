import http from "node:http";
import type { AddressInfo } from "node:net";
import { deflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { UnpdfParser } from "../../../src/adapters/pdf_parser.js";
import { createPublicFetch, isPublicAddress } from "../../../src/adapters/public_fetch.js";
import { htmlToText, jobTextFromPdf, jobTextFromUrl } from "../../../src/match/job_source.js";

describe("htmlToText", () => {
	it("prefers the embedded JobPosting over the page around it", () => {
		const posting = {
			"@graph": [
				{ "@type": "Organization", name: "Board Inc" },
				{
					"@type": "JobPosting",
					title: "Staff Engineer",
					description:
						"&lt;p&gt;Run Kafka &amp;amp; Flink&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Remote&lt;/li&gt;&lt;/ul&gt;",
					baseSalary: { value: { minValue: 100000 } },
				},
			],
		};
		const text = htmlToText(
			`<div>Accept cookies</div><script type="application/ld+json">${JSON.stringify(posting)}</script>`,
		);
		expect(text).toBe("Staff Engineer\nRun Kafka & Flink\nRemote\n100000");
	});

	it("drops scripts and styles and decodes entities", () => {
		expect(
			htmlToText(
				"<style>p{}</style><p>C&#43;&#x2b; &amp; Go</p><script>var a='<p>';</script><p>Hamburg</p>",
			),
		).toBe("C++ & Go\nHamburg");
	});

	it("keeps its place on letters that grow when lower-cased", () => {
		// WHY: U+0130 becomes two characters in lower case. Positions taken from a lower-cased copy
		// drift, and script text ends up in the job description.
		expect(
			htmlToText(
				`<p>${"\u0130".repeat(40)}</p><SCRIPT>var internal = "payload";</SCRIPT><p>Hamburg</p>`,
			),
		).toBe(`${"\u0130".repeat(40)}\nHamburg`);
	});

	it("falls back to the visible text when the embedded data is nested too deep", () => {
		// WHY: reading it overflows the stack, and the visitor got a server error instead of a result.
		const nested = (inner: string) => `${'{"a":'.repeat(100_000)}${inner}${"}".repeat(100_000)}`;
		for (const json of [nested("1"), `{"@type":"JobPosting","description":${nested('"deep"')}}`])
			expect(
				htmlToText(`<script type="application/ld+json">${json}</script><p>Visible text</p>`),
			).toBe("Visible text");
	});

	it("reads the next block of embedded data after one that is broken", () => {
		const block = (json: string) => `<script type="application/ld+json">${json}</script>`;
		expect(
			htmlToText(`${block("{")}${block('{"@type":"JobPosting","title":"Staff Engineer"}')}`),
		).toBe("Staff Engineer");
	});

	it("stays fast on hostile markup", () => {
		// WHY: anyone can submit a link; a slow parse blocks the only thread for every visitor.
		// Processor time, not wall time: a busy host makes the wall clock run on while nothing is parsed.
		const started = process.cpuUsage();
		for (const unit of ["<script", "<script>", "<", "<a ", "&#", "\n "])
			htmlToText(unit.repeat(500_000));
		const { user, system } = process.cpuUsage(started);
		expect((user + system) / 1000).toBeLessThan(5000);
	});

	it("stays fast on a page of many small elements", () => {
		// WHY: work on the whole page at every tag makes a page of 250 KB block the server for seconds.
		const started = process.cpuUsage();
		htmlToText("<script></script><p>a</p>".repeat(10_000));
		const { user, system } = process.cpuUsage(started);
		expect((user + system) / 1000).toBeLessThan(1000);
	});

	it("stays fast on embedded data that is long and nested", () => {
		// WHY: work on all values at every level makes 400 KB of data block the server for seconds.
		const values = `[${Array(200_000).fill("1").join()}]`;
		const posting = `{"@type":"JobPosting","a":${'{"a":'.repeat(500)}${values}${"}".repeat(501)}`;
		const started = process.cpuUsage();
		const text = htmlToText(`<script type="application/ld+json">${posting}</script>`);
		const { user, system } = process.cpuUsage(started);
		expect(text.length).toBe(399_999);
		expect((user + system) / 1000).toBeLessThan(1000);
	});
});

describe("character set of a linked page", () => {
	const text = "Gr\u00f6\u00dfere \u00dcbersicht \u00fcber die Aufgaben in M\u00fcnchen. "
		.repeat(5)
		.trim();
	const read = (contentType: string, html: string) =>
		jobTextFromUrl(
			"https://jobs.example.com/1",
			async () => ({ body: Buffer.from(html, "latin1"), contentType }),
			new UnpdfParser(),
		);

	it("comes from a meta tag when the header names none", async () => {
		for (const meta of [
			'<meta charset="iso-8859-1">',
			'<META http-equiv="Content-Type" content="text/html; charset=ISO-8859-1">',
		])
			expect(await read("text/html", `<html><head>${meta}</head><p>${text}</p>`)).toBe(text);
	});

	it("is UTF-8 when a readable meta tag claims UTF-16", async () => {
		// WHY: such pages exist, browsers show them, and they were read correctly before.
		const html = Buffer.from(`<meta charset="utf-16"><p>${text}</p>`).toString("latin1");
		expect(await read("text/html", html)).toBe(text);
	});

	it("comes from the header when both name one", async () => {
		const html = `<meta charset="utf-8"><p>${text}</p>`;
		expect(await read("text/html; charset=iso-8859-1", html)).toBe(text);
	});
});

describe("public fetch", () => {
	const local = (address: string) => address === "127.0.0.1" || address === "::1";
	let port: number;
	let base: string;
	const requests: http.IncomingMessage[] = [];
	const server = http.createServer((req, res) => {
		requests.push(req);
		const hops = Number(/^\/hops\/(\d+)$/.exec(req.url ?? "")?.[1]);
		if (hops) res.writeHead(302, { location: hops > 1 ? `/hops/${hops - 1}` : "/page" }).end();
		else if (req.url === "/to-metadata")
			res.writeHead(302, { location: "http://169.254.169.254/" }).end();
		else if (req.url === "/to-other-port")
			res.writeHead(302, { location: "http://localhost:8080/" }).end();
		else if (req.url === "/relative") res.writeHead(301, { location: "/page" }).end();
		else if (req.url === "/huge") res.writeHead(200).end(Buffer.alloc(6 * 1024 * 1024));
		else if (req.url === "/page") res.writeHead(200, { "content-type": "text/html" }).end("hello");
		else if (req.url !== "/silent") res.writeHead(404).end();
	});
	beforeAll(async () => {
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
		port = (server.address() as AddressInfo).port;
		base = `http://localhost:${port}`;
	});
	afterAll(() => {
		server.closeAllConnections();
		return new Promise((r) => server.close(r));
	});

	it("refuses internal targets, by address and by name", async () => {
		const fetchPage = createPublicFetch(undefined, { ports: [port] });
		for (const host of [
			"127.0.0.1",
			"localhost",
			"[::1]",
			"2130706433",
			"169.254.169.254",
			"[fdaa::3]",
		]) {
			await expect(fetchPage(`http://${host}:${port}/page`), host).rejects.toThrow("not public");
		}
		await expect(fetchPage("file:///etc/passwd")).rejects.toThrow("http(s)");
	});

	it("checks every redirect hop again", async () => {
		// Port 80 is allowed here, so that only the address check can refuse the redirect.
		const fetchPage = createPublicFetch(local, { ports: [port, 80] });
		await expect(fetchPage(`${base}/to-metadata`)).rejects.toThrow("not public");
	});

	it("reaches the two web ports only, on every hop", async () => {
		// WHY: on any other port a stranger could knock on services that were never meant for visitors.
		requests.length = 0;
		await expect(createPublicFetch(local)(`${base}/page`)).rejects.toThrow(
			`port ${port} is not allowed`,
		);
		expect(requests).toHaveLength(0);
		const onlyThisPort = createPublicFetch(local, { ports: [port] });
		await expect(onlyThisPort(`${base}/to-other-port`)).rejects.toThrow("port 8080 is not allowed");

		// The web ports pass the port rule: what refuses these links is the address.
		for (const url of ["http://127.0.0.1/", "https://127.0.0.1/"])
			await expect(createPublicFetch()(url), url).rejects.toThrow("not public");
	});

	it("follows four redirects in a row and refuses the fifth", async () => {
		const fetchPage = createPublicFetch(local, { ports: [port] });
		expect((await fetchPage(`${base}/hops/4`)).body.toString()).toBe("hello");
		await expect(fetchPage(`${base}/hops/5`)).rejects.toThrow("too many redirects");
	});

	it("gives up on a server that never answers", async () => {
		// WHY: each open link holds a request of the server, and a stranger decides what it points to.
		const outcome = createPublicFetch(local, { ports: [port], timeoutMs: 200 })(
			`${base}/silent`,
		).then(
			() => "answered",
			() => "gave up",
		);
		// The second promise only ends a broken run.
		const stillWaiting = new Promise((r) => setTimeout(r, 5_000, "still waiting").unref());
		expect(await Promise.race([outcome, stillWaiting])).toBe("gave up");
	});

	it("names itself to the site it reads", async () => {
		// WHY: an operator who does not want the visit can recognize and block it.
		requests.length = 0;
		await createPublicFetch(local, { ports: [port] })(`${base}/page`);
		expect(requests.map((r) => r.headers["user-agent"])).toEqual([
			"Mozilla/5.0 (compatible; AssayBot/0.1)",
		]);
	});

	it("follows normal redirects and enforces status and size", async () => {
		const fetchPage = createPublicFetch(local, { ports: [port] });
		expect((await fetchPage(`${base}/relative`)).body.toString()).toBe("hello");
		await expect(fetchPage(`${base}/missing`)).rejects.toThrow("404");
		await expect(fetchPage(`${base}/huge`)).rejects.toThrow("too large");
	});

	it("knows which addresses are public", () => {
		for (const ip of ["8.8.8.8", "2606:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
		for (const ip of [
			"10.1.2.3",
			"100.64.0.1",
			"172.31.0.1",
			"192.168.1.1",
			"0.0.0.0",
			"255.255.255.255",
			"::ffff:127.0.0.1",
			"64:ff9b::7f00:1",
			"2002:7f00:1::",
			"fe80::1",
		]) {
			expect(isPublicAddress(ip), ip).toBe(false);
		}
	});
});

describe("PDF", () => {
	function pdfWith(text: string): Buffer {
		// One Tj per line: pdf.js skips text that runs off the page.
		const lines = (text.match(/.{1,60}/g) ?? []).map((line) => `(${line}) Tj 0 -14 Td`);
		return pdfOf(`BT /F1 12 Tf 40 700 Td ${lines.join(" ")} ET`);
	}

	function pdfOf(stream: string, filter = ""): Buffer {
		const objects = [
			"<</Type/Catalog/Pages 2 0 R>>",
			"<</Type/Pages/Kids[3 0 R]/Count 1>>",
			"<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
			`<</Length ${stream.length}${filter}>>\nstream\n${stream}\nendstream`,
			"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
		];
		let body = "%PDF-1.4\n";
		const offsets = objects.map((object, i) => {
			const at = body.length;
			body += `${i + 1} 0 obj\n${object}\nendobj\n`;
			return at;
		});
		const xref = body.length;
		body += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
		return Buffer.from(
			`${body}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`,
			"latin1",
		);
	}

	it("extracts the text of a real PDF", async () => {
		const text = "Senior Haskell engineer, remote. ".repeat(10).trim();
		expect(await jobTextFromPdf(pdfWith(text), new UnpdfParser())).toContain(
			"Senior Haskell engineer",
		);
	});

	it("explains unreadable and empty PDFs", async () => {
		await expect(jobTextFromPdf(Buffer.from("not a pdf"), new UnpdfParser())).rejects.toThrow(
			"could not be read",
		);
		await expect(jobTextFromPdf(pdfWith(""), new UnpdfParser())).rejects.toThrow("scan");
	});

	it("logs why a PDF could not be read", async () => {
		// WHY: on Node 20 the parser itself was broken, and the logs showed nothing.
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const parser = { extractText: () => Promise.reject(new Error("Iterator is not defined")) };
		await expect(jobTextFromPdf(Buffer.from("x"), parser)).rejects.toThrow("could not be read");
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("Iterator is not defined"));
		await expect(jobTextFromPdf(Buffer.from("not a pdf"), new UnpdfParser())).rejects.toThrow(
			"could not be read",
		);
		expect(warn).toHaveBeenLastCalledWith(expect.stringContaining("Invalid PDF structure"));
		warn.mockRestore();
	});

	it("stops a small file that inflates far beyond its size, then reads the next one", async () => {
		// WHY: anyone can upload, and running out of memory takes the whole server down.
		const bomb = pdfOf(
			deflateSync(Buffer.alloc(150 * 1024 * 1024, " ")).toString("latin1"),
			"/Filter/FlateDecode",
		);
		expect(bomb.length).toBeLessThan(1024 * 1024);
		const parser = new UnpdfParser({ timeoutMs: 9_000, memoryMb: 80 });
		await expect(parser.extractText(bomb)).rejects.toThrow("80 MB");
		expect(await parser.extractText(pdfWith("Still working"))).toContain("Still working");
	});

	it("keeps the server responsive and gives up on a file that takes too long", async () => {
		const slow = pdfWith("hello world ".repeat(200_000));
		let ticks = 0;
		const ticker = setInterval(() => ticks++, 10);
		await expect(
			new UnpdfParser({ timeoutMs: 300, memoryMb: 1_000 }).extractText(slow),
		).rejects.toThrow("300 ms");
		clearInterval(ticker);
		expect(ticks).toBeGreaterThan(10);
	});
});
