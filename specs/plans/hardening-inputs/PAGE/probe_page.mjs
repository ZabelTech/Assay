// Probe: runs web/app.js against a small hand-written stand-in for the browser and prints what the
// page script does in fourteen situations. It needs no dependency. It is a probe, not a test: the
// stand-in below does whatever this file says, so it proves nothing about focus rules, parsing or
// what a screen reader announces. Usage: node probe_page.mjs <path to the web folder>
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

const web = process.argv[2];
if (!web) throw new Error("usage: node probe_page.mjs <path to the web folder>");
const script = readFileSync(join(web, "app.js"), "utf8");
const html = readFileSync(join(web, "index.html"), "utf8");
const hiddenAtLoad = new Set([...html.matchAll(/<[a-z0-9]+\b[^>]*\bid="([^"]+)"[^>]*\shidden[\s>]/g)].map((m) => m[1]));
const views = JSON.parse(/const SECTIONS = (\[[^\]]*\]);/.exec(script)[1]);

const flush = () => new Promise((resolve) => setImmediate(resolve));

function page(hash, respond) {
	const requests = [];
	const focusCalls = [];
	const statusTexts = [];
	let timers = [];
	let now = 0;
	let nextTimer = 1;
	const elements = new Map();
	const byId = (id) => elements.get(id) ?? elements.set(id, element(id)).get(id);
	const element = (id) => {
		const listeners = {};
		let text = "";
		const node = {
			id,
			hidden: id ? hiddenAtLoad.has(id) : false,
			get textContent() {
				return text;
			},
			set textContent(value) {
				text = String(value);
				if (id === "status") statusTexts.push(text);
			},
			className: "",
			value: "",
			disabled: false,
			files: [],
			children: [],
			style: {},
			classList: { toggle() {} },
			addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
			dispatchEvent: (event) => (listeners[event.type] ?? []).forEach((fn) => fn(event)),
			append: (...nodes) => node.children.push(...nodes),
			replaceChildren: (...nodes) => {
				node.children = nodes;
			},
			querySelector: (selector) => (id ? byId(`${id} ${selector}`) : element()),
			removeAttribute() {},
			remove() {},
			reset() {},
			focus: () => focusCalls.push(id ?? "(new node)"),
		};
		return node;
	};
	const windowListeners = {};
	const location = { hash };
	const context = vm.createContext({
		document: { getElementById: byId, createElement: () => element(), title: "" },
		location,
		window: { addEventListener: (type, fn) => (windowListeners[type] ??= []).push(fn) },
		// Answers with what `respond` returns: { status, body }, the word "network" for a failed
		// connection, or a promise that never settles for a request that gets no answer.
		fetch: (path, options) =>
			new Promise((resolve, reject) => {
				requests.push({ at: now, path, method: options?.method ?? "GET" });
				options?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
				Promise.resolve(respond(path, requests.length)).then((answer) => {
					if (answer === "network") return reject(new TypeError("fetch failed"));
					resolve({ ok: answer.status < 400, status: answer.status, json: async () => answer.body });
				});
			}),
		setTimeout: (fn, ms) => {
			timers.push({ id: nextTimer, at: now + ms, fn });
			return nextTimer++;
		},
		clearTimeout: (id) => {
			timers = timers.filter((timer) => timer.id !== id);
		},
		AbortController,
		clock: () => now,
		scrollTo() {},
		FormData: class {},
		Event: class {
			constructor(type) {
				this.type = type;
			}
		},
	});
	vm.runInContext("Date.now = clock;", context);
	vm.runInContext(script, context);
	return {
		requests,
		focusCalls,
		statusTexts,
		byId,
		visible: () => views.filter((id) => !byId(id).hidden).join(","),
		polls: () => requests.filter((r) => r.path.startsWith("/api/match/")),
		pending: () => timers.length,
		navigate(to) {
			location.hash = to;
			for (const fn of windowListeners.hashchange ?? []) fn();
		},
		// Runs the timers that fall due within the next `ms` milliseconds, oldest first.
		async advance(ms) {
			const end = now + ms;
			await flush();
			for (;;) {
				timers.sort((a, b) => a.at - b.at);
				if (timers.length === 0 || timers[0].at > end) break;
				const next = timers.shift();
				now = next.at;
				next.fn();
				await flush();
			}
			now = end;
		},
	};
}

