// A model that stops answering. WHY: without a deadline an assessment holds one of three places for
// as long as the model hangs, and the visitor waits for nothing.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JOB, finished, mountMatch, submit } from "../../helpers/match.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";
import { StubLlm } from "../../helpers/stub_llm.js";

const STEPS = ["extract", "judge", "explain"] as const;

let server: TestServer;
let llm: StubLlm;
beforeEach(async () => {
	server = await buildTestServer();
	llm = new StubLlm([
		{
			text: "Schedulers",
			category: "skills",
			priority: "must",
			verdict: "no_evidence",
			claim_ids: [],
		},
	]);
});
afterEach(() => server.close());

async function assessed(page: ReturnType<typeof mountMatch>) {
	const { id } = (await (await submit(page, { text: JOB })).json()) as { id: string };
	return { id, match: await finished(page, id) };
}

describe("deadline of an assessment", () => {
	it.each(STEPS)("ends it as failed when the model hangs in %s", async (step) => {
		llm.hangs = step;
		const { id, match } = await assessed(mountMatch(server, { llm, evaluationTimeoutMs: 30 }));
		expect(match.status).toBe("failed");
		expect(match.error).toBe("The assessment took too long. Please try again later.");
		// The request to the model is given up too, and no later step is paid for.
		expect(llm.calls.map((c) => c.kind)).toEqual(STEPS.slice(0, STEPS.indexOf(step) + 1));
		expect(llm.calls.at(-1)?.signal?.aborted).toBe(true);
		expect(server.logLines).toEqual([
			{
				event: "assessment",
				ref: id.slice(0, 8),
				status: "failed",
				duration_ms: expect.any(Number),
			},
		]);
	});

	it("names step and assessment in every call, and logs the end in one line", async () => {
		// WHY: whoever reads the log has to tell what belongs together. The whole id would let them
		// continue the conversation.
		expect(STEPS.length).toBeGreaterThan(0);
		const { id, match } = await assessed(mountMatch(server, { llm }));
		expect(match.status).toBe("done");
		const ref = id.slice(0, 8);
		expect(llm.calls.map((c) => [c.kind, c.step, c.ref])).toEqual(STEPS.map((s) => [s, s, ref]));
		expect(server.logLines).toEqual([
			{ event: "assessment", ref, status: "done", duration_ms: expect.any(Number) },
		]);
	});
});

describe("deadline of a question", () => {
	it("says so and stores nothing when the model hangs", async () => {
		const page = mountMatch(server, { llm, questionTimeoutMs: 30 });
		const { id } = await assessed(page);
		llm.hangs = "chat";
		const res = await Promise.race([
			page.rawFetch(`/api/match/${id}/questions`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ question: "Would they move?" }),
			}),
			// Only ends a broken run.
			new Promise<undefined>((r) => setTimeout(() => r(undefined), 2_000).unref()),
		]);
		expect(res?.status).toBe(502);
		expect(await res?.json()).toEqual({
			error: "The answer took too long. Please try again later.",
		});
		expect(llm.calls.at(-1)).toMatchObject({ kind: "chat", step: "chat", ref: id.slice(0, 8) });
		expect(llm.calls.at(-1)?.signal?.aborted).toBe(true);
		expect(server.matches.get(id)?.messages).toEqual([]);
	});
});
