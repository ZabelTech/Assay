import { afterEach, beforeAll, expect, it } from "vitest";
import { openPage, parsePage, recordPageAnswers } from "../helpers/page.js";

const ID = "1".repeat(32);
type Page = ReturnType<typeof openPage>;
let page: Page | undefined;
let parsed: ReturnType<typeof parsePage> | undefined;
let bodies: Awaited<ReturnType<typeof recordPageAnswers>>;

beforeAll(async () => {
	bodies = await recordPageAnswers();
});

afterEach(() => {
	page?.close();
	page = undefined;
	parsed?.defaultView.close();
	parsed = undefined;
});

function launch(
	hash: string,
	respond: (path: string) => Response | Promise<Response> = () => Response.json(bodies.done),
) {
	page = openPage({
		hash,
		fetch(path) {
			if (path === "/api/profile") return Response.json({ ready: true });
			if (path === "/api/highscores") return Response.json([]);
			return respond(path);
		},
	});
	return page;
}

function views(document: ReturnType<typeof parsePage>) {
	return Array.from<any>(document.querySelector("main").children).filter(
		(element) => element.id !== "status",
	);
}

function expectView(browser: Page, id: string) {
	expect(
		views(browser.document)
			.filter((view) => !view.hidden)
			.map((view) => view.id),
	).toEqual([id]);
}

function expectFocus(browser: Page, view: string, status: string) {
	expectView(browser, view);
	const heading = browser.document.querySelector(`#${view} h1`);
	expect(browser.focusCalls.at(-1)).toEqual({ element: heading, hidden: false });
	expect(browser.document.activeElement).toBe(heading);
	expect(browser.document.getElementById("status").textContent).toBe(status);
}

const ready = () => `The assessment is ready: ${bodies.done.result.overall} out of 100.`;

it("opens a highscore link in loading and focuses the result once it arrives", async () => {
	let reply!: (response: Response) => void;
	const pending = new Promise<Response>((resolve) => {
		reply = resolve;
	});
	const browser = launch(`#job-${bodies.publicId}`, () => pending);
	await browser.advance(1000);
	expectView(browser, "loading");
	expect(browser.focusCalls).toEqual([]);
	expect(browser.document.getElementById("loading").textContent).toContain(
		"Opening the assessment.",
	);
	reply(Response.json(bodies.entry));
	await browser.advance();
	expectFocus(browser, "result", ready());
	expect(browser.focusCalls).toHaveLength(1);
	expect(browser.pendingTimers()).toBe(0);
});

it("leaves loading and announces a missing entry without waiting to retry", async () => {
	const error = "This assessment does not exist.";
	const browser = launch(`#job-${bodies.publicId}`, () =>
		Response.json({ error }, { status: 404 }),
	);
	await browser.advance();
	expectFocus(browser, "failed", error);
	expect(
		browser.requests.filter(({ path }) => path === `/api/highscores/${bodies.publicId}`),
	).toHaveLength(1);
	expect(browser.pendingTimers()).toBe(0);
});

it("leaves loading and announces the error 15 seconds after an entry stops answering", async () => {
	const browser = launch(`#job-${bodies.publicId}`, () => new Promise(() => {}));
	await browser.advance(14_999);
	expectView(browser, "loading");
	expect(browser.focusCalls).toEqual([]);
	await browser.advance(1);
	const error = "No connection. Please check your network and try again.";
	expectFocus(browser, "failed", error);
	expect(browser.pendingTimers()).toBe(0);
});

it("keeps a newer visit to the same entry when the older reply arrives late", async () => {
	let reply!: (response: Response) => void;
	const pending = new Promise<Response>((resolve) => {
		reply = resolve;
	});
	let calls = 0;
	const hash = `#job-${bodies.publicId}`;
	const browser = launch(hash, () => (++calls === 1 ? pending : Response.json(bodies.entry)));
	await browser.advance();
	expectView(browser, "loading");
	await browser.navigate("");
	await browser.navigate(hash);
	expectFocus(browser, "result", ready());
	reply(Response.json({ error: "Old request failed." }, { status: 404 }));
	await browser.advance();
	expectFocus(browser, "result", ready());
	expect(browser.pendingTimers()).toBe(0);
});

