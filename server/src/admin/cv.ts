// Web frontend v2 — single HTML page at GET /cv that lets a candidate paste
// a job description, POST it to /admin/api/cv/compose, and view a plain-text
// CV tailored to that JD, synthesized from their own published claims.
//
// On-thesis demonstration: because the underlying truth is composable
// claims, tailoring is free — same set of claims, different JD, different
// slice. See MANIFESTO.md: "The 'tailored CV' becomes a query response."
//
// Anti-fabrication (§7.3 of the spec): the synthesizer is required to cite
// only claim_ids in the supplied `visible_claims` set, and the validated
// list is shown on the page as a per-CV audit footer. If a CV cites
// nothing, the request is rejected rather than returning fabricated prose.
//
// The page itself is unauthenticated; the API call from the page carries
// `Authorization: Bearer <admin token>`, gated by requireAdmin.

import type { Context, Hono } from "hono";
import {
	CodexAuthError,
	CodexBinaryMissingError,
	CodexFabricationError,
	CodexQuotaExceededError,
	CodexSchemaViolationError,
} from "../adapters/codex_cli_synthesizer.js";
import type { CvComposeResult, Synthesizer, WikiExcerpt } from "../adapters/synthesizer.js";
import { filterByVisibility } from "../domain/visibility.js";
import { CairnError } from "../mcp/errors.js";
import type { AdminTokensRepo } from "../storage/admin_tokens.repo.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { SubjectRepo } from "../storage/subject.repo.js";
import type { WikiReader } from "../wiki/reader.js";
import { isAdminAuthBypassed, requireAdmin } from "./auth.js";

export interface AdminCvDeps {
	adminTokens: AdminTokensRepo;
	subjects: SubjectRepo;
	claims: ClaimsRepo;
	synthesizer: Synthesizer;
	wikiReader: WikiReader;
	defaultSubject: string;
	operatorUrl: string;
}

export function mountAdminCvRoutes(app: Hono, deps: AdminCvDeps): void {
	const admin = requireAdmin(deps.adminTokens);

	app.get("/cv", (c) => c.html(pageHtml(isAdminAuthBypassed())));

	app.post("/admin/api/cv/compose", admin, async (c) => {
		const body = (await c.req.json().catch(() => ({}))) as {
			job_description?: string;
			research_enabled?: boolean;
		};
		if (typeof body.job_description !== "string" || body.job_description.trim().length === 0) {
			return malformed(c, "job_description required");
		}

		const subject = deps.subjects.getCurrentSubject() ?? deps.defaultSubject;
		const all = deps.claims.list();
		// Candidate's own admin tool. The admin bearer is the candidate's own
		// authentication, so permissioned claims are visible. Private claims
		// stay hidden — that's the hard §9 rule and not negotiable here either.
		const visible = filterByVisibility(all, { authenticated: true });
		if (visible.length === 0) {
			return malformed(c, "no claims available to compose a CV from");
		}

		const wikiExcerpts = matchWikiPages(body.job_description, deps.wikiReader);

		// research_enabled is a permission flag, not a directive. We don't
		// extract URLs or fetch anything server-side — the synthesizer (the
		// codex agent) decides what to look at and how. The server's only
		// job here is to pass the flag through; codex reports back which
		// URLs it actually consulted in the result.
		const researchAllowed = body.research_enabled === true;

		let result: CvComposeResult;
		try {
			result = await deps.synthesizer.composeCv({
				job_description: body.job_description,
				visible_claims: visible,
				wiki_excerpts: wikiExcerpts,
				research_allowed: researchAllowed,
				subject,
				derived_by: deps.operatorUrl,
			});
		} catch (err) {
			return composeError(c, err);
		}

		// Belt-and-braces: enforce the §7.3 invariant at the route layer too.
		// The synthesizer is required to enforce it (and the codex impl does),
		// but the route is the trust boundary an operator inspects. If a
		// future synthesizer impl forgets, this catches it.
		const visibleIds = new Set(visible.map((c) => c.claim_id));
		const validated = result.derived_from_claim_ids.filter((id) => visibleIds.has(id));
		if (validated.length === 0) {
			return malformed(c, "synthesizer returned no validated claim citations");
		}

		return c.json(
			{
				cv_text: result.cv_text,
				derived_from_claim_ids: validated,
				consulted_claim_ids: result.consulted_claim_ids,
				wiki_slugs_used: wikiExcerpts.map((w) => w.slug),
				research_urls: result.research_urls,
			},
			201,
		);
	});
}