const ID = "0123456789abcdef0123456789abcdef";
const other = (path) =>
	path === "/api/profile" ? { status: 200, body: { ready: true } } : path === "/api/highscores" ? { status: 200, body: [] } : undefined;
const MINUTE = 60_000;
const result = { title: "Staff Engineer", company: "Example", overall: 71, summary: "s", requirements: [], categories: [] };
const running = { status: 200, body: { status: "running", messages: [] } };
const done = { status: 200, body: { status: "done", result, messages: [] } };
const never = new Promise(() => {});
const seconds = (ms) => `${Math.round(ms / 100) / 10} s`;

// 1. The assessment does not exist (404 on every poll).
{
	const p = page(`#${ID}`, (path) => other(path) ?? { status: 404, body: { error: "This assessment does not exist." } });
	await p.advance(10 * MINUTE);
	const polls = p.polls();
	console.log(
		`1. unknown assessment (404): ${polls.length} requests, last one after ${seconds(polls.at(-1).at)}, view ${p.visible()}, timers left ${p.pending()}`,
	);
}

// 2. The run stays 'running'.
{
	const p = page(`#${ID}`, (path) => other(path) ?? running);
	await p.advance(MINUTE);
	const afterOne = p.polls().length;
	await p.advance(9 * MINUTE);
	const afterTen = p.polls().length;
	await p.advance(50 * MINUTE);
	console.log(
		`2. run stays running: ${afterOne} requests in 1 minute, ${afterTen} in 10 minutes, ${p.polls().length} in 60 minutes, last one after ${seconds(p.polls().at(-1).at)}, view ${p.visible()}, timers left ${p.pending()}`,
	);
}

// 3. No connection: every poll fails at once.
{
	const p = page(`#${ID}`, (path) => other(path) ?? "network");
	await p.advance(10 * MINUTE);
	const polls = p.polls();
	console.log(`3. no connection: ${polls.length} requests, last one after ${seconds(polls.at(-1).at)}, view ${p.visible()}, timers left ${p.pending()}`);
}

// 4. A poll that never gets an answer.
{
	const p = page(`#${ID}`, (path) => other(path) ?? never);
	await p.advance(60 * MINUTE);
	const polls = p.polls();
	console.log(`4. poll without an answer: ${polls.length} requests in 60 minutes, last one after ${seconds(polls.at(-1).at)}, view ${p.visible()}, timers left ${p.pending()}`);
}

// 5. From the start view to a finished run: where does focus go, what is written to the status element?
{
	let answers = 0;
	const p = page("", (path) => other(path) ?? (++answers < 3 ? running : done));
	await p.advance(1000);
	const atLoad = `${p.visible()} (focus() calls ${p.focusCalls.length})`;
	p.navigate(`#${ID}`);
	await p.advance(MINUTE);
	console.log(
		`5. start to result: view at load ${atLoad}, view at the end ${p.visible()}, ${p.polls().length} requests, focus() calls ${JSON.stringify(p.focusCalls)}, status texts ${JSON.stringify(p.statusTexts)}`,
	);
	const live = [...html.matchAll(/<[a-z0-9]+\b[^>]*(aria-live|role="(status|alert|log)")[^>]*>/g)].map((m) => m[0]);
	console.log(`   live regions in the markup (read each with its ancestors in index.html):\n   ${live.join("\n   ")}`);
}

// 6. A highscore link opened directly, while the entry has not arrived yet.
{
	let release;
	const held = new Promise((resolve) => {
		release = resolve;
	});
	const entry = { result, messages: [], source: { kind: "url", url: "https://example.com/job", text: null } };
	const p = page(`#job-${ID}`, (path) => other(path) ?? held.then(() => ({ status: 200, body: entry })));
	await p.advance(1000);
	const before = p.visible();
	release();
	await p.advance(1000);
	console.log(`6. highscore link: view before the entry arrives ${before}, after ${p.visible()}`);
}

