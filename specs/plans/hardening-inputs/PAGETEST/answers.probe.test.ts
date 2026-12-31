// Planning probe, run on 2026-12-30 on the tree as found. It is not a test of the page: it prints
// the JSON bodies that the routes behind the six calls of web/app.js give, and it counts how many
// turns of the event loop an in-process request needs. Use it as the start of the function that
// records real answers for the page tests. Written before MATCHDATA: by then the
// subject must be verified, or every route but the profile answers 503.
// Run: node node_modules/vitest/vitest.mjs run --root server test/web/answers.probe.test.ts
import { afterEach, expect, it } from "vitest";
import type { Claim } from "../../src/domain/types.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

// A run that stays `running` until the test lets it go on. No sleep, no timer.
class HeldLlm extends StubLlm {
	release: () => void = () => {};
	private readonly gate = new Promise<void>((resolve) => {
		this.release = resolve;
	});
	override async json(...args: Parameters<StubLlm["json"]>) {
		await this.gate;
		return super.json(...args);
	}
}

const JOB = `Staff Engineer at Acme. ${"You will build and run distributed systems with our team. ".repeat(6)}`;
const identity: Claim = {
	claim_id: "clm_id",
	subject: "alice@example.com",
	type: "identity",
	value: { name: "Alice Example", headline: "Builds schedulers" },
	attestation: { level: "self_attested" },
	visibility: "public",
	created_at: "2024-01-01T00:00:00Z",
	updated_at: "2024-01-01T00:00:00Z",
};
const requirements = [
	{ text: "Schedulers", category: "skills", priority: "must", verdict: "met", claim_ids: [] },
	{
		text: "Kubernetes",
		category: "skills",
		priority: "nice",
		verdict: "no_evidence",
		claim_ids: [],
	},
] as const;

let server: TestServer;
afterEach(() => server.close());

const turn = () => new Promise((resolve) => setImmediate(resolve));

// Sends a request and counts the turns of the event loop until its JSON body is there.
async function call(path: string, init?: RequestInit) {
	let answer: { status: number; body: unknown } | undefined;
	void server.rawFetch(path, init).then(async (res) => {
		answer = { status: res.status, body: await res.json() };
	});
	let turns = 0;
	while (answer === undefined && turns < 50) {
		await turn();
		turns++;
	}
	if (!answer) throw new Error(`no answer for ${path} after 50 turns`);
	return { ...answer, turns };
}

function text(job: string) {
	const form = new FormData();
	form.set("text", job);
	return { method: "POST", body: form };
}

const question = (q: string) => ({
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify({ question: q }),
});

it("prints the answers of the six calls and the turns each one needs", async () => {
	const llm = new HeldLlm(requirements.map((r) => ({ ...r, claim_ids: [] })));
	llm.betweenTheLines = [
		{
			text: "Is on call",
			category: "conditions",
			priority: "nice",
			verdict: "partial",
			claim_ids: [],
			clue: "24/7",
		},
	];
	server = await buildTestServer({ llm, claims: [identity] });
	const seen: Record<string, unknown> = {};

	seen["GET /api/profile"] = await call("/api/profile");
	seen["GET /api/highscores (empty)"] = await call("/api/highscores");

	const submitted = await call("/api/match", text(JOB));
	seen["POST /api/match"] = submitted;
	const { id } = submitted.body as { id: string };

	seen["GET /api/match/:id (running)"] = await call(`/api/match/${id}`);
	llm.release();
	let turnsUntilDone = 0;
	for (; turnsUntilDone < 50; turnsUntilDone++) {
		if (
			((await (await server.rawFetch(`/api/match/${id}`)).json()) as { status: string }).status !==
			"running"
		)
			break;
		await turn();
	}
	seen["turns of the event loop from release to done"] = turnsUntilDone;
	seen["GET /api/match/:id (done)"] = await call(`/api/match/${id}`);

	seen["POST /api/match/:id/questions"] = await call(
		`/api/match/${id}/questions`,
		question("Remote?"),
	);
	seen["GET /api/match/:id (after one question)"] = await call(`/api/match/${id}`);

	const list = await call("/api/highscores");
	seen["GET /api/highscores"] = list;
	const publicId = (list.body as { id: string }[])[0]?.id;
	seen["GET /api/highscores/:id"] = await call(`/api/highscores/${publicId}`);

	// Errors, as the page can meet them.
	seen["GET /api/match/<unknown>"] = await call(`/api/match/${"0".repeat(32)}`);
	seen["GET /api/highscores/<unknown>"] = await call(`/api/highscores/${"0".repeat(32)}`);
	seen["POST /api/match (empty form)"] = await call("/api/match", {
		method: "POST",
		body: new FormData(),
	});
	seen["POST /api/match (text too short)"] = await call("/api/match", text("too short"));
	seen["POST /api/match/<unknown>/questions"] = await call(
		`/api/match/${"0".repeat(32)}/questions`,
		question("Remote?"),
	);
	seen["POST /api/match/:id/questions (empty)"] = await call(
		`/api/match/${id}/questions`,
		question(" "),
	);

	console.log(JSON.stringify(seen, null, 1));
	expect(turnsUntilDone).toBeLessThan(50);
});

it("prints the answer of a run that the model refuses", async () => {
	const llm = new StubLlm([]);
	llm.isJob = false;
	server = await buildTestServer({ llm });
	const { body } = await call("/api/match", text(JOB));
	await turn();
	const failed = await call(`/api/match/${(body as { id: string }).id}`);
	console.log(JSON.stringify({ "GET /api/match/:id (failed)": failed }, null, 1));
	expect((failed.body as { status: string }).status).toBe("failed");
});
