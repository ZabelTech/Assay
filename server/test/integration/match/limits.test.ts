// The bounds of the recruiter page. WHY: anyone can post here, and each bound caps what a stranger
// can cost. Every case also asserts that the model was not called, because a bound that answers late
// has already cost money.
import { afterEach, describe, expect, it } from "vitest";
import { JOB, finished, submit } from "../../helpers/match.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";
import { StubLlm } from "../../helpers/stub_llm.js";

let server: TestServer;
let llm: StubLlm;
afterEach(() => server.close());

async function start() {
	llm = new StubLlm([
		{
			text: "Schedulers",
			category: "skills",
			priority: "must",
			verdict: "no_evidence",
			claim_ids: [],
		},
	]);
	server = await buildTestServer({ llm });
}

async function finishedMatch(): Promise<string> {
	const res = await submit(server, { text: JOB });
	expect(res.status).toBe(202);
	const { id } = (await res.json()) as { id: string };
	expect((await finished(server, id)).status).toBe("done");
	return id;
}

const ask = (id: string, body: unknown) =>
	server.rawFetch(`/api/match/${id}/questions`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});

const rows = () =>
	(server.db.prepare("SELECT COUNT(*) AS n FROM matches").get() as { n: number }).n;

describe("bounds of the recruiter page", () => {
	it("refuses an upload above 5 MB and stores nothing", async () => {
		await start();
		const res = await submit(server, { pdf: new Uint8Array(5 * 1024 * 1024 + 20_000) });
		expect(res.status).toBe(413);
		expect(rows()).toBe(0);
		expect(llm.prompts.extract).toHaveLength(0);
	});

	it("refuses a pasted text above 60,000 characters before any model call", async () => {
		await start();
		const res = await submit(server, { text: "x".repeat(60_001) });
		expect(res.status).toBe(422);
		expect(rows()).toBe(0);
		expect(llm.prompts.extract).toHaveLength(0);
	});

	it("ends a conversation after 30 questions", async () => {
		await start();
		const id = await finishedMatch();
		for (let i = 0; i < 30; i++) server.matches.addExchange(id, `question ${i}`, `answer ${i}`, []);
		const res = await ask(id, { question: "One more?" });
		expect(res.status).toBe(429);
		expect(((await res.json()) as { error: string }).error).toContain("reached its limit");
		expect(llm.prompts.chat).toHaveLength(0);
	});

	it("refuses a question body above 10,000 bytes before any model call", async () => {
		// A short question in valid JSON, so that only the size can refuse it.
		await start();
		const id = await finishedMatch();
		const res = await ask(id, { question: "Short?", padding: "x".repeat(10_001) });
		expect(res.status).toBe(413);
		expect(llm.prompts.chat).toHaveLength(0);
	});
});