// Lowercased substring match of each wiki slug (and slug-with-dashes-as-
// spaces) against the JD. Deterministic; no LLM call (CLAUDE.md Rule 5: code
// answers when code can). If zero pages match, the LLM falls back to its
// general knowledge of the industry / role — the "wiki fills primary, LLM
// fills gaps" branch the user selected.
function matchWikiPages(jd: string, reader: WikiReader): WikiExcerpt[] {
	const hay = jd.toLowerCase();
	const matches: WikiExcerpt[] = [];
	for (const ref of reader.list()) {
		const slug = ref.slug.toLowerCase();
		const slugAsWords = slug.replace(/-/g, " ");
		if (hay.includes(slug) || hay.includes(slugAsWords)) {
			const page = reader.read(ref.slug);
			const body = page.sections.map((s) => `### ${s.heading}\n${s.body}`).join("\n\n");
			matches.push({ slug: ref.slug, kind: ref.kind, body });
		}
	}
	return matches;
}

function malformed(c: Context, message: string) {
	const err = new CairnError("malformed_input", message);
	return c.json({ error: err.toRpcError() }, 400);
}

function composeError(c: Context, err: unknown) {
	// Operator-facing status mapping for the typed Codex errors. Quota
	// translates to 503 (try again later); auth / binary / schema /
	// fabrication translate to 500 with a typed message the admin UI can
	// surface. Generic Error falls through to malformed_input.
	if (err instanceof CodexQuotaExceededError) {
		const wrapped = new CairnError("rate_limited", err.message);
		return c.json({ error: wrapped.toRpcError() }, 503);
	}
	if (err instanceof CodexAuthError || err instanceof CodexBinaryMissingError) {
		const wrapped = new CairnError("malformed_input", err.message);
		return c.json({ error: wrapped.toRpcError() }, 500);
	}
	if (err instanceof CodexSchemaViolationError || err instanceof CodexFabricationError) {
		const wrapped = new CairnError("malformed_input", err.message);
		return c.json({ error: wrapped.toRpcError() }, 502);
	}
	const wrapped = new CairnError(
		"malformed_input",
		err instanceof Error ? err.message : String(err),
	);
	return c.json({ error: wrapped.toRpcError() }, 500);
}

