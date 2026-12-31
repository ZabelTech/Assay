// The open recruiter page: submit a job description, read the assessment, ask follow-up questions.
import { readFileSync } from "node:fs";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Llm } from "../adapters/llm.js";
import type { PdfParser } from "../adapters/pdf_parser.js";
import type { PublicFetch } from "../adapters/public_fetch.js";
import { filterByVisibility } from "../domain/visibility.js";
import { clientIp } from "../mcp/client_ip.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { IpGuardRepo, LimitedAction } from "../storage/ip_guard.repo.js";
import type { JobSource, MatchesRepo } from "../storage/matches.repo.js";
import { MatchError, type MatchResult, answerQuestion, evaluateJob } from "./evaluate.js";
import { jobTextFromPaste, jobTextFromPdf, jobTextFromUrl } from "./job_source.js";

export interface MatchRouteDeps {
	operatorUrl: string;
	claims: ClaimsRepo;
	matches: MatchesRepo;
	ipGuard: IpGuardRepo;
	clientIpHeader?: string;
	// Undefined when no API key is configured; the page then says so.
	llm: Llm | undefined;
	pdfParser: PdfParser;
	publicFetch: PublicFetch;
}

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_QUESTION_CHARS = 1000;
const MAX_QUESTIONS_PER_MATCH = 30;
// A submission in flight holds its upload (about 27 MB measured for a 5 MB PDF) and then up to eight
// model calls. Three of them fit next to the server and one parser process of 150 MB on the 512 MB
// machine; with four the memory passed 450 MB.
export const MAX_ACTIVE_MATCHES = 3;

const CSP =
	"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const PAGE_FILES = [
	["/", "index.html", "text/html; charset=utf-8"],
	["/app.js", "app.js", "text/javascript; charset=utf-8"],
	["/style.css", "style.css", "text/css; charset=utf-8"],
	["/og.png", "og.png", "image/png"],
] as const;

