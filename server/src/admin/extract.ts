// #18 web frontend v1 — single HTML page at GET /app that lets a user paste
// text, POST it to the existing /admin/api/import/paste endpoint, and view the
// drafts the structurer derived. The page itself is unauthenticated (the form
// has to be reachable for the user to enter their admin token); the API call
// from the page carries `Authorization: Bearer <token>`, which is gated by
// requireAdmin like every other /admin/api route.
import type { Hono } from "hono";
import { isAdminAuthBypassed } from "./auth.js";

function pageHtml(bypass: boolean): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Assay — derive claims</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<script>window.__ASSAY_DEV_BYPASS__ = ${bypass ? "true" : "false"};</script>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; max-width: 800px; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 1.4rem; margin: 0 0 1rem; }
  label { display: block; margin-top: 1rem; font-weight: 600; }
  input[type=password], textarea { width: 100%; box-sizing: border-box; font: inherit; padding: .5rem; }
  textarea { min-height: 14rem; font-family: ui-monospace, monospace; font-size: 13px; }
  button { margin-top: 1rem; padding: .5rem 1rem; font: inherit; cursor: pointer; }
  button[disabled] { opacity: .6; cursor: progress; }
  #status { margin-top: 1rem; }
  #status.error { color: #b00; }
  #drafts { margin-top: 1.5rem; list-style: none; padding: 0; }
  #drafts > li { border: 1px solid #ddd; border-radius: 6px; padding: .75rem 1rem; margin-bottom: .75rem; }
  .headline { font-weight: 600; font-family: ui-monospace, monospace; font-size: 14px; margin-bottom: .5rem; }
  .scope { color: #666; font-weight: 500; }
  textarea.text { width: 100%; box-sizing: border-box; font: inherit; padding: .5rem; border: 1px solid #ccc; border-radius: 4px; background: #fafafa; resize: vertical; margin: 0 0 .5rem; }
  .additional { font-size: 12px; color: #444; margin-top: .25rem; }
  .additional-label { font-weight: 600; margin-bottom: .15rem; }
  .additional ul { margin: 0; padding-left: 1.25rem; list-style: square; }
  .additional li { font-family: ui-monospace, monospace; }
  .origin { color: #666; font-size: 12px; font-family: ui-monospace, monospace; margin-top: .5rem; }
  .actions { display: flex; align-items: center; gap: .75rem; margin-top: .75rem; }
  .actions button { margin: 0; padding: .3rem .75rem; font-size: 13px; }
  .actions .published { color: #036b1d; font-family: ui-monospace, monospace; font-size: 12px; }
  .actions .publish-error { color: #b00; font-size: 12px; }
</style>
</head>
<body>
<h1>Assay — derive claims from pasted text</h1>

<label for="token">Admin bearer token <span id="bypass-hint" hidden style="font-weight:normal;color:#666;">(bypass enabled — not required)</span></label>
<input id="token" type="password" autocomplete="off" placeholder="Bearer token for /admin/api/*">

<label for="text">Paste text (CV, bio, notes, etc.)</label>
<textarea id="text" placeholder="Paste any text the structurer should extract claims from."></textarea>

<button id="submit" type="button">Derive claims</button>
<div id="status"></div>
<ul id="drafts"></ul>

<script>
(function () {
  var tokenInput = document.getElementById("token");
  var textInput = document.getElementById("text");
  var btn = document.getElementById("submit");
  var status = document.getElementById("status");
  var list = document.getElementById("drafts");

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

  function renderDrafts(drafts) {
    list.innerHTML = "";
    if (!drafts || drafts.length === 0) {
      setStatus("No drafts returned.", false);
      return;
    }
    drafts.forEach(function (d) {
      var li = document.createElement("li");
      var value = d.value || {};

      var headline = document.createElement("div");
      headline.className = "headline";
      headline.textContent = d.type;
      if (typeof value.scope === "string" && value.scope.length > 0) {
        var sep = document.createTextNode(" — ");
        var scope = document.createElement("span");
        scope.className = "scope";
        scope.textContent = value.scope;
        headline.appendChild(sep);
        headline.appendChild(scope);
      }
      li.appendChild(headline);

      if (typeof value.text === "string" && value.text.length > 0) {
        var box = document.createElement("textarea");
        box.className = "text";
        box.readOnly = true;
        box.value = value.text;
        var lines = value.text.split("\\n").length;
        var widthEst = Math.ceil(value.text.length / 80);
        box.rows = Math.max(3, Math.min(15, Math.max(lines, widthEst)));
        li.appendChild(box);
      }

      var extras = [];
      Object.keys(value).forEach(function (k) {
        if (k === "text" || k === "scope") return;
        extras.push({ key: k, val: value[k] });
      });
      if (extras.length > 0) {
        var addl = document.createElement("div");
        addl.className = "additional";
        var label = document.createElement("div");
        label.className = "additional-label";
        label.textContent = "Additional";
        addl.appendChild(label);
        var ul = document.createElement("ul");
        extras.forEach(function (e) {
          var item = document.createElement("li");
          var v = typeof e.val === "string" ? e.val : JSON.stringify(e.val);
          item.textContent = e.key + ": " + v;
          ul.appendChild(item);
        });
        addl.appendChild(ul);
        li.appendChild(addl);
      }

      var origins = (d.origin || []).map(function (o) { return o.path + "@v" + o.version; });
      if (origins.length) {
        var o = document.createElement("div");
        o.className = "origin";
        o.textContent = "origin: " + origins.join(", ");
        li.appendChild(o);
      }

      if (d.draft_id) {
        var actions = document.createElement("div");
        actions.className = "actions";
        var pubBtn = document.createElement("button");
        pubBtn.type = "button";
        pubBtn.textContent = "Publish";
        var msg = document.createElement("span");
        pubBtn.addEventListener("click", function () {
          publishDraft(d.draft_id, pubBtn, msg);
        });
        actions.appendChild(pubBtn);
        actions.appendChild(msg);
        li.appendChild(actions);
      }

      list.appendChild(li);
    });
  }

  async function publishDraft(draftId, btnEl, msgEl) {
    var token = tokenInput.value.trim();
    if (!bypass && !token) { msgEl.className = "publish-error"; msgEl.textContent = "Admin token required."; return; }
    btnEl.disabled = true;
    msgEl.className = "";
    msgEl.textContent = "Publishing…";
    try {
      var headers = { "content-type": "application/json" };
      if (token) headers["authorization"] = "Bearer " + token;
      var res = await fetch("/admin/api/drafts/publish", {
        method: "POST",
        headers: headers,
        body: JSON.stringify({ draft_ids: [draftId] }),
      });
      var body = await res.json().catch(function () { return null; });
      if (!res.ok) {
        var em = body && body.error && body.error.message ? body.error.message : "HTTP " + res.status;
        msgEl.className = "publish-error";
        msgEl.textContent = em;
        btnEl.disabled = false;
        return;
      }
      var claimId = body && body.claim_ids && body.claim_ids[0];
      msgEl.className = "published";
      msgEl.textContent = "✓ published as " + (claimId || "claim");
      btnEl.remove();
    } catch (err) {
      msgEl.className = "publish-error";
      msgEl.textContent = "Network error: " + (err && err.message || err);
      btnEl.disabled = false;
    }
  }

  btn.addEventListener("click", async function () {
    var token = tokenInput.value.trim();
    var text = textInput.value;
    if (!bypass && !token) { setStatus("Admin token required.", true); return; }
    if (!text.trim()) { setStatus("Paste some text first.", true); return; }
    btn.disabled = true;
    setStatus("Deriving claims…", false);
    list.innerHTML = "";
    try {
      var headers = { "content-type": "application/json" };
      if (token) headers["authorization"] = "Bearer " + token;
      var res = await fetch("/admin/api/import/paste", {
        method: "POST",
        headers: headers,
        body: JSON.stringify({ text: text }),
      });
      var body = await res.json().catch(function () { return null; });
      if (!res.ok) {
        var msg = body && body.error && body.error.message ? body.error.message : "HTTP " + res.status;
        setStatus("Error: " + msg, true);
        return;
      }
      renderDrafts(body && body.drafts);
      setStatus("Derived " + ((body && body.drafts || []).length) + " draft(s).", false);
    } catch (err) {
      setStatus("Network error: " + (err && err.message || err), true);
    } finally {
      btn.disabled = false;
    }
  });
})();
</script></body>
</html>
`;
}

export function mountAdminExtractRoutes(app: Hono): void {
	app.get("/app", (c) => {
		return c.html(pageHtml(isAdminAuthBypassed()));
	});
}
