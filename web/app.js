// Everything from the server is rendered with textContent: job descriptions and model output are
// untrusted text.
const $ = (id) => document.getElementById(id);
const VERDICTS = {
	met: "Met",
	partial: "Partly met",
	no_evidence: "Not shown",
	conflict: "Conflict",
};
const SECTIONS = ["start", "loading", "waiting", "failed", "result"];
const POLL_FAST_MS = 2500;
const POLL_FAST_FOR_MS = 2 * 60_000;
const POLL_SLOW_MS = 10_000;
// Twice the server's assessment deadline, so the page can still receive its failure reason.
const POLL_LIMIT_MS = 10 * 60_000;
const MAX_MISSES = 3;
const REQUEST_MS = 15_000;
const STILL_RUNNING =
	"This is taking much longer than it should. Reload this page later to see whether it has finished.";

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

let shown;
function show(section, status) {
	for (const id of SECTIONS) $(id).hidden = id !== section;
	if (shown && shown !== section) {
		$(section).querySelector("h1").focus();
		$("status").textContent = status;
	}
	shown = section;
}

async function api(path, options) {
	let res;
	let body;
	try {
		res = await fetch(path, options);
		body = await res.json().catch(() => ({}));
		options?.signal?.throwIfAborted();
	} catch {
		throw new Error("No connection. Please check your network and try again.");
	}
	if (!res.ok) {
		const err = new Error(body.error ?? "Something went wrong. Please try again.");
		err.status = res.status;
		throw err;
	}
	return body;
}

async function answered(path, timeout = REQUEST_MS) {
	const limit = new AbortController();
	const timer = setTimeout(() => limit.abort(), timeout);
	try {
		return await api(path, { signal: limit.signal });
	} finally {
		clearTimeout(timer);
	}
}

const permanent = (err) =>
	err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429;

const webLink = (url) => (typeof url === "string" && /^https?:\/\//i.test(url) ? url : undefined);

function showFailure(message) {
	$("failure").textContent = message;
	show("failed", message);
}

const publicId = () => /^#job-([0-9a-f]{32})$/.exec(location.hash)?.[1];
const matchId = () => /^#([0-9a-f]{32})$/.exec(location.hash)?.[1];

// A highscore entry: assessment, original and conversation, read-only.
async function openPublic(id, mine) {
	show("loading", "");
	try {
		const match = await answered(`/api/highscores/${id}`);
		if (mine !== visit) return;
		showResult(match);
		showSource(match.source);
		$("ask").hidden = true;
		$("ask-title").textContent = "Follow-up questions";
		$("follow-up").hidden = match.messages.length === 0;
		scrollTo(0, 0);
	} catch (err) {
		if (mine === visit) showFailure(err.message);
	}
}

// A new visit ends the previous poll loop even when the visitor returns to the same hash.
let visit = 0;

async function openMatch() {
	const mine = ++visit;
	const published = publicId();
	if (published) return openPublic(published, mine);
	const id = matchId();
	if (!id) {
		showHighscores();
		return show("start", "");
	}
	show("waiting", "This takes about a minute.");
	const started = Date.now();
	for (let misses = 0; mine === visit; ) {
		try {
			const timeLeft = Math.max(0, POLL_LIMIT_MS - (Date.now() - started));
			const match = await answered(`/api/match/${id}`, Math.min(REQUEST_MS, timeLeft));
			if (mine !== visit) return;
			misses = 0;
			if (match.status === "failed") return showFailure(match.error);
			if (match.status === "done") return showResult(match);
		} catch (err) {
			if (mine !== visit) return;
			// A single dropped poll should not throw away a running assessment.
			if (permanent(err) || ++misses === MAX_MISSES) return showFailure(err.message);
		}
		const waited = Date.now() - started;
		const wait = waited < POLL_FAST_FOR_MS ? POLL_FAST_MS : POLL_SLOW_MS;
		if (waited + wait > POLL_LIMIT_MS) {
			const remaining = POLL_LIMIT_MS - waited;
			if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
			if (mine === visit) showFailure(STILL_RUNNING);
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, wait));
	}
}

// Same limits as the tone of the assessment, see toneFor() on the server.
const level = (score) => (score > 66 ? "high" : score >= 33 ? "mid" : "low");

function showHighscores() {
	api("/api/highscores").then(
		(jobs) => {
			$("no-scores").hidden = jobs.length > 0;
			$("scores").replaceChildren(...jobs.map(scoreItem));
		},
		() => {},
	);
}

function scoreItem({ id, title, company, score }, index) {
	const item = el("li");
	const job = el("div", "job");
	const name = el("strong", "", id ? undefined : title);
	if (id) {
		const link = el("a", "", title);
		link.href = `#job-${id}`;
		name.append(link);
	}
	job.append(name);
	if (company) job.append(el("span", "", company));
	item.append(
		el("span", "rank", index === 0 ? "👑" : index + 1),
		job,
		el("span", `points ${level(score)}`, score),
	);
	return item;
}