function pageHtml(bypass: boolean): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Assay — compose CV</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<script>window.__ASSAY_DEV_BYPASS__ = ${bypass ? "true" : "false"};</script>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; max-width: 800px; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 1.4rem; margin: 0 0 .5rem; }
  .lede { color: #555; margin: 0 0 1rem; }
  label { display: block; margin-top: 1rem; font-weight: 600; }
  input[type=password], textarea { width: 100%; box-sizing: border-box; font: inherit; padding: .5rem; }
  textarea { min-height: 12rem; font-family: ui-monospace, monospace; font-size: 13px; }
  button { margin-top: 1rem; padding: .5rem 1rem; font: inherit; cursor: pointer; }
  button[disabled] { opacity: .6; cursor: progress; }
  #status { margin-top: 1rem; }
  #status.error { color: #b00; }
  #output { margin-top: 1.5rem; }
  #cv { width: 100%; box-sizing: border-box; font-family: ui-monospace, monospace; font-size: 13px; padding: .75rem; border: 1px solid #ccc; border-radius: 4px; background: #fafafa; min-height: 20rem; resize: vertical; }
  .audit { font-size: 12px; color: #666; margin-top: .5rem; font-family: ui-monospace, monospace; }
  .audit-label { font-weight: 600; color: #444; }
  .actions { display: flex; gap: .75rem; align-items: center; margin-top: .75rem; }
  .actions button { margin: 0; padding: .3rem .75rem; font-size: 13px; }
  .copied { color: #036b1d; font-size: 12px; }
  .nav { margin-bottom: 1rem; font-size: 12px; }
  .nav a { color: #555; text-decoration: none; border-bottom: 1px dotted #999; margin-right: 1rem; }
  .nav a:hover { color: #000; }
</style>
</head>
<body>
<div class="nav"><a href="/app">/app — derive claims from text</a><a href="/cv">/cv — compose CV from job description</a></div>
<h1>Assay — compose a CV from a job description</h1>
<p class="lede">Paste a job description. The server reads your published claims, picks the slice that fits the role, and writes the CV. Every line in the output traces to a claim_id you can audit.</p>

<label for="token">Admin bearer token <span id="bypass-hint" hidden style="font-weight:normal;color:#666;">(bypass enabled — not required)</span></label>
<input id="token" type="password" autocomplete="off" placeholder="Bearer token for /admin/api/*">

<label for="jd">Job description</label>
<textarea id="jd" placeholder="Paste the full job description text here. Industry, company, and role keywords help the synthesizer pick the right slice of your claims."></textarea>

<label style="margin-top:.75rem;font-weight:500;display:flex;align-items:center;gap:.4rem;">
  <input id="research" type="checkbox">
  <span>Let the synthesizer research the company <span style="color:#777;font-weight:400;">(codex follows URLs in the JD and decides what to read; takes longer)</span></span>
</label>

<button id="submit" type="button">Compose CV</button>
<div id="status"></div>

<div id="output" hidden>
  <label for="cv">CV (plain text)</label>
  <textarea id="cv" readonly></textarea>
  <div class="actions">
    <button id="copy" type="button">Copy</button>
    <span id="copied" class="copied" hidden>Copied.</span>
  </div>
  <div class="audit"><span class="audit-label">Derived from:</span> <span id="derived"></span></div>
  <div class="audit"><span class="audit-label">Wiki context used:</span> <span id="wiki">(none)</span></div>
  <div class="audit"><span class="audit-label">Researched URLs:</span> <span id="researched">(none)</span></div>
</div>

<script>
(function () {
  var tokenInput = document.getElementById("token");
  var jdInput = document.getElementById("jd");
  var researchInput = document.getElementById("research");
  var btn = document.getElementById("submit");
  var status = document.getElementById("status");
  var output = document.getElementById("output");
  var cv = document.getElementById("cv");
  var copyBtn = document.getElementById("copy");
  var copied = document.getElementById("copied");
  var derived = document.getElementById("derived");
  var wiki = document.getElementById("wiki");
  var researched = document.getElementById("researched");

  var bypass = !!window.__ASSAY_DEV_BYPASS__;
  if (bypass) document.getElementById("bypass-hint").hidden = false;

  var saved = localStorage.getItem("assay_admin_token");
  if (saved) tokenInput.value = saved;
  tokenInput.addEventListener("input", function () {
    localStorage.setItem("assay_admin_token", tokenInput.value);
  });

  function setStatus(msg, isError) {
    status.textContent = msg;
    status.className = isError ? "error" : "";
  }

  btn.addEventListener("click", async function () {
    var token = tokenInput.value.trim();
    var jd = jdInput.value;
    if (!bypass && !token) { setStatus("Admin token required.", true); return; }
    if (!jd.trim()) { setStatus("Paste a job description first.", true); return; }
    btn.disabled = true;
    var researchOn = !!researchInput.checked;
    setStatus(researchOn ? "Researching URLs and composing CV…" : "Composing CV…", false);
    output.hidden = true;
    copied.hidden = true;
    try {
      var headers = { "content-type": "application/json" };
      if (token) headers["authorization"] = "Bearer " + token;
      var res = await fetch("/admin/api/cv/compose", {
        method: "POST",
        headers: headers,
        body: JSON.stringify({ job_description: jd, research_enabled: researchOn }),
      });
      var body = await res.json().catch(function () { return null; });
      if (!res.ok) {
        var msg = body && body.error && body.error.message ? body.error.message : "HTTP " + res.status;
        setStatus("Error: " + msg, true);
        return;
      }
      cv.value = (body && body.cv_text) || "";
      derived.textContent = ((body && body.derived_from_claim_ids) || []).join(", ") || "(none)";
      var slugs = (body && body.wiki_slugs_used) || [];
      wiki.textContent = slugs.length ? slugs.join(", ") : "(none)";
      var urls = (body && body.research_urls) || [];
      researched.textContent = urls.length ? urls.join(", ") : "(none)";
      output.hidden = false;
      setStatus("Composed CV from " + ((body && body.derived_from_claim_ids) || []).length + " claim(s).", false);
    } catch (err) {
      setStatus("Network error: " + (err && err.message || err), true);
    } finally {
      btn.disabled = false;
    }
  });

  copyBtn.addEventListener("click", async function () {
    try {
      await navigator.clipboard.writeText(cv.value);
      copied.hidden = false;
      setTimeout(function () { copied.hidden = true; }, 1500);
    } catch {
      cv.select();
      document.execCommand("copy");
      copied.hidden = false;
      setTimeout(function () { copied.hidden = true; }, 1500);
    }
  });
})();
</script></body>
</html>
`;
}
