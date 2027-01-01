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
