// Everything from the server is rendered with textContent: job descriptions and model output are
// untrusted text.
const $ = (id) => document.getElementById(id);
const VERDICTS = {
	met: "Met",
	partial: "Partly met",
	no_evidence: "Not shown",
	conflict: "Conflict",
};
const SECTIONS = ["start", "waiting", "failed", "result"];

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function show(section) {
	for (const id of SECTIONS) $(id).hidden = id !== section;
}

async function api(path, options) {
	let res;
	try {
		res = await fetch(path, options);
	} catch {
		throw new Error("No connection. Please check your network and try again.");
	}
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(body.error ?? "Something went wrong. Please try again.");
	return body;
}

const webLink = (url) => (typeof url === "string" && /^https?:\/\//i.test(url) ? url : undefined);

function showFailure(message) {
	$("failure").textContent = message;
	show("failed");
}

const publicId = () => /^#job-([0-9a-f]{32})$/.exec(location.hash)?.[1];
const matchId = () => /^#([0-9a-f]{32})$/.exec(location.hash)?.[1];

// A highscore entry: assessment, original and conversation, read-only.
async function openPublic(id) {
	try {
		const match = await api(`/api/highscores/${id}`);
		if (publicId() !== id) return;
		showResult(match);
		showSource(match.source);
		$("ask").hidden = true;
		$("ask-title").textContent = "Follow-up questions";
		$("follow-up").hidden = match.messages.length === 0;
		scrollTo(0, 0);
	} catch (err) {
		if (publicId() === id) showFailure(err.message);
	}
}

async function openMatch() {
	if (publicId()) return openPublic(publicId());
	const id = matchId();
	if (!id) {
		showHighscores();
		return show("start");
	}
	show("waiting");
	for (let misses = 0; matchId() === id; ) {
		try {
			const match = await api(`/api/match/${id}`);
			misses = 0;
			if (match.status === "failed") return showFailure(match.error);
			if (match.status === "done") return showResult(match);
		} catch (err) {
			// A single dropped poll should not throw away a running assessment.
			if (++misses === 3) return showFailure(err.message);
		}
		await new Promise((resolve) => setTimeout(resolve, 2500));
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
	$("ask").hidden = false;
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
	show("result");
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

async function submitting(form, errorId, run) {
	const button = form.querySelector("button");
	$(errorId).textContent = "";
	button.disabled = true;
	try {
		await run();
	} catch (err) {
		$(errorId).textContent = err.message;
	} finally {
		button.disabled = false;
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
	submitting(event.target, "ask-error", async () => {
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
			// Hand the question back, unless the next one is already being typed.
			if (!input.value) input.value = question;
			asked.remove();
			pending.remove();
			throw err;
		}
	});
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
