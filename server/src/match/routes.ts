// The open recruiter page: submit a job description, read the assessment, ask follow-up questions.
import { readFileSync } from "node:fs";
import type { Database } from "better-sqlite3";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Llm } from "../adapters/llm.js";
import type { PdfParser } from "../adapters/pdf_parser.js";
import type { PublicFetch } from "../adapters/public_fetch.js";
import type { Claim } from "../domain/types.js";
import { filterByVisibility, pageUse, usedClaims } from "../domain/visibility.js";
import { clientIp } from "../mcp/client_ip.js";
import type { AuditRepo } from "../storage/audit.repo.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { IpGuardRepo, LimitedAction } from "../storage/ip_guard.repo.js";
import type { JobSource, MatchesRepo } from "../storage/matches.repo.js";
import type { SubjectRepo } from "../storage/subject.repo.js";
import { MatchError, type MatchResult, answerQuestion, evaluateJob } from "./evaluate.js";
import { jobTextFromPaste, jobTextFromPdf, jobTextFromUrl } from "./job_source.js";

export interface MatchRouteDeps {
	operatorUrl: string;
	db: Database;
	audit: AuditRepo;
	subjects: SubjectRepo;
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
// Submissions between "let in" and "assessment ended". Each holds an upload of up to 5 MB. With three,
// the server and the one parser process of 150 MB stay under 450 MB together, on a machine of 512 MB.
// Questions hold no upload, so only their daily counts bound them.
const MAX_ACTIVE_MATCHES = 3;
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
				? raw
						.toString("utf8")
						.replaceAll("{{OPERATOR_URL}}", deps.operatorUrl.replace(/\/$/, ""))
						.replaceAll("{{RETENTION_DAYS}}", String(deps.matches.retentionDays))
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

	app.use("/api/*", async (c, next) => {
		const subject = deps.subjects.getCurrentSubject();
		if (subject !== null && deps.subjects.isVerified(subject)) return next();
		if (c.req.method === "GET" && c.req.path === "/api/profile") return c.json({ ready: false });
		return c.json({ error: "This profile is not set up yet." }, 503);
	});

	const withinLimit = (c: Context, action: LimitedAction) =>
		deps.ipGuard.take(clientIp(c, deps.clientIpHeader), action);
	const logDatabaseCeiling = (c: Context) => {
		deps.log({
			event: "match database ceiling reached",
			request_id: c.get("requestId"),
			in_use_mb: deps.matches.bytesInUse() / 1024 ** 2,
			max_db_mb: deps.matches.maxDbBytes / 1024 ** 2,
		});
	};

	app.get("/api/profile", (c) => {
		const identity = filterByVisibility(deps.claims.list({ type: "identity" }), {
			authenticated: false,
		})[0];
		const { name, headline } = (identity?.value ?? {}) as { name?: string; headline?: string };
		return c.json({ name, headline, ready: deps.llm !== undefined });
	});

	app.get("/api/highscores", (c) => c.json(highscores(deps.matches.published())));

	// Open to everyone, so read-only: the id that continues the conversation stays out.
	app.get("/api/highscores/:id", (c) => {
		const match = deps.matches.getPublic(c.req.param("id"));
		if (!match) return c.json({ error: "This assessment does not exist." }, 404);
		const { kind, url, job_text, messages } = match;
		return c.json({
			result: publicResult(match.result),
			messages,
			source: { kind, url, text: kind === "url" ? null : job_text },
		});
	});

	const auditMatch = (requestId: string, tool: "match" | "match_question", claims: Claim[]) => {
		deps.audit.record({
			request_id: requestId,
			timestamp: new Date(deps.now()).toISOString(),
			tool,
			token_id: null,
			claim_ids_returned: [],
			claim_ids_consulted: claims
				.filter((claim) => pageUse(claim) === "wording")
				.map((claim) => claim.claim_id)
				.sort(),
		});
	};

	// Runs after the answer 202. The caller catches a failure to record the outcome.
	const runEvaluation = async (
		llm: Llm,
		id: string,
		jobText: string,
		requestId: string,
	): Promise<void> => {
		const ref = refOf(id);
		const started = deps.now();
		const signal = AbortSignal.timeout(deps.evaluationTimeoutMs ?? EVALUATION_TIMEOUT_MS);
		let status = "done";
		try {
			const claims = deps.claims.list();
			const used = usedClaims(claims);
			const result = await evaluateJob(llm, claims, jobText, { signal, ref, now: deps.now });
			deps.db.transaction(() => {
				if (deps.matches.finish(id, result, used)) auditMatch(requestId, "match", claims);
			})();
		} catch (err) {
			status = "failed";
			const late = "The assessment took too long. Please try again later.";
			deps.matches.fail(id, publicMessage(signal.aborted ? new MatchError(late) : err));
		}
		deps.log({ event: "assessment", ref, status, duration_ms: deps.now() - started });
	};

	// In memory, because a restart ends them all.
	let active = 0;
	// Requests whose place now belongs to the evaluation they started.
	const handedOver = new WeakSet<Context>();