export function mountMatchRoutes(app: Hono, deps: MatchRouteDeps): { active(): number } {
	for (const [path, file, type] of PAGE_FILES) {
		// Same depth from server/src/match and server/dist/match.
		const raw = readFileSync(new URL(`../../../web/${file}`, import.meta.url));
		// Link previews need absolute addresses, and only the server knows its own.
		const body =
			file === "index.html"
				? raw.toString("utf8").replaceAll("{{OPERATOR_URL}}", deps.operatorUrl.replace(/\/$/, ""))
				: new Uint8Array(raw);
		app.get(path, (c) =>
			c.body(body, 200, {
				"content-type": type,
				"content-security-policy": CSP,
				"x-content-type-options": "nosniff",
				"referrer-policy": "no-referrer",
			}),
		);
	}

	const withinLimit = (c: Context, action: LimitedAction) =>
		deps.ipGuard.take(clientIp(c, deps.clientIpHeader), action);

	app.get("/api/profile", (c) => {
		const identity = filterByVisibility(deps.claims.list({ type: "identity" }), { authenticated: false })[0];
		const { name, headline } = (identity?.value ?? {}) as { name?: string; headline?: string };
		return c.json({ name, headline, ready: deps.llm !== undefined });
	});

	app.get("/api/highscores", (c) => c.json(highscores(deps.matches.results())));

	// Open to everyone, so read-only: the id that continues the conversation stays out.
	app.get("/api/highscores/:id", (c) => {
		const match = deps.matches.getPublic(c.req.param("id"));
		if (!match) return c.json({ error: "This assessment does not exist." }, 404);
		const { kind, url, job_text, messages } = match;
		return c.json({
			result: publicResult(match.result),
			messages,
			source: { kind, url, text: kind === "text" ? job_text : null },
		});
	});

	app.get("/api/highscores/:id/pdf", (c) => {
		const pdf = deps.matches.getPublic(c.req.param("id"))?.pdf;
		if (!pdf) return c.json({ error: "This file does not exist." }, 404);
		// A stranger's file on our origin: the fixed type and nosniff keep it from running as a page.
		return c.body(new Uint8Array(pdf), 200, {
			"content-type": "application/pdf",
			"content-disposition": 'inline; filename="job-description.pdf"',
			"x-content-type-options": "nosniff",
			"x-robots-tag": "noindex",
		});
	});

	// Submissions between "admitted" and "evaluation settled". In memory: a restart ends them all.
	let active = 0;
	// Set by the handler once an evaluation runs: the evaluation then frees the slot, not the request.
	const handedOver = new WeakSet<Context>();

	// Everything that needs no body, in front of the body limit: the limit reads a body that has no
	// Content-Length, so a check behind it would run after up to 5 MB were buffered. A slot is held
	// while the body arrives, at most for the server's request timeout.
	const admit: MiddlewareHandler = async (c, next) => {
		if (!deps.llm) return c.json({ error: "Assessments are not available right now." }, 503);
		if (active >= MAX_ACTIVE_MATCHES) {
			return c.json({ error: "Too many assessments are running right now. Please try again in a minute." }, 503);
		}
		// Counted before any work, so failed links use up the limit too.
		if (!withinLimit(c, "match")) return limitReached(c);
		active++;
		try {
			await next();
		} finally {
			if (!handedOver.has(c)) active--;
		}
	};

	app.post(
		"/api/match",
		admit,
		bodyLimit({
			// Room for the multipart framing around a file of the maximum size.
			maxSize: MAX_UPLOAD_BYTES + 10_000,
			onError: (c) => c.json({ error: "The file is too large. 5 MB is the limit." }, 413),
		}),
		async (c) => {
			const llm = deps.llm as Llm;

			const form = await c.req.parseBody().catch(() => ({}) as Record<string, string | File>);
			let jobText: string;
			let source: JobSource;
			try {
				if (form.pdf instanceof File && form.pdf.size > 0) {
					const pdf = Buffer.from(await form.pdf.arrayBuffer());
					source = { kind: "pdf", pdf };
					jobText = await jobTextFromPdf(pdf, deps.pdfParser);
				} else if (typeof form.text === "string" && form.text.trim()) {
					source = { kind: "text" };
					jobText = jobTextFromPaste(form.text);
				} else if (typeof form.url === "string" && URL.canParse(form.url.trim())) {
					source = { kind: "url", url: form.url.trim() };
					jobText = await jobTextFromUrl(source.url, deps.publicFetch, deps.pdfParser);
				} else {
					return c.json({ error: "Please choose a PDF, paste the text or enter a full link." }, 400);
				}
			} catch (err) {
				if (err instanceof MatchError) return c.json({ error: err.message }, 422);
				throw err;
			}

			const id = deps.matches.create(jobText, source);
			handedOver.add(c);
			// Takes longer than a proxy keeps an idle request open, so the page polls for the result.
			void evaluateJob(llm, deps.claims.list(), jobText)
				.then((result) => deps.matches.finish(id, result))
				.catch((err) => deps.matches.fail(id, publicMessage(err)))
				.finally(() => {
					active--;
				});
			return c.json({ id }, 202);
		},
	);

	app.get("/api/match/:id", (c) => {
		const match = deps.matches.get(c.req.param("id"));
		if (!match) return c.json({ error: "This assessment does not exist." }, 404);
		const { status, error, result, messages } = match;
		return c.json({ status, error, result: result && publicResult(result), messages });
	});

	app.post("/api/match/:id/questions", bodyLimit({ maxSize: 10_000 }), async (c) => {
		const match = deps.matches.get(c.req.param("id"));
		if (!match?.result) return c.json({ error: "This assessment does not exist." }, 404);
		if (!deps.llm) return c.json({ error: "Questions are not available right now." }, 503);
		const body = (await c.req.json().catch(() => null)) as { question?: unknown } | null;
		const question = typeof body?.question === "string" ? body.question.trim() : "";
		if (!question || question.length > MAX_QUESTION_CHARS) {
			return c.json({ error: `Please ask a question of up to ${MAX_QUESTION_CHARS} characters.` }, 400);
		}
		if (match.messages.length >= MAX_QUESTIONS_PER_MATCH * 2) {
			return c.json({ error: "This conversation has reached its limit. Please contact the candidate." }, 429);
		}
		if (!withinLimit(c, "question")) return limitReached(c);
		try {
			const answer = await answerQuestion(
				deps.llm,
				deps.claims.list(),
				{ jobText: match.job_text, result: match.result, messages: match.messages },
				question,
			);
			deps.matches.addExchange(match.match_id, question, answer);
			return c.json({ answer });
		} catch (err) {
			return c.json({ error: publicMessage(err) }, 502);
		}
	});

	return { active: () => active };
}

// Public, so never the id that continues a recruiter's conversation. `id` is null for older jobs.
// A job that was submitted repeatedly counts once, with its newest score.
function highscores(newestFirst: ReturnType<MatchesRepo["results"]>) {
	const jobs = new Map<string, { id: string | null; title: string; company: string | null; score: number }>();
	for (const { public_id, result } of newestFirst) {
		const { title, company, overall } = result;
		const key = JSON.stringify([title, company]).toLowerCase();
		if (!jobs.has(key)) jobs.set(key, { id: public_id, title, company, score: overall });
	}
	return [...jobs.values()].sort((a, b) => b.score - a.score);
}

// Claim ids stay on the server: they would show which verdicts rest on the same hidden entry.
function publicResult(result: NonNullable<ReturnType<MatchesRepo["get"]>>["result"]) {
	return result && { ...result, requirements: result.requirements.map(({ claim_ids, ...r }) => r) };
}

function publicMessage(err: unknown): string {
	if (err instanceof MatchError) return err.message;
	console.error("match failed:", err);
	return "Something went wrong on our side. Please try again.";
}

function limitReached(c: Context) {
	return c.json({ error: "You have reached today's limit. Please try again tomorrow." }, 429);
}
