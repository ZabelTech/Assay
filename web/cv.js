// The candidate's CV page. The admin token is read from its field for each request and stored
// nowhere: the same origin also serves text and files from strangers.
const $ = (id) => document.getElementById(id);

$("compose").addEventListener("submit", async (event) => {
	event.preventDefault();
	const button = event.target.querySelector("button");
	$("compose-error").textContent = "";
	$("output").hidden = true;
	button.disabled = true;
	try {
		const res = await fetch("/admin/api/cv/compose", {
			method: "POST",
			headers: {
				authorization: `Bearer ${$("token").value.trim()}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({ job_description: $("jd").value }),
		});
		const body = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(body.error?.message ?? "Something went wrong. Please try again.");
		$("cv").value = body.cv_text;
		$("derived").textContent = body.derived_from_claim_ids.join(", ");
		$("output").hidden = false;
	} catch (err) {
		$("compose-error").textContent = err.message;
	} finally {
		button.disabled = false;
	}
});

$("copy").addEventListener("click", () => {
	// Selected first, so that the keyboard still works where the browser refuses the clipboard.
	$("cv").select();
	navigator.clipboard?.writeText($("cv").value).catch(() => {});
});