it("focuses only new views, after they are visible, and updates their status text", async () => {
	let polls = 0;
	const browser = launch("", (path) => {
		if (path.startsWith("/api/highscores/")) return Response.json(bodies.entry);
		return Response.json(++polls === 1 ? bodies.running : bodies.done);
	});
	await browser.advance();
	expectView(browser, "start");
	expect(browser.focusCalls).toEqual([]);
	await browser.navigate(`#${ID}`);
	expectFocus(browser, "waiting", "This takes about a minute.");
	await browser.advance(2500);
	expectFocus(browser, "result", ready());
	await browser.navigate("");
	expectFocus(browser, "start", "");
	await browser.navigate(`#job-${bodies.publicId}`);
	expectFocus(browser, "result", ready());
	expect(
		browser.focusCalls.map(({ element, hidden }) => [element.closest("main > *").id, hidden]),
	).toEqual([
		["waiting", false],
		["result", false],
		["start", false],
		["loading", false],
		["result", false],
	]);
});

it("provides a single status outside every view, focusable headings and quiet decorative lines", () => {
	const document = parsePage();
	parsed = document;
	const statuses = document.querySelectorAll('[role="status"]');
	expect(statuses).toHaveLength(1);
	expect(statuses[0]).toBe(document.querySelector("main").firstElementChild);
	expect(statuses[0].id).toBe("status");
	expect(views(document).length).toBeGreaterThan(0);
	for (const view of views(document)) {
		expect(view.hasAttribute("aria-live"), view.id).toBe(false);
		const headings = view.querySelectorAll("h1");
		expect(headings, view.id).toHaveLength(1);
		expect(headings[0].getAttribute("tabindex"), view.id).toBe("-1");
	}
	const lines = document.querySelectorAll(".request");
	expect(lines.length).toBeGreaterThan(0);
	for (const line of lines) expect(line.getAttribute("aria-hidden"), line.textContent).toBe("true");
});

interface StyleRule {
	selectorText?: string;
	cssRules?: Iterable<StyleRule>;
	style?: { getPropertyValue: (property: string) => string };
}

function matchingRules(document: ReturnType<typeof parsePage>, element: any) {
	const matches: StyleRule[] = [];
	const SelectorError: typeof DOMException = document.defaultView.DOMException;
	function visit(rules: Iterable<StyleRule>) {
		for (const rule of rules) {
			if (rule.cssRules) visit(rule.cssRules);
			if (!rule.selectorText) continue;
			try {
				if (element.matches(rule.selectorText)) matches.push(rule);
			} catch (error) {
				if (!(error instanceof SelectorError) || error.name !== "SyntaxError") {
					throw error;
				}
			}
		}
	}
	for (const sheet of document.styleSheets) visit(sheet.cssRules);
	return matches;
}

function hiddenByMarkupOrStyle(document: ReturnType<typeof parsePage>, element: any) {
	if (element.closest('[hidden], [aria-hidden="true"]')) return true;
	for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
		if (
			matchingRules(document, ancestor).some(
				({ style }) =>
					style?.getPropertyValue("display") === "none" ||
					style?.getPropertyValue("visibility") === "hidden",
			)
		)
			return true;
	}
	return false;
}

it("keeps the status and labels available to assistive technology in both forms", async () => {
	const browser = launch("");
	await browser.advance();
	const { document } = browser;
	const status = document.getElementById("status");
	expect(status).not.toBeNull();
	expect(matchingRules(document, status).length).toBeGreaterThan(0);
	expect(hiddenByMarkupOrStyle(document, status)).toBe(false);
	const controls = Array.from<any>(document.querySelectorAll("main input, main textarea"));
	const covered = new Set();
	function checkLabels(view: string) {
		expectView(browser, view);
		const inputs = controls.filter((control) => control.closest(`#${view}`));
		expect(inputs.length).toBeGreaterThan(0);
		for (const control of inputs) {
			const labels = Array.from<any>(control.labels);
			expect(
				labels.some((label) => !hiddenByMarkupOrStyle(document, label)),
				control.id,
			).toBe(true);
			covered.add(control);
		}
	}
	checkLabels("start");
	await browser.navigate(`#${ID}`);
	checkLabels("result");
	expect(covered).toEqual(new Set(controls));
});