function showSource({ kind, url, text }) {
	const link = $("source-link");
	link.hidden = kind !== "url";
	if (kind === "url") {
		const href = webLink(url);
		if (href) link.href = href;
		else link.removeAttribute("href");
		link.textContent = url;
	}
	$("source-text").hidden = kind === "url";
	$("source-text").textContent = text ?? "";
	$("source").hidden = false;
}

function showResult({ result, messages }) {
	$("source").hidden = true;
	$("follow-up").hidden = false;
	const ask = $("ask");
	ask.hidden = false;
	ask.reset();
	ask.querySelector("button").disabled = false;
	$("ask-error").textContent = "";
	$("ask-title").textContent = "Got a follow-up?";
	$("title").textContent = [result.title, result.company].filter(Boolean).join(" · ");
	$("overall").textContent = result.overall;
	$("overall").className = level(result.overall);
	$("summary").textContent = result.summary;
	const inferred = result.requirements.filter((r) => r.clue);
	$("between").hidden = inferred.length === 0;
	$("inferred").replaceChildren(...inferred.map(requirementItem));
	$("categories").replaceChildren(...result.categories.map(categoryItem));
	$("requirements").replaceChildren(
		...result.categories.flatMap((category) => {
			const items = result.requirements.filter((r) => r.category === category.id && !r.clue);
			if (items.length === 0) return [];
			const list = el("ul");
			list.append(...items.map(requirementItem));
			return [el("h3", "", category.label), list];
		}),
	);
	$("messages").replaceChildren(...messages.map((m) => el("li", m.role, m.content)));
	show("result", `The assessment is ready: ${result.overall} out of 100.`);
}

function categoryItem(category) {
	const item = el("li");
	const row = el("div", "row");
	row.append(el("span", "", category.label));
	if (category.score === null) {
		row.append(el("span", "na", "Not asked for"));
		item.append(row);
		return item;
	}
	row.append(el("span", level(category.score), category.score));
	// Decorative: the score is already there as text.
	const bar = el("div", "bar");
	const fill = el("div", level(category.score));
	fill.style.width = `${category.score}%`;
	bar.append(fill);
	item.append(row, bar, el("p", "note", category.note));
	return item;
}

function requirementItem(requirement) {
	const item = el("li");
	const body = el("div");
	const text = el("p", "", requirement.text);
	if (requirement.priority === "nice") text.append(" ", el("span", "tag", "(optional)"));
	body.append(text);
	if (requirement.clue) {
		const why = el("p", "clue");
		why.append(el("b", "", "Why I think so: "), requirement.clue);
		body.append(why);
	}
	body.append(el("p", "note", requirement.note));
	if (requirement.confidential_evidence) body.append(el("p", "tag", "🔒 Partly confidential"));
	item.append(el("span", `badge ${requirement.verdict}`, VERDICTS[requirement.verdict]), body);
	return item;
}

async function submitting(form, errorId, run, current = () => true) {
	const button = form.querySelector("button");
	$(errorId).textContent = "";
	button.disabled = true;
	try {
		await run();
	} catch (err) {
		if (current()) $(errorId).textContent = err.message;
	} finally {
		if (current()) button.disabled = false;
	}
}

const pdf = $("pdf");
const drop = $("drop");

pdf.addEventListener("change", () => {
	$("file").textContent = pdf.files[0]?.name ?? "Drop your PDF here";
});
for (const type of ["dragenter", "dragover", "dragleave", "drop"]) {
	drop.addEventListener(type, (event) => {
		event.preventDefault();
		drop.classList.toggle("over", type === "dragenter" || type === "dragover");
		if (type === "drop" && event.dataTransfer.files.length > 0) {
			pdf.files = event.dataTransfer.files;
			pdf.dispatchEvent(new Event("change"));
		}
	});
}

$("job").addEventListener("submit", (event) => {
	event.preventDefault();
	submitting(event.target, "job-error", async () => {
		const { id } = await api("/api/match", { method: "POST", body: new FormData(event.target) });
		event.target.reset();
		pdf.dispatchEvent(new Event("change"));
		location.hash = id;
	});
});

$("ask").addEventListener("submit", (event) => {
	event.preventDefault();
	const input = $("question-text");
	const question = input.value.trim();
	if (!question) return;
	const asking = visit;
	submitting(
		event.target,
		"ask-error",
		async () => {
			const asked = el("li", "user", question);
			const pending = el("li", "assistant", "…");
			$("messages").append(asked, pending);
			input.value = "";
			try {
				const { answer } = await api(`/api/match/${matchId()}/questions`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ question }),
				});
				pending.textContent = answer;
			} catch (err) {
				if (asking !== visit) return;
				// Hand the question back, unless the next one is already being typed.
				if (!input.value) input.value = question;
				asked.remove();
				pending.remove();
				throw err;
			}
		},
		() => asking === visit,
	);
});

window.addEventListener("hashchange", openMatch);
openMatch();

api("/api/profile").then(
	({ name, headline, ready }) => {
		if (name) {
			$("name").textContent = name;
			document.title = `${name}: send me the PDF`;
		}
		$("headline").textContent = headline ?? "";
		if (!ready) $("job-error").textContent = "Assessments are not available right now.";
	},
	() => {},
);
