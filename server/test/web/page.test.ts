import { afterEach, expect, it } from "vitest";
import type { Claim } from "../../src/domain/types.js";
import { JOB } from "../helpers/match.js";
import { liveFetch, openPage, parsePage } from "../helpers/page.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

const identity: Claim = {
	claim_id: "clm_candidate",
	subject: "alice@example.com",
	type: "identity",
	value: { name: "Sample Candidate", headline: "Builds schedulers" },
	attestation: { level: "self_attested" },
	visibility: "public",
	created_at: "2024-01-01T00:00:00Z",
	updated_at: "2024-01-01T00:00:00Z",
};

const QUESTION = "Is this remote?";
const TOO_LONG = "q".repeat(1001);
const UNKNOWN_ID = "0".repeat(32);
const HTTPS_LINK = "hTtPs://jobs.example/role";
const JAVASCRIPT_LINK = "javascript:alert(1)";
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function model() {
	const llm = new StubLlm([
		{
			text: "Build schedulers",
			category: "skills",
			priority: "must",
			verdict: "met",
			claim_ids: [],
		},
	]);
	llm.betweenTheLines = [
		{
			text: "Be on call",
			category: "conditions",
			priority: "nice",
			verdict: "partial",
			claim_ids: [],
			clue: "24/7 coverage",
		},
	];
	return llm;
}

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

type Page = ReturnType<typeof openPage>;
type LiveFetch = ReturnType<typeof liveFetch>;
type Answer = LiveFetch["answers"][number];
let server: TestServer | undefined;
let page: Page | undefined;
let parsed: ReturnType<typeof parsePage> | undefined;
let held: HeldLlm | undefined;

afterEach(async () => {
	try {
		page?.close();
		parsed?.defaultView.close();
	} finally {
		page = undefined;
		parsed = undefined;
		held?.release();
		held = undefined;
		await turn();
		server?.close();
		server = undefined;
	}
});

function launch(options: Parameters<typeof openPage>[0]) {
	page = openPage(options);
	return page;
}

function holdModel() {
	const fixture = model();
	held = new HeldLlm(fixture.requirements);
	held.betweenTheLines = fixture.betweenTheLines;
	return held;
}

async function start(llm = model()) {
	server = await buildTestServer({
		llm,
		claims: [identity],
		publicFetch: async () => ({ body: Buffer.from(JOB), contentType: "text/plain" }),
	});
	return liveFetch(server);
}

const fields = (name: string, value: string): Parameters<LiveFetch>[1] => ({
	method: "POST",
	body: [[name, value]],
});
const questionBody = (question: string) => ({
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify({ question }),
});

async function answer(
	fetch: LiveFetch,
	path: string,
	status = 200,
	init?: Parameters<LiveFetch>[1],
) {
	expect((await fetch(path, init)).status, path).toBe(status);
	return fetch.answers.at(-1)!;
}

const field = (browser: Page, id: string) => browser.document.getElementById(id);
const text = (browser: Page, id: string) => field(browser, id).textContent;

function expectView(browser: Page, view: string) {
	expect(
		Array.from<any>(browser.document.querySelector("main").children)
			.filter((element) => element.id !== "status" && !element.hidden)
			.map((element) => element.id),
	).toEqual([view]);
}

async function submit(browser: Page, form: string) {
	field(browser, form).dispatchEvent(
		new browser.document.defaultView.Event("submit", { bubbles: true, cancelable: true }),
	);
	await browser.advance();
}

async function paste(browser: Page, job = JOB) {
	field(browser, "text").value = job;
	await submit(browser, "job");
}

async function ask(browser: Page, question = QUESTION) {
	field(browser, "question-text").value = question;
	await submit(browser, "ask");
}

function scoreLink(browser: Page) {
	const link = field(browser, "scores").querySelector("a");
	expect(link).not.toBeNull();
	return link;
}

