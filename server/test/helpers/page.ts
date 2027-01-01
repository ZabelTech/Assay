import { readFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";
import type { TestServer } from "./server.js";

const ORIGIN = "http://localhost"; // The origin that rawFetch uses.
const html = () => readFileSync(new URL("../../../web/index.html", import.meta.url), "utf8");
const script = () => readFileSync(new URL("../../../web/app.js", import.meta.url), "utf8");
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

interface PageRequest {
	method?: string;
	headers?: RequestInit["headers"];
	body?: string | Iterable<[string, unknown]>;
	signal?: AbortSignal;
}

interface RequestRecord {
	method: string;
	path: string;
	at: number;
}

interface Answer {
	method: string;
	path: string;
	status: number;
	body: any;
}

type PageFetch = ((path: string, init?: PageRequest) => Response | Promise<Response>) & {
	// Only real in-process requests must settle before the browser clock moves.
	pending?: ReadonlySet<Promise<Response>>;
};

export function parsePage() {
	return new JSDOM(html(), { url: ORIGIN }).window.document;
}

export function openPage({ hash = "", fetch }: { hash?: string; fetch: PageFetch }) {
	const errors: Error[] = [];
	const virtualConsole = new VirtualConsole();
	virtualConsole.on("jsdomError", (error: Error) => errors.push(error));
	const { window } = new JSDOM(html(), {
		url: ORIGIN + hash,
		runScripts: "outside-only",
		virtualConsole,
	});

	const requests: RequestRecord[] = [];
	const timers = new Map<number, { at: number; run: () => void }>();
	let now = 0;
	let nextTimer = 0;
	window.setTimeout = (run: (...args: any[]) => void, delay = 0, ...args: any[]) => {
		const id = ++nextTimer;
		timers.set(id, { at: now + Math.max(0, delay), run: () => run(...args) });
		return id;
	};
	window.clearTimeout = (id: number) => timers.delete(id);
	window.Date.now = () => now;
	window.scrollTo = () => {};
	window.fetch = (path: string, init?: PageRequest) => {
		requests.push({ method: init?.method ?? "GET", path, at: now });
		return new Promise<Response>((resolve, reject) => {
			const signal = init?.signal;
			const abort = () => reject(signal?.reason);
			if (signal?.aborted) return abort();
			signal?.addEventListener("abort", abort, { once: true });
			Promise.resolve()
				.then(() => fetch(path, init))
				.then(resolve, reject)
				.finally(() => signal?.removeEventListener("abort", abort));
		});
	};

	// jsdom queues hashchange itself, also when the page's submit handler changes the hash.
	let lastHash = window.location.hash;
	window.addEventListener("hashchange", () => {
		lastHash = window.location.hash;
	});

	try {
		window.eval(script());
	} catch (error) {
		window.close();
		throw error;
	}

	async function settle() {
		do {
			await Promise.allSettled(fetch.pending ?? []);
			await turn();
		} while (fetch.pending?.size || lastHash !== window.location.hash);
	}

	async function advance(ms = 0) {
		const end = now + ms;
		await settle();
		for (;;) {
			const next = [...timers].sort(([, first], [, second]) => first.at - second.at)[0];
			if (!next || next[1].at > end) break;
			const [id, { at, run }] = next;
			timers.delete(id);
			now = at;
			run();
			await settle();
		}
		now = end;
	}

	return {
		document: window.document,
		requests,
		advance,
		async navigate(hash: string) {
			window.location.hash = hash;
			await advance();
		},
		close() {
			window.close();
			timers.clear();
			if (errors.length) throw new AggregateError(errors, errors.map((e) => e.message).join("\n"));
		},
	};
}

export function liveFetch(server: Pick<TestServer, "rawFetch">) {
	const pending = new Set<Promise<Response>>();
	const answers: Answer[] = [];

	async function send(path: string, { method = "GET", headers, body }: PageRequest = {}) {
		const merged = new Headers(headers);
		merged.set("sec-fetch-site", "same-origin");
		if (method === "POST") merged.set("origin", ORIGIN);

		let requestBody: string | FormData | undefined;
		if (typeof body === "string" || body === undefined) {
			requestBody = body;
		} else {
			// jsdom's form entries are from another realm. These page tests send strings.
			requestBody = new FormData();
			for (const [name, value] of body) {
				if (typeof value === "string") requestBody.append(name, value);
			}
		}

		const response = await server.rawFetch(path, { method, headers: merged, body: requestBody });
		answers.push({ method, path, status: response.status, body: await response.clone().json() });
		return response;
	}

	return Object.assign(
		(path: string, init?: PageRequest) => {
			const response = send(path, init);
			pending.add(response);
			const forget = () => pending.delete(response);
			void response.then(forget, forget);
			return response;
		},
		{ answers, pending },
	);
}
