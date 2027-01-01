// The open recruiter page: submit a job description, read the assessment, ask follow-up questions.
import { readFileSync } from "node:fs";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Llm } from "../adapters/llm.js";
import type { PdfParser } from "../adapters/pdf_parser.js";
import type { PublicFetch } from "../adapters/public_fetch.js";
import { filterByVisibility } from "../domain/visibility.js";
import { clientIp } from "../mcp/client_ip.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { IpGuardRepo, LimitedAction } from "../storage/ip_guard.repo.js";
import type { JobSource, MatchesRepo } from "../storage/matches.repo.js";
import { MatchError, answerQuestion, evaluateJob } from "./evaluate.js";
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
	log: (line: { event: string } & Record<string, unknown>) => void;
	now: () => number;
	evaluationTimeoutMs?: number; // default 5 minutes
	questionTimeoutMs?: number; // default 2 minutes
}

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_QUESTION_CHARS = 1000;
const MAX_QUESTIONS_PER_MATCH = 30;
const EVALUATION_TIMEOUT_MS = 5 * 60_000;
const QUESTION_TIMEOUT_MS = 2 * 60_000;

const CSP =
	"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const PAGE_FILES = [
	["/", "index.html", "text/html; charset=utf-8"],
	["/app.js", "app.js", "text/javascript; charset=utf-8"],
	["/style.css", "style.css", "text/css; charset=utf-8"],
	["/og.png", "og.png", "image/png"],
	// The candidate's own page. It holds the admin token, so it gets the same policy as the rest.
	["/cv", "cv.html", "text/html; charset=utf-8"],
	["/cv.js", "cv.js", "text/javascript; charset=utf-8"],
] as const;

export function mountMatchRoutes(app: Hono, deps: MatchRouteDeps): void {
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
		const identity = filterByVisibility(deps.claims.list({ type: "identity" }), {
			authenticated: false,
		})[0];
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

	// Runs after the answer 202. Nobody waits for it, so it may not throw: an unheard error ends the
	// server.
	const runEvaluation = async (llm: Llm, id: string, jobText: string): Promise<void> => {
		const ref = refOf(id);
		const started = deps.now();
		const signal = AbortSignal.timeout(deps.evaluationTimeoutMs ?? EVALUATION_TIMEOUT_MS);
		let status = "done";
		try {
			try {
				const claims = deps.claims.list();
				deps.matches.finish(id, await evaluateJob(llm, claims, jobText, { signal, ref }));
			} catch (err) {
				status = "failed";
				const late = "The assessment took too long. Please try again later.";
				deps.matches.fail(id, publicMessage(signal.aborted ? new MatchError(late) : err));
			}
			deps.log({ event: "assessment", ref, status, duration_ms: deps.now() - started });
		} catch (err) {
			// The database refused the last write. The next start marks the assessment as interrupted.
			deps.log({ event: "fault", ref, error: err instanceof Error ? err.stack : String(err) });
		}
	};

	app.post(
		"/api/match",
		bodyLimit({
			// Room for the multipart framing around a file of the maximum size.
			maxSize: MAX_UPLOAD_BYTES + 10_000,
			onError: (c) => c.json({ error: "The file is too large. 5 MB is the limit." }, 413),
		}),
		async (c) => {
			const { llm } = deps;
			if (!llm) return c.json({ error: "Assessments are not available right now." }, 503);
			// Counted before any work, so failed links use up the limit too.
			if (!withinLimit(c, "match")) return limitReached(c);

			const form = await c.req.parseBody().catch(() => ({}) as Record<string, string | File>);
			let jobText: string;
			let source: JobSource;
			try {
				if (form.pdf instanceof File && form.pdf.size > 0) {
					const pdf = Buffer.from(await form.pdf.arrayBuffer());
					// The parser takes over the buffer it is given, so keep a copy.
					source = { kind: "pdf", pdf: Buffer.from(pdf) };
					jobText = await jobTextFromPdf(pdf, deps.pdfParser);
				} else if (typeof form.text === "string" && form.text.trim()) {
					source = { kind: "text" };
					jobText = jobTextFromPaste(form.text);
				} else if (typeof form.url === "string" && URL.canParse(form.url.trim())) {
					source = { kind: "url", url: form.url.trim() };
					jobText = await jobTextFromUrl(source.url, deps.publicFetch, deps.pdfParser);
				} else {
					return c.json(
						{ error: "Please choose a PDF, paste the text or enter a full link." },
						400,
					);
				}
			} catch (err) {
				if (err instanceof MatchError) return c.json({ error: err.message }, 422);
				throw err;
			}

			const id = deps.matches.create(jobText, source);
			// Takes longer than a proxy keeps an idle request open, so the page polls for the result.
			void runEvaluation(llm, id, jobText);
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
			return c.json(
				{ error: `Please ask a question of up to ${MAX_QUESTION_CHARS} characters.` },
				400,
			);
		}
		if (match.messages.length >= MAX_QUESTIONS_PER_MATCH * 2) {
			return c.json(
				{ error: "This conversation has reached its limit. Please contact the candidate." },
				429,
			);
		}
		if (!withinLimit(c, "question")) return limitReached(c);
		const signal = AbortSignal.timeout(deps.questionTimeoutMs ?? QUESTION_TIMEOUT_MS);
		try {
			const answer = await answerQuestion(
				deps.llm,
				deps.claims.list(),
				{ jobText: match.job_text, result: match.result, messages: match.messages },
				question,
				{ signal, ref: refOf(match.match_id) },
			);
			deps.matches.addExchange(match.match_id, question, answer);
			return c.json({ answer });
		} catch (err) {
			const late = "The answer took too long. Please try again later.";
			return c.json({ error: publicMessage(signal.aborted ? new MatchError(late) : err) }, 502);
		}
	});
}

// Public, so never the id that continues a recruiter's conversation. `id` is null for older jobs.
// A job that was submitted repeatedly counts once, with its newest score.
function highscores(newestFirst: ReturnType<MatchesRepo["results"]>) {
	const jobs = new Map<
		string,
		{ id: string | null; title: string; company: string | null; score: number }
	>();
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

// Names an assessment in the log. The whole id would let a reader of the log continue the conversation.
function refOf(matchId: string): string {
	return matchId.slice(0, 8);
}

function publicMessage(err: unknown): string {
	if (err instanceof MatchError) return err.message;
	console.error("match failed:", err);
	return "Something went wrong on our side. Please try again.";
}

function limitReached(c: Context) {
	return c.json({ error: "You have reached today's limit. Please try again tomorrow." }, 429);
}
