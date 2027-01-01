// What the tests of the recruiter page share: a job description, a submission and the wait for its end.
import { Hono } from "hono";
import { type MatchRouteDeps, mountMatchRoutes } from "../../src/match/routes.js";
import { makeRequestId } from "../../src/mcp/transport.js";
import type { TestServer } from "./server.js";

// Whatever answers requests: a whole server, or the recruiter page alone from mountMatch.
type Page = Pick<TestServer, "rawFetch">;

export const JOB = `Staff Engineer at Acme. ${"You will build and run distributed systems with our team. ".repeat(6)}`;

// The recruiter page alone, on the repositories of `server`. For what no setting reaches, such as
// its deadlines. Without an override there is no model and no network.
export function mountMatch(
	server: TestServer,
	overrides: Partial<MatchRouteDeps> = {},
): Page & { app: Hono } {
	const app = new Hono();
	app.use("*", async (c, next) => {
		c.set("requestId", makeRequestId());
		await next();
	});
	mountMatchRoutes(app, {
		operatorUrl: server.operatorUrl,
		db: server.db,
		audit: server.audit,
		subjects: server.subjects,
		claims: server.claims,
		matches: server.matches,
		ipGuard: server.ipGuard,
		llm: undefined,
		pdfParser: server.pdfParser,
		publicFetch: () => Promise.reject(new Error("no network in tests")),
		now: Date.now,
		log: (line) => server.logLines.push(line),
		...overrides,
	});
	return { app, rawFetch: async (path, init) => app.request(path, init) };
}

export function submit(
	server: Page,
	fields: { url?: string; pdf?: string | Uint8Array; text?: string },
	headers: Record<string, string> = {},
) {
	const form = new FormData();
	if (fields.url !== undefined) form.set("url", fields.url);
	if (fields.text !== undefined) form.set("text", fields.text);
	if (fields.pdf !== undefined)
		form.set("pdf", new File([fields.pdf], "job.pdf", { type: "application/pdf" }));
	return server.rawFetch("/api/match", { method: "POST", body: form, headers });
}

export async function finished(server: Page, id: string): Promise<any> {
	for (let i = 0; i < 200; i++) {
		const body = (await (await server.rawFetch(`/api/match/${id}`)).json()) as any;
		if (body.status !== "running") return body;
		await new Promise((r) => setTimeout(r, 5));
	}
	throw new Error("evaluation did not finish");
}

// A PDF with one page for each content. Built from buffers, so that a test can pass compressed bytes.
export function pdfOf(contents: Buffer[], filter = ""): Buffer {
	const pageNumber = (i: number) => 4 + 2 * i; // the content of a page follows it
	const kids = contents.map((_, i) => `${pageNumber(i)} 0 R`).join(" ");
	const objects = [
		"<</Type/Catalog/Pages 2 0 R>>",
		`<</Type/Pages/Kids[${kids}]/Count ${contents.length}>>`,
		"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
		...contents.flatMap((content, i) => [
			`<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents ${pageNumber(i) + 1} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`,
			Buffer.concat([
				Buffer.from(`<</Length ${content.length}${filter}>>\nstream\n`),
				content,
				Buffer.from("\nendstream"),
			]),
		]),
	];
	const size = objects.length + 1;
	const parts = [Buffer.from("%PDF-1.4\n")];
	let at = parts[0]!.length;
	let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
	for (const [i, object] of objects.entries()) {
		const part = Buffer.concat([
			Buffer.from(`${i + 1} 0 obj\n`),
			Buffer.from(object),
			Buffer.from("\nendobj\n"),
		]);
		xref += `${String(at).padStart(10, "0")} 00000 n \n`;
		at += part.length;
		parts.push(part);
	}
	parts.push(Buffer.from(`${xref}trailer\n<</Size ${size}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`));
	return Buffer.concat(parts);
}

export function pdfWith(...pages: string[]): Buffer {
	return pdfOf(
		pages.map((text) => {
			// One Tj per line: pdf.js skips text that runs off the page.
			const lines = (text.match(/.{1,60}/g) ?? []).map((line) => `(${line}) Tj 0 -14 Td`);
			return Buffer.from(`BT /F1 12 Tf 40 700 Td ${lines.join(" ")} ET`);
		}),
	);
}
