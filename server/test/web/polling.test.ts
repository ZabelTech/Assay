import { afterEach, beforeAll, expect, it } from "vitest";
import { openPage, recordPageAnswers } from "../helpers/page.js";

const ID = "1".repeat(32);
const OTHER_ID = "2".repeat(32);
const MATCH = `/api/match/${ID}`;
const STILL_RUNNING =
	"This is taking much longer than it should. Reload this page later to see whether it has finished.";

type Page = ReturnType<typeof openPage>;
let page: Page | undefined;
let bodies: Awaited<ReturnType<typeof recordPageAnswers>>;

beforeAll(async () => {
	bodies = await recordPageAnswers();
});

afterEach(() => {
	page?.close();
	page = undefined;
});

function visit(respond: (path: string) => Response | Promise<Response>) {
	page = openPage({
		hash: `#${ID}`,
		fetch(path) {
			if (path === "/api/profile") return Response.json({ ready: true });
			if (path === "/api/highscores") return Response.json([]);
			return respond(path);
		},
	});
	return page;
}

const polls = (browser: Page) => browser.requests.filter(({ path }) => path === MATCH);
const field = (browser: Page, id: string) => browser.document.getElementById(id);

function expectView(browser: Page, id: string) {
	const visible = Array.from<any>(browser.document.querySelector("main").children)
		.filter((element) => element.id !== "status" && !element.hidden)
		.map((view) => view.id);
	expect(visible).toEqual([id]);
}

it.each([400, 403, 404, 410, 499])(
	"ends a poll on HTTP %i without making the visitor wait",
	async (status) => {
		const message = "This assessment is unavailable.";
		const browser = visit(() => Response.json({ error: message }, { status }));
		await browser.advance(10_000);
		expect(polls(browser)).toHaveLength(1);
		expectView(browser, "failed");
		expect(field(browser, "failure").textContent).toBe(message);
		expect(browser.pendingTimers()).toBe(0);
	},
);

it.each([408, 429, 500, 503, "offline"])(
	"recovers from intermittent %s misses when a poll answers",
	async (status) => {
		let calls = 0;
		const browser = visit(() => {
			calls++;
			if (calls === 3) return Response.json(bodies.running);
			if (calls === 6) return Response.json(bodies.done);
			if (typeof status !== "number") throw new Error("offline");
			return Response.json({ error: "Try again." }, { status });
		});
		await browser.advance(7500);
		expectView(browser, "waiting");
		expect(polls(browser)).toHaveLength(4);
		await browser.advance(60_000);
		expectView(browser, "result");
		expect(polls(browser)).toHaveLength(6);
		expect(browser.pendingTimers()).toBe(0);
	},
);

it("ends the wait after three consecutive misses", async () => {
	const message = "The server is busy.";
	const browser = visit(() => Response.json({ error: message }, { status: 503 }));
	await browser.advance(4999);
	expectView(browser, "waiting");
	await browser.advance(1);
	expectView(browser, "failed");
	expect(field(browser, "failure").textContent).toBe(message);
	expect(polls(browser)).toHaveLength(3);
	expect(browser.pendingTimers()).toBe(0);
});

it("shows a failed assessment once without polling again", async () => {
	const browser = visit(() => Response.json(bodies.failed));
	await browser.advance(60_000);
	expectView(browser, "failed");
	expect(field(browser, "failure").textContent).toBe(bodies.failed.error);
	expect(polls(browser)).toHaveLength(1);
	expect(browser.pendingTimers()).toBe(0);
});

it("polls quickly for two minutes, slows down, and stops at ten minutes", async () => {
	const browser = visit(() => Response.json(bodies.running));
	await browser.advance(60_000);
	expect(polls(browser)).toHaveLength(25);
	expectView(browser, "waiting");
	await browser.advance(60_000);
	expect(polls(browser)).toHaveLength(49);
	await browser.advance(9999);
	expect(polls(browser)).toHaveLength(49);
	await browser.advance(1);
	expect(polls(browser).at(-1)?.at).toBe(130_000);
	await browser.advance(470_000);
	const count = polls(browser).length;
	expect(count).toBeLessThanOrEqual(97);
	expectView(browser, "failed");
	expect(field(browser, "failure").textContent).toBe(STILL_RUNNING);
	expect(browser.pendingTimers()).toBe(0);
	await browser.advance(50 * 60_000);
	expect(polls(browser)).toHaveLength(count);
	expect(browser.pendingTimers()).toBe(0);
});

it("stops waiting within a minute when three polls never answer", async () => {
	const browser = visit(() => new Promise(() => {}));
	await browser.advance(49_999);
	expectView(browser, "waiting");
	await browser.advance(10_001);
	expectView(browser, "failed");
	expect(field(browser, "failure").textContent).toContain("No connection.");
	expect(polls(browser).map(({ at }) => at)).toEqual([0, 17_500, 35_000]);
	expect(browser.pendingTimers()).toBe(0);
});

it("keeps one poll loop on return and stops making requests after leaving", async () => {
	const browser = visit(() => Response.json(bodies.running));
	await browser.advance(1000);
	await browser.navigate("");
	expectView(browser, "start");
	const beforeReturn = polls(browser).length;
	await browser.navigate(`#${ID}`);
	await browser.advance(60_000);
	const afterReturn = polls(browser).slice(beforeReturn);
	expect(afterReturn).toHaveLength(25);
	for (const [index, poll] of afterReturn.entries()) {
		expect(poll.at).toBe(1000 + index * 2500);
	}
	await browser.navigate("");
	const beforeLeaving = polls(browser).length;
	await browser.advance(60_000);
	expect(polls(browser)).toHaveLength(beforeLeaving);
	expect(browser.pendingTimers()).toBe(0);
});

it("drops a completed poll that arrives after the visitor has left", async () => {
	let reply!: (response: Response) => void;
	const pending = new Promise<Response>((resolve) => {
		reply = resolve;
	});
	const browser = visit(() => pending);
	await browser.advance();
	expectView(browser, "waiting");
	expect(polls(browser)).toHaveLength(1);
	await browser.navigate("");
	const focusCount = browser.focusCalls.length;
	reply(Response.json(bodies.done));
	await browser.advance();
	expectView(browser, "start");
	expect(browser.focusCalls).toHaveLength(focusCount);
	expect(browser.pendingTimers()).toBe(0);
});

it("drops a late question error when another assessment is open", async () => {
	let reply!: (response: Response) => void;
	const pending = new Promise<Response>((resolve) => {
		reply = resolve;
	});
	const browser = visit((path) =>
		path.endsWith("/questions") ? pending : Response.json(bodies.done),
	);
	await browser.advance();
	expectView(browser, "result");
	const input = field(browser, "question-text");
	input.value = "Is this remote?";
	field(browser, "ask").dispatchEvent(
		new browser.document.defaultView.Event("submit", { bubbles: true, cancelable: true }),
	);
	await browser.advance();
	expect(browser.requests.at(-1)).toMatchObject({ path: `${MATCH}/questions`, method: "POST" });
	await browser.navigate(`#${OTHER_ID}`);
	expectView(browser, "result");
	reply(Response.json({ error: "The model did not answer." }, { status: 502 }));
	await browser.advance();
	expect(field(browser, "ask-error").textContent).toBe("");
	expect(field(browser, "messages").textContent).toBe("");
	expect(input.value).toBe("");
});