it("follows a job from the form through polling, a question and the public read-only entry", async () => {
	const llm = holdModel();
	const fetch = await start(llm);
	const browser = launch({ fetch });
	await browser.advance();
	expectView(browser, "start");
	expect(text(browser, "name")).toBe("Sample Candidate");
	expect(text(browser, "headline")).toBe("Builds schedulers");
	expect(browser.requests).toEqual([
		{ method: "GET", path: "/api/highscores", at: 0 },
		{ method: "GET", path: "/api/profile", at: 0 },
	]);

	await paste(browser);
	const [submitted, running] = fetch.answers.slice(2);
	expect(submitted).toMatchObject({ method: "POST", path: "/api/match", status: 202 });
	const matchPath = `/api/match/${submitted!.body.id}`;
	expect(fetch.answers.slice(2)).toHaveLength(2);
	expect(running).toMatchObject({ path: matchPath, status: 200, body: { status: "running" } });
	expectView(browser, "waiting");

	llm.release();
	for (let polls = 0; polls < 20 && field(browser, "result").hidden; polls++) {
		await browser.advance(2500);
	}
	expectView(browser, "result");
	expect(text(browser, "title")).toBe("Staff Engineer · Acme");
	expect(text(browser, "summary")).toBe(llm.summary);
	expect(text(browser, "requirements")).toContain("Build schedulers");
	expect(text(browser, "inferred")).toContain("24/7 coverage");

	await ask(browser);
	expect(fetch.answers.at(-1)).toMatchObject({
		method: "POST",
		path: `${matchPath}/questions`,
		status: 200,
		body: { answer: llm.answers[0] },
	});
	expect(text(browser, "messages")).toContain(QUESTION);
	expect(text(browser, "messages")).toContain(llm.answers[0]);

	await browser.navigate("");
	expectView(browser, "start");
	const link = scoreLink(browser);
	expect(link.textContent).toBe("Staff Engineer");
	const hash = link.getAttribute("href");
	expect(hash).toMatch(/^#job-[0-9a-f]{32}$/);
	const before = browser.requests.length;
	link.click();
	await browser.advance();
	expect(browser.requests.slice(before)).toEqual([
		{ method: "GET", path: `/api/highscores/${hash.slice(5)}`, at: expect.any(Number) },
	]);
	expectView(browser, "result");
	expect(field(browser, "source").hidden).toBe(false);
	expect(field(browser, "source-text").hidden).toBe(false);
	expect(text(browser, "source-text")).toBe(JOB.trim());
	expect(field(browser, "ask").hidden).toBe(true);
	expect(text(browser, "messages")).toContain(QUESTION);
	expect(text(browser, "messages")).toContain(llm.answers[0]);
});

it("shows the reason when a submitted job cannot be assessed", async () => {
	const llm = model();
	llm.isJob = false;
	const fetch = await start(llm);
	const browser = launch({ fetch });
	await browser.advance();
	await paste(browser);
	const failure = fetch.answers.at(-1);
	expect(failure).toMatchObject({ status: 200, body: { status: "failed" } });
	expect(failure!.body.error).toContain("could not find a job description");
	expectView(browser, "failed");
	expect(text(browser, "failure")).toBe(failure!.body.error);
	expect(text(browser, "status")).toBe(failure!.body.error);
});

it("restores a question the server rejects so the visitor can edit it", async () => {
	const fetch = await start();
	const browser = launch({ fetch });
	await browser.advance();
	await paste(browser);
	expectView(browser, "result");
	await ask(browser, TOO_LONG);
	const rejection = fetch.answers.at(-1);
	expect(rejection).toMatchObject({
		status: 400,
		body: { error: expect.stringContaining("1000") },
	});
	expect(field(browser, "question-text").value).toBe(TOO_LONG);
	expect(text(browser, "ask-error")).toBe(rejection!.body.error);
	expect(field(browser, "messages").children).toHaveLength(0);
});

async function linkedEntry(fetch: LiveFetch, url = HTTPS_LINK) {
	const posted = await answer(fetch, "/api/match", 202, fields("url", url));
	await turn();
	const poll = await answer(fetch, `/api/match/${posted.body.id}`);
	expect(poll.body.status).toBe("done");
	const scores = await answer(fetch, "/api/highscores");
	const entry = scores.body.find(
		(item: { title: string }) => item.title === poll.body.result.title,
	);
	expect(entry?.id).toMatch(/^[0-9a-f]{32}$/);
	return answer(fetch, `/api/highscores/${entry.id}`);
}

async function recordJourney() {
	const llm = holdModel();
	const fetch = await start(llm);
	const emptyScores = await answer(fetch, "/api/highscores");
	const profile = await answer(fetch, "/api/profile");
	const submitJob = await answer(fetch, "/api/match", 202, fields("text", JOB));
	const match = `/api/match/${submitJob.body.id}`;
	const running = await answer(fetch, match);
	expect(running.body.status).toBe("running");
	llm.release();
	await turn();
	const result = await answer(fetch, match);
	expect(result.body.status).toBe("done");
	const wanted = await answer(fetch, `${match}/questions`, 200, questionBody(QUESTION));
	const rejected = await answer(fetch, `${match}/questions`, 400, questionBody(TOO_LONG));
	const listing = await answer(fetch, "/api/highscores");
	const full = await answer(fetch, `/api/highscores/${listing.body[0].id}`);

	llm.title = "Site engineer";
	const linked = await linkedEntry(fetch);
	const resetScores = await answer(fetch, "/api/highscores");
	const blank = await answer(fetch, "/api/match", 400, { method: "POST", body: [] });
	llm.isJob = false;
	const failedJob = await answer(fetch, "/api/match", 202, fields("text", JOB));
	await turn();
	const failed = await answer(fetch, `/api/match/${failedJob.body.id}`);
	expect(failed.body.status).toBe("failed");
	const missingRun = await answer(fetch, `/api/match/${UNKNOWN_ID}`, 404);
	const missingEntry = await answer(fetch, `/api/highscores/${UNKNOWN_ID}`, 404);

	return {
		emptyScores,
		profile,
		submitJob,
		running,
		result,
		wanted,
		rejected,
		listing,
		full,
		linked,
		resetScores,
		blank,
		failedJob,
		failed,
		missingRun,
		missingEntry,
	};
}

// These fields drive lookups, branches or styles, or are omitted from the rendered text.
const NON_TEXT_FIELDS = new Set([
	"id",
	"status",
	"messages.role",
	"result.categories.id",
	"result.requirements.id",
	"result.requirements.category",
	"result.requirements.priority",
	"result.requirements.verdict",
	"source.kind",
]);

function eventAttributes(document: ReturnType<typeof parsePage>) {
	const names: string[] = [];
	for (const node of document.querySelectorAll("*")) {
		for (const { name } of node.attributes)
			if (name.toLowerCase().startsWith("on")) names.push(name);
	}
	return names;
}

it("keeps every displayed string from the routes as text across the journey and error views", async () => {
	const recorded = await recordJourney();
	const unseen = new Map<string, string>();
	let counter = 0;

	function replace(value: any, path: string): any {
		if (typeof value === "string" && !NON_TEXT_FIELDS.has(path)) {
			const marker = `<img onerror="">fixture-${++counter}.`;
			unseen.set(marker, path);
			return marker;
		}
		if (Array.isArray(value)) return value.map((item) => replace(item, path));
		if (value && typeof value === "object") {
			const entries = Object.entries(value).map(([key, child]) => [
				key,
				// A category without a score displays "Not asked for" in place of its note.
				path === "result.categories" && key === "note" && value.score === null
					? child
					: replace(child, path ? `${path}.${key}` : key),
			]);
			return Object.fromEntries(entries);
		}
		return value;
	}

	const replies = Object.fromEntries(
		Object.entries(recorded).map(([key, response]) => [
			key,
			{ ...response, body: replace(response.body, "") },
		]),
	) as typeof recorded;
	const remaining = [
		replies.emptyScores,
		replies.profile,
		replies.submitJob,
		replies.running,
		replies.result,
		replies.wanted,
		replies.rejected,
		replies.listing,
		replies.full,
		replies.linked,
		replies.resetScores,
		replies.blank,
		replies.failedJob,
		replies.failed,
		replies.missingRun,
		replies.missingEntry,
	];
	const browser = launch({
		fetch(path, init) {
			const reply = remaining.shift();
			expect(reply).toMatchObject({ path, method: init?.method ?? "GET" });
			return Response.json(reply!.body, { status: reply!.status });
		},
	});
	const dangerous = () =>
		Array.from(browser.document.querySelectorAll("img, script, iframe, object, embed"));
	const originalElements = dangerous();
	function checkText() {
		expect(dangerous()).toEqual(originalElements);
		expect(eventAttributes(browser.document)).toEqual([]);
		const content = browser.document.documentElement.textContent as string;
		for (const [marker] of unseen) if (content.includes(marker)) unseen.delete(marker);
	}

	await browser.advance();
	checkText();
	await paste(browser);
	expectView(browser, "waiting");
	checkText();
	await browser.advance(2500);
	expectView(browser, "result");
	checkText();
	await ask(browser);
	checkText();
	await ask(browser, TOO_LONG);
	checkText();
	await browser.navigate("");
	expectView(browser, "start");
	checkText();
	scoreLink(browser).click();
	await browser.advance();
	expectView(browser, "result");
	checkText();
	await browser.navigate(`#job-${recorded.linked.path.split("/").at(-1)}`);
	checkText();
	await browser.navigate("");
	checkText();
	await paste(browser, "");
	checkText();
	await paste(browser);
	expectView(browser, "failed");
	checkText();
	await browser.navigate(`#${UNKNOWN_ID}`);
	expectView(browser, "failed");
	checkText();
	await browser.navigate(`#job-${UNKNOWN_ID}`);
	expectView(browser, "failed");
	checkText();

	expect(remaining).toEqual([]);
	expect([...unseen]).toEqual([]);
});

function withSourceUrl(fetch: LiveFetch, entry: Answer, url: string) {
	return Object.assign(
		async (path: string, init?: Parameters<LiveFetch>[1]) => {
			const response = await fetch(path, init);
			if (path !== entry.path) return response;
			const body = (await response.json()) as { source: { kind: string; url: string } };
			return Response.json(
				{ ...body, source: { ...body.source, url } },
				{ status: response.status },
			);
		},
		{ pending: fetch.pending },
	);
}

function expectPlainSource(browser: Page, url: string) {
	expectView(browser, "result");
	expect(field(browser, "source").hidden).toBe(false);
	const link = field(browser, "source-link");
	expect(link.hidden).toBe(false);
	expect(link.textContent).toBe(url);
	expect(link.getAttribute("href")).toBeNull();
	for (const anchor of browser.document.querySelectorAll("a[href]")) {
		expect(["http:", "https:"]).toContain(
			new URL(anchor.getAttribute("href"), browser.document.baseURI).protocol,
		);
	}
}

it.each([JAVASCRIPT_LINK, "java\tscript:alert(1)", ` ${JAVASCRIPT_LINK}`, "data:text/html,x"])(
	"shows the job link %j as text without an active URL",
	async (url) => {
		const fetch = await start();
		const entry = await linkedEntry(fetch);
		const browser = launch({
			hash: `#job-${entry.path.split("/").at(-1)}`,
			fetch: withSourceUrl(fetch, entry, url),
		});
		await browser.advance();
		expectPlainSource(browser, url);
	},
);

it("drops the old href when a permitted job link is followed by a refused one", async () => {
	const llm = model();
	const fetch = await start(llm);
	const safe = await linkedEntry(fetch);
	llm.title = "Site engineer";
	const refused = await linkedEntry(fetch, "http://jobs.example/other");
	const browser = launch({
		hash: `#job-${safe.path.split("/").at(-1)}`,
		fetch: withSourceUrl(fetch, refused, JAVASCRIPT_LINK),
	});
	await browser.advance();
	expectView(browser, "result");
	expect(field(browser, "source-link").getAttribute("href")).toBe(HTTPS_LINK);
	await browser.navigate(`#job-${refused.path.split("/").at(-1)}`);
	expectPlainSource(browser, JAVASCRIPT_LINK);
});

it("keeps executable scripts and styles external so the page can use a strict policy", () => {
	const document = parsePage();
	parsed = document;
	const scripts = Array.from<any>(document.querySelectorAll("script"));
	expect(scripts.some((script) => script.getAttribute("src") === "/app.js")).toBe(true);
	for (const script of scripts) {
		expect(script.getAttribute("src")).toBeTruthy();
		expect(script.textContent).toBe("");
	}
	expect(eventAttributes(document)).toEqual([]);
	expect(document.querySelectorAll("style, [style]")).toHaveLength(0);
});