	// Every check that needs no body. It has to stand in front of the size limit, which reads a body
	// that names no length: behind it, a sender who stalls would hold 5 MB before the first check. The
	// count per address comes last, so that it charges nobody for a refusal that is not about them.
	const admit: MiddlewareHandler = async (c, next) => {
		if (!deps.llm) return c.json({ error: "Assessments are not available right now." }, 503);
		if (!deps.matches.hasRoom()) {
			logDatabaseCeiling(c);
			return c.json({ error: "Assessments are not available right now." }, 503);
		}
		if (deps.ipGuard.totalReached("match")) return totalReached(c);
		if (active >= MAX_ACTIVE_MATCHES) {
			const busy = "Too many assessments are running right now. Please try again in a minute.";
			return c.json({ error: busy }, 503);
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
			const llm = deps.llm as Llm; // admit has checked it
			const form = await c.req.parseBody().catch(() => ({}) as Record<string, string | File>);
			let jobText: string;
			let source: JobSource;
			try {
				if (form.pdf instanceof File && form.pdf.size > 0) {
					const pdf = Buffer.from(await form.pdf.arrayBuffer());
					source = { kind: "pdf" };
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

			deps.ipGuard.recordEvaluation(clientIp(c, deps.clientIpHeader));
			const id = deps.matches.create(jobText, source);
			const requestId = c.get("requestId");
			handedOver.add(c);
			// Takes longer than a proxy keeps an idle request open, so the page polls for the result.
			void runEvaluation(llm, id, jobText, requestId)
				.catch((err: unknown) => {
					// A restart marks the run interrupted if the database refused the bookkeeping write.
					console.error("match bookkeeping failed", err);
					deps.log({
						event: "fault",
						request_id: requestId,
						ref: refOf(id),
						error: "match bookkeeping failed",
					});
				})
				.finally(() => {
					active--;
				});
			return c.json({ id }, 202);
		},
	);

	app.get("/api/match/:id", (c) => {
		const match = deps.matches.get(c.req.param("id"));
		if (!match) return c.json({ error: "This assessment does not exist." }, 404);
		if (match.state === "hidden") return profileChanged(c);
		const { status, error, result, messages } = match;
		return c.json({ status, error, result: result && publicResult(result), messages });
	});

	app.post("/api/match/:id/questions", bodyLimit({ maxSize: 10_000 }), async (c) => {
		const body = (await c.req.json().catch(() => null)) as { question?: unknown } | null;
		const match = deps.matches.get(c.req.param("id"));
		if (!match?.result) return c.json({ error: "This assessment does not exist." }, 404);
		if (match.state === "hidden") return profileChanged(c);
		if (!deps.llm) return c.json({ error: "Questions are not available right now." }, 503);
		if (!deps.matches.hasRoom()) {
			logDatabaseCeiling(c);
			return c.json({ error: "Questions are not available right now." }, 503);
		}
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
		// Nothing waits between this check and the count, so questions that arrive together cannot
		// pass it together.
		if (deps.ipGuard.totalReached("question")) return totalReached(c);
		if (!withinLimit(c, "question")) return limitReached(c);
		const signal = AbortSignal.timeout(deps.questionTimeoutMs ?? QUESTION_TIMEOUT_MS);
		try {
			const claims = deps.claims.list();
			const used = usedClaims(claims);
			const answer = await answerQuestion(
				deps.llm,
				claims,
				{ jobText: match.job_text, result: match.result, messages: match.messages },
				question,
				{ signal, ref: refOf(match.match_id) },
			);
			const saved = deps.db
				.transaction(() => {
					if (!deps.matches.addExchange(match.match_id, question, answer, used)) return undefined;
					auditMatch(c.get("requestId"), "match_question", claims);
					return deps.matches.get(match.match_id);
				})
				.immediate();
			if (!saved) return c.json({ error: "This assessment does not exist." }, 404);
			if (saved.state === "hidden") return profileChanged(c);
			return c.json({ answer });
		} catch (err) {
			const late = "The answer took too long. Please try again later.";
			return c.json({ error: publicMessage(signal.aborted ? new MatchError(late) : err) }, 502);
		}
	});
}

// Public, so never the id that continues a recruiter's conversation. `id` is null for older jobs.
// A job that was submitted repeatedly counts once, with its newest score.
function highscores(newestFirst: ReturnType<MatchesRepo["published"]>) {
	const jobs = new Map<string, (typeof newestFirst)[number]>();
	for (const { id, title, company, score } of newestFirst) {
		const key = JSON.stringify([title, company]).toLowerCase();
		if (!jobs.has(key)) jobs.set(key, { id, title, company, score });
	}
	return [...jobs.values()].sort((a, b) => b.score - a.score);
}

type PublicResult = Omit<MatchResult, "requirements"> & {
	requirements: Omit<MatchResult["requirements"][number], "claim_ids">[];
};

// An added result field needs an explicit decision before it can appear on the page.
function publicResult(result: MatchResult): PublicResult {
	return {
		title: result.title,
		company: result.company,
		overall: result.overall,
		summary: result.summary,
		categories: result.categories.map(({ id, label, score, note }) => ({ id, label, score, note })),
		requirements: result.requirements.map(
			({ id, text, category, priority, clue, verdict, note, confidential_evidence }) => ({
				id,
				text,
				category,
				priority,
				clue,
				verdict,
				note,
				confidential_evidence,
			}),
		),
	};
}

function profileChanged(c: Context) {
	return c.json(
		{ error: "This assessment is no longer available, because the profile has changed." },
		404,
	);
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

function totalReached(c: Context) {
	return c.json({ error: "Today's assessments are used up. Please try again tomorrow." }, 503);
}

function limitReached(c: Context) {
	return c.json({ error: "You have reached today's limit. Please try again tomorrow." }, 429);
}
