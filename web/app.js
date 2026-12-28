// Everything from the server is rendered with textContent: job descriptions and model output are
// untrusted text.
const $ = (id) => document.getElementById(id);
const VERDICTS = { met: "Met", partial: "Partly met", no_evidence: "Not shown", conflict: "Conflict" };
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

function showFailure(message) {
	$("failure").textContent = message;
	show("failed");
}

const matchId = () => /^#([0-9a-f]{32})$/.exec(location.hash)?.[1];

async function openMatch() {
	const id = matchId();
	if (!id) return show("start");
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

function showResult({ result, messages }) {
	$("title").textContent = [result.title, result.company].filter(Boolean).join(" · ");
	$("overall").textContent = result.overall;
	$("summary").textContent = result.summary;
	$("categories").replaceChildren(...result.categories.map(categoryItem));
	$("requirements").replaceChildren(
		...result.categories.flatMap((category) => {
			const items = result.requirements.filter((r) => r.category === category.id);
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
	row.append(el("span", "", category.score));
	// Decorative: the score is already there as text.
	const bar = el("div", "bar");
	const fill = el("div");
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
	body.append(text, el("p", "note", requirement.note));
	if (requirement.confidential_evidence) body.append(el("p", "tag", "Based in part on confidential evidence"));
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
	$("file").textContent = pdf.files[0]?.name ?? "Choose a PDF or drop it here";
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
		try {
			const { answer } = await api(`/api/match/${matchId()}/questions`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ question }),
			});
			pending.textContent = answer;
			input.value = "";
		} catch (err) {
			asked.remove();
			pending.remove();
			throw err;
		}
	});
});

window.addEventListener("hashchange", openMatch);
openMatch();

api("/api/profile").then(({ name, headline, ready }) => {
	if (name) {
		$("name").textContent = name;
		$("question").textContent = `How well does ${name} fit your role?`;
		document.title = `${name}: check the fit`;
	}
	$("headline").textContent = headline ?? "";
	if (!ready) $("job-error").textContent = "Assessments are not available right now.";
}, () => {});
