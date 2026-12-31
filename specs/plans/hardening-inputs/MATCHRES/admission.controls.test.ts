// Controls for the admission of submissions. Written during planning. On the tree as found every
// case fails; on a prototype with the admission in front of the body limit every case passes.
import { afterEach, describe, expect, it } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import { type BuildTestServerOpts, type TestServer, buildTestServer } from "../../helpers/server.js";
import { StubLlm } from "../../helpers/stub_llm.js";

const JOB = `Staff Engineer at Acme. ${"You will build and run distributed systems with our team. ".repeat(6)}`;
const claims: Claim[] = [
	{
		claim_id: "clm_open",
		subject: "alice@example.com",
		type: "narrative",
		value: { text: "Wrote the open source scheduler" },
		attestation: { level: "self_attested" },
		visibility: "public",
		created_at: "2024-01-01T00:00:00Z",
		updated_at: "2024-01-01T00:00:00Z",
	},
];
const requirement = { text: "Schedulers", category: "skills", priority: "must", verdict: "met", claim_ids: ["clm_open"] } as const;

let server: TestServer;
afterEach(() => server.close());

async function start(llm: StubLlm, opts: BuildTestServerOpts = {}) {
	server = await buildTestServer({ claims, llm, ...opts });
}

function submit(fields: { pdf?: string; text?: string }) {
	const form = new FormData();
	if (fields.text !== undefined) form.set("text", fields.text);
	if (fields.pdf !== undefined) form.set("pdf", new File([fields.pdf], "job.pdf", { type: "application/pdf" }));
	return server.rawFetch("/api/match", { method: "POST", body: form });
}

// A promise the test settles by hand: no timers.
function gate<T>() {
	let open!: (value: T) => void;
	let shut!: (err: Error) => void;
	const promise = new Promise<T>((resolve, reject) => {
		open = resolve;
		shut = reject;
	});
	return { promise, open, shut };
}

const settle = () => new Promise((r) => setTimeout(r, 20));

describe("admission of submissions", () => {
	it("answers busy to the fourth upload while three are being read, and charges nobody for it", async () => {
		// WHY: every upload in progress holds megabytes; twenty at once took the 512 MB machine down.
		await start(new StubLlm([{ ...requirement, claim_ids: ["clm_open"] }]), { ipLimits: { matches_per_day: 4 } });
		const held = gate<string>();
		server.pdfParser.extractText = () => held.promise;
		const three = [1, 2, 3].map(() => submit({ pdf: JOB }));
		await settle();
		const fourth = await submit({ pdf: JOB });
		expect(fourth.status).toBe(503);
		expect(((await fourth.json()) as any).error).toContain("Too many assessments");
		held.open(JOB);
		expect((await Promise.all(three)).map((r) => r.status)).toEqual([202, 202, 202]);
		await settle();
		// Three of four daily attempts are used. A charged refusal would make this one a 429.
		expect((await submit({ text: JOB })).status).toBe(202);
	});

	it("counts running evaluations too", async () => {
		const llm = new StubLlm([{ ...requirement, claim_ids: ["clm_open"] }]);
		const held = gate<void>();
		const json = llm.json.bind(llm);
		llm.json = async (req) => {
			await held.promise;
			return json(req);
		};
		await start(llm);
		for (let i = 0; i < 3; i++) expect((await submit({ text: JOB })).status).toBe(202);
		expect((await submit({ text: JOB })).status).toBe(503);
		held.open();
		await settle();
		expect((await submit({ text: JOB })).status).toBe(202);
	});

	it("frees the slot of a submission that is turned down", async () => {
		await start(new StubLlm([{ ...requirement, claim_ids: ["clm_open"] }]));
		server.pdfParser.extractText = () => Promise.reject(new Error("broken file"));
		for (let i = 0; i < 3; i++) expect((await submit({ pdf: JOB })).status).toBe(422);
		expect((await submit({ text: JOB })).status).toBe(202);
	});

	it("answers busy without reading the upload", { timeout: 5_000 }, async () => {
		// WHY: the body limit reads a body that has no Content-Length. A check behind it would run
		// after up to 5 MB were buffered for a sender who then stalls.
		await start(new StubLlm([{ ...requirement, claim_ids: ["clm_open"] }]));
		const held = gate<string>();
		server.pdfParser.extractText = () => held.promise;
		const three = [1, 2, 3].map(() => submit({ pdf: JOB }));
		await settle();
		const endless = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode("--b\r\n"));
			},
		});
		const fourth = await server.rawFetch("/api/match", {
			method: "POST",
			headers: { "content-type": "multipart/form-data; boundary=b" },
			body: endless,
			duplex: "half",
		} as RequestInit);
		expect(fourth.status).toBe(503);
		held.open(JOB);
		await Promise.all(three);
	});
});