// 7. The visitor leaves the waiting view and comes back to the same link within one interval.
{
	const p = page(`#${ID}`, (path) => other(path) ?? running);
	await p.advance(1000);
	p.navigate("");
	await p.advance(500);
	const before = p.polls().length;
	p.navigate(`#${ID}`);
	await p.advance(MINUTE);
	const again = p.polls().slice(before);
	const gaps = again.slice(1).map((r, i) => r.at - again[i].at);
	p.navigate("");
	const left = p.polls().length;
	await p.advance(10 * MINUTE);
	console.log(
		`7. leave and return: ${again.length} requests in the 60 seconds after the return, shortest time between two of them ${seconds(Math.min(...gaps))}, ${p.polls().length - left} after leaving for good, timers left ${p.pending()}`,
	);
}

// 8. A poll is in flight, the visitor goes to the start view, then the answer 'done' arrives.
{
	let release;
	const held = new Promise((resolve) => {
		release = resolve;
	});
	const p = page(`#${ID}`, (path) => other(path) ?? held.then(() => done));
	await p.advance(1000);
	p.navigate("");
	await p.advance(100);
	const before = p.visible();
	const focusBefore = p.focusCalls.length;
	release();
	await p.advance(1000);
	console.log(
		`8. late answer after leaving: view after leaving ${before}, view after the late answer ${p.visible()}, focus() calls after the late answer ${p.focusCalls.length - focusBefore}`,
	);
}

// 9. A highscore entry whose request never gets an answer.
{
	const p = page(`#job-${ID}`, (path) => other(path) ?? never);
	await p.advance(MINUTE);
	const after = p.visible();
	await p.advance(59 * MINUTE);
	const entries = p.requests.filter((r) => r.path.startsWith("/api/highscores/"));
	console.log(
		`9. entry request without an answer: view after 1 minute ${after}, after 60 minutes ${p.visible()}, ${entries.length} requests, timers left ${p.pending()}`,
	);
}

// 10. Every poll is answered with status 200 and a body without a status field (a proxy page).
{
	const p = page(`#${ID}`, (path) => other(path) ?? { status: 200, body: {} });
	await p.advance(10 * MINUTE);
	console.log(`10. answers without a status field: ${p.polls().length} requests in 10 minutes, view ${p.visible()}, timers left ${p.pending()}`);
}

// 11. The first two polls are answered with 429 and 408, every later one with 'done'.
{
	const script = [{ status: 429, body: { error: "Slow down." } }, { status: 408, body: {} }];
	let polls = 0;
	const p = page(`#${ID}`, (path) => other(path) ?? script[polls++] ?? done);
	await p.advance(MINUTE);
	console.log(`11. 429, 408, then done: ${p.polls().length} requests, view ${p.visible()}`);
}

// 12. Dropped polls that never come three in a row: miss, miss, running, miss, miss, then 'done'.
{
	const script = ["network", { status: 500, body: {} }, running, { status: 503, body: {} }, "network"];
	let polls = 0;
	const p = page(`#${ID}`, (path) => other(path) ?? script[polls++] ?? done);
	await p.advance(MINUTE);
	console.log(`12. miss, miss, running, miss, miss, done: ${p.polls().length} requests, view ${p.visible()}`);
}

// 13. The run has failed on the server.
{
	const failed = { status: 200, body: { status: "failed", error: "The server's reason.", result: null, messages: [] } };
	const p = page(`#${ID}`, (path) => other(path) ?? failed);
	await p.advance(MINUTE);
	console.log(`13. failed run: ${p.polls().length} requests, view ${p.visible()}, timers left ${p.pending()}`);
}

// 14. A question is in flight, the visitor opens another assessment, then the question fails.
{
	const OTHER = "fedcba9876543210fedcba9876543210";
	let release;
	const held = new Promise((resolve) => {
		release = resolve;
	});
	const refused = { status: 502, body: { error: "The model did not answer." } };
	const p = page(`#${ID}`, (path) => other(path) ?? (path.endsWith("/questions") ? held.then(() => refused) : done));
	await p.advance(1000);
	const form = p.byId("ask");
	p.byId("question-text").value = "Remote?";
	form.dispatchEvent({ type: "submit", preventDefault() {}, target: form });
	await p.advance(100);
	p.navigate(`#${OTHER}`);
	await p.advance(1000);
	release();
	await p.advance(1000);
	console.log(
		`14. late error of a question: view ${p.visible()} of the other assessment, text under its form ${JSON.stringify(p.byId("ask-error").textContent)}, question field ${JSON.stringify(p.byId("question-text").value)}`,
	);
}
