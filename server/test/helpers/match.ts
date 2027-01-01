// What the tests of the recruiter page share: a job description, a submission and the wait for its end.
import type { TestServer } from "./server.js";

export const JOB = `Staff Engineer at Acme. ${"You will build and run distributed systems with our team. ".repeat(6)}`;

export function submit(
	server: TestServer,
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

export async function finished(server: TestServer, id: string): Promise<any> {
	for (let i = 0; i < 200; i++) {
		const body = (await (await server.rawFetch(`/api/match/${id}`)).json()) as any;
		if (body.status !== "running") return body;
		await new Promise((r) => setTimeout(r, 5));
	}
	throw new Error("evaluation did not finish");
}

// A PDF of one page that holds `content`. Built from buffers, so that a test can pass compressed bytes.
export function pdfOf(content: Buffer, filter = ""): Buffer {
	const objects = [
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[3 0 R]/Count 1>>",
		"<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
		Buffer.concat([
			Buffer.from(`<</Length ${content.length}${filter}>>\nstream\n`),
			content,
			Buffer.from("\nendstream"),
		]),
		"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
	];
	const parts = [Buffer.from("%PDF-1.4\n")];
	let at = parts[0]!.length;
	let xref = "xref\n0 6\n0000000000 65535 f \n";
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
	parts.push(Buffer.from(`${xref}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`));
	return Buffer.concat(parts);
}

export function pdfWith(text: string): Buffer {
	// One Tj per line: pdf.js skips text that runs off the page.
	const lines = (text.match(/.{1,60}/g) ?? []).map((line) => `(${line}) Tj 0 -14 Td`);
	return pdfOf(Buffer.from(`BT /F1 12 Tf 40 700 Td ${lines.join(" ")} ET`));
}
