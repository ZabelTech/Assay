// Who gets in: at most three submissions at once, and a total per day over all visitors. WHY: every
// submission holds megabytes and costs money, and anyone can send one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { JOB, finished, submit } from "../../helpers/match.js";
import {
	type BuildTestServerOpts,
	type TestServer,
	buildTestServer,
} from "../../helpers/server.js";
import { StubLlm } from "../../helpers/stub_llm.js";

let server: TestServer;
afterEach(() => server.close());

const newLlm = () =>
	new StubLlm([
		{
			text: "Schedulers",
			category: "skills",
			priority: "must",
			verdict: "no_evidence",
			claim_ids: [],
		},
	]);

async function start(opts: BuildTestServerOpts = {}) {
	server = await buildTestServer({
		llm: newLlm(),
		clientIpHeader: "fly-client-ip",
		...opts,
	});
}

const from = (ip: string) => ({ "fly-client-ip": ip });
const idOf = async (res: Response) => ((await res.json()) as { id: string }).id;
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

// Undefined when there is no answer. The wait only ends a broken run.
const inTime = (res: Promise<Response>) =>
	Promise.race([res, new Promise<undefined>((r) => setTimeout(() => r(undefined), 2_000).unref())]);

// A parser that reads nothing until the test opens it.
function waitingParser() {
	let open!: () => void;
	const opened = new Promise<void>((resolve) => {
		open = resolve;
	});
	const parser = {
		waiting: 0,
		open,
		async extractText() {
			parser.waiting++;
			await opened;
			return JOB;
		},
	};
	return parser;
}

async function threeHeldUploads(opts: BuildTestServerOpts = {}) {
	const parser = waitingParser();
	await start({ pdfParser: parser, ...opts });
	const uploads = [1, 2, 3].map(() => submit(server, { pdf: JOB }));
	await vi.waitFor(() => expect(parser.waiting).toBe(3));
	return { parser, uploads };
}

describe("submissions at once", () => {
	it("answers busy to the fourth upload while three are read, and charges nobody for it", async () => {
		// WHY: twenty uploads at once took a machine of 512 MB down.
		const { parser, uploads } = await threeHeldUploads({ ipLimits: { matches_per_day: 4 } });
		const fourth = await inTime(submit(server, { pdf: JOB }));
		expect(fourth?.status).toBe(503);
		expect(await errorOf(fourth!)).toBe(
			"Too many assessments are running right now. Please try again in a minute.",
		);

		parser.open();
		const answers = await Promise.all(uploads);
		expect(answers.map((r) => r.status)).toEqual([202, 202, 202]);
		for (const res of answers) await finished(server, await idOf(res));
		// Three of the four attempts of this address are used. A charged refusal would make this a 429.
		expect((await submit(server, { text: JOB })).status).toBe(202);
	});

	it("counts a running evaluation until it ends", async () => {
		let open!: () => void;
		const opened = new Promise<void>((resolve) => {
			open = resolve;
		});
		const llm = newLlm();
		const answer = llm.json.bind(llm);
		llm.json = async (req) => {
			await opened;
			return answer(req);
		};
		await start({ llm });
		const ids = [];
		for (let i = 0; i < 3; i++) ids.push(await idOf(await submit(server, { text: JOB })));
		expect((await submit(server, { text: JOB })).status).toBe(503);

		open();
		for (const id of ids) expect((await finished(server, id)).status).toBe("done");
		expect((await submit(server, { text: JOB })).status).toBe(202);
	});

	it("frees the place of a submission that is turned down", async () => {
		await start({ pdfParser: { extractText: () => Promise.reject(new Error("broken file")) } });
		for (let i = 0; i < 3; i++) expect((await submit(server, { pdf: JOB })).status).toBe(422);
		expect((await submit(server, { text: JOB })).status).toBe(202);
	});

	it("answers busy without reading the upload", async () => {
		// WHY: the size limit reads a body that names no length. A check behind it would first take in
		// 5 MB from a sender who then stalls.
		const { parser, uploads } = await threeHeldUploads();
		let pulls = 0;
		const endless = new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					// One piece, and then nothing more for ever.
					if (pulls++ === 0) controller.enqueue(new TextEncoder().encode("--b\r\n"));
				},
			},
			{ highWaterMark: 0 },
		);
		const fourth = server.rawFetch("/api/match", {
			method: "POST",
			headers: { "content-type": "multipart/form-data; boundary=b" },
			body: endless,
			duplex: "half",
		} as RequestInit);
		expect((await inTime(fourth))?.status).toBe(503);
		expect(pulls).toBe(0);
		parser.open();
		await Promise.all(uploads);
	});

	it("answers at once, however long the model takes", async () => {
		// WHY: a proxy closes an idle request after a minute, and an assessment can take five.
		const llm = newLlm();
		llm.hangs = "extract";
		await start({ llm });
		expect((await inTime(submit(server, { text: JOB })))?.status).toBe(202);
	});

	it("survives a database that refuses the last write, and frees the place", async () => {
		// WHY: nobody waits for this write. Unheard, its error would end the server for everyone.
		await start();
		server.matches.finish = server.matches.fail = () => {
			throw new Error("database or disk is full");
		};
		for (let i = 0; i < 4; i++) {
			expect((await submit(server, { text: JOB })).status).toBe(202);
			await vi.waitFor(() =>
				expect(server.logLines.filter((l) => l.event === "fault")).toHaveLength(i + 1),
			);
		}
	});
});

describe("totals of a day over all visitors", () => {
	it("counts assessments that start, and charges nobody once they are used up", async () => {
		// WHY: a limit per address does not bound the bill of someone with many addresses. A link that
		// cannot be read costs nothing, so it must not use up the day of the others.
		await start({ env: { MATCHES_PER_DAY_TOTAL: "1" } });
		expect((await submit(server, { url: "nope" }, from("198.51.100.1"))).status).toBe(400);
		expect((await submit(server, { text: JOB }, from("198.51.100.2"))).status).toBe(202);
		const third = await submit(server, { text: JOB }, from("198.51.100.3"));
		expect(third.status).toBe(503);
		expect(await errorOf(third)).toBe(
			"Today's assessments are used up. Please try again tomorrow.",
		);
		const charged = server.db.prepare("SELECT DISTINCT ip FROM ip_events ORDER BY ip").all();
		expect(charged).toEqual([{ ip: "198.51.100.1" }, { ip: "198.51.100.2" }]);
	});

	it("counts questions, also when they arrive together", async () => {
		const llm = newLlm();
		await start({ llm, env: { QUESTIONS_PER_DAY_TOTAL: "2" } });
		const id = await idOf(await submit(server, { text: JOB }));
		await finished(server, id);
		const ask = (ip: string) =>
			server.rawFetch(`/api/match/${id}/questions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...from(ip) },
				body: JSON.stringify({ question: "Would they move?" }),
			});
		const answers = await Promise.all([1, 2, 3, 4].map((n) => ask(`198.51.100.${n}`)));
		expect(answers.map((r) => r.status).sort()).toEqual([200, 200, 503, 503]);
		expect(llm.prompts.chat).toHaveLength(2);
		expect(
			server.db.prepare("SELECT COUNT(*) AS n FROM ip_events WHERE kind = 'question'").get(),
		).toEqual({ n: 2 });
	});
});
