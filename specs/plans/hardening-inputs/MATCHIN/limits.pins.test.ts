// Pins for bounds of the recruiter page that exist today and that no test held. Written during
// planning and run on the baseline: all pass there, and each planted fault named in a comment made
// its case fail. Every case asserts the status and that the model was not called, because a bound
// that answers late has already cost money.
import { afterEach, describe, expect, it } from "vitest";
import { type TestServer, buildTestServer } from "../../helpers/server.js";
import { StubLlm } from "../../helpers/stub_llm.js";

const JOB = `Staff Engineer at Acme. ${"You will build and run distributed systems with our team. ".repeat(6)}`;

let server: TestServer;
let llm: StubLlm;
afterEach(() => server.close());

async function start() {
	llm = new StubLlm([{ text: "Schedulers", category: "skills", priority: "must", verdict: "no_evidence", claim_ids: [] }]);
	server = await buildTestServer({ llm });
}

function submit(fields: { pdf?: Uint8Array; text?: string }) {
	const form = new FormData();
	if (fields.text !== undefined) form.set("text", fields.text);
	if (fields.pdf !== undefined) form.set("pdf", new File([fields.pdf], "job.pdf", { type: "application/pdf" }));
	return server.rawFetch("/api/match", { method: "POST", body: form });
}

async function finishedMatch(): Promise<string> {
	const res = await submit({ text: JOB });
	expect(res.status).toBe(202);
	const { id } = (await res.json()) as { id: string };
	for (let i = 0; i < 200; i++) {
		const body = (await (await server.rawFetch(`/api/match/${id}`)).json()) as { status: string };
		if (body.status === "done") return id;
		await new Promise((r) => setTimeout(r, 5));
	}
	throw new Error("evaluation did not finish");
}

const ask = (id: string, body: string) =>
	server.rawFetch(`/api/match/${id}/questions`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body,
	});

const rows = () => (server.db.prepare("SELECT COUNT(*) AS n FROM matches").get() as { n: number }).n;

describe("bounds of the recruiter page", () => {
	it("refuses an upload above 5 MB and stores nothing", async () => {
		// Planted fault: `maxSize: MAX_UPLOAD_BYTES + 10_000,` -> `maxSize: 5_000_000_000,`
		await start();
		const res = await submit({ pdf: new Uint8Array(5 * 1024 * 1024 + 20_000) });
		expect(res.status).toBe(413);
		expect(rows()).toBe(0);
		expect(llm.prompts.extract).toHaveLength(0);
	});

	it("refuses a pasted text above 60,000 characters before any model call", async () => {
		// Planted fault: `if (trimmed.length > MAX_CHARS) {` -> `if (false) {`
		await start();
		const res = await submit({ text: "x".repeat(60_001) });
		expect(res.status).toBe(422);
		expect(rows()).toBe(0);
		expect(llm.prompts.extract).toHaveLength(0);
	});

	it("ends a conversation after 30 questions", async () => {
		// Planted fault: `if (match.messages.length >= MAX_QUESTIONS_PER_MATCH * 2) {` -> `if (false) {`
		await start();
		const id = await finishedMatch();
		for (let i = 0; i < 30; i++) server.matches.addExchange(id, `question ${i}`, `answer ${i}`);
		const res = await ask(id, JSON.stringify({ question: "One more?" }));
		expect(res.status).toBe(429);
		expect(((await res.json()) as { error: string }).error).toContain("reached its limit");
		expect(llm.prompts.chat).toHaveLength(0);
	});

	it("refuses a question body above 10,000 bytes before any model call", async () => {
		// Planted fault: `bodyLimit({ maxSize: 10_000 })` -> `bodyLimit({ maxSize: 10_000_000_000 })`.
		// The body is valid JSON with a short question, so that only the size can refuse it.
		await start();
		const id = await finishedMatch();
		const res = await ask(id, JSON.stringify({ question: "Short?", padding: "x".repeat(10_001) }));
		expect(res.status).toBe(413);
		expect(llm.prompts.chat).toHaveLength(0);
	});
});
