// The page a mailed link opens. It says what will happen and shows a button, and only the POST of
// the button acts: a mail scanner or a link preview that fetches the address changes nothing.
// No script, no stylesheet, nothing from outside: the policy below allows none of it.

export const CONFIRM_PAGE_HEADERS: Record<string, string> = {
	"content-security-policy":
		"default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
	"x-content-type-options": "nosniff",
	// The address of the page holds the challenge.
	"referrer-policy": "no-referrer",
	"cache-control": "no-store",
};

export interface ConfirmPage {
	title: string;
	// Plain text. renderConfirmPage escapes every string, so no caller has to.
	lines: string[];
	form?: { action: string; challenge: string };
}

function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

export function renderConfirmPage(page: ConfirmPage): string {
	const title = escapeHtml(page.title);
	const lines = page.lines.map((line) => `<p>${escapeHtml(line)}</p>`);
	const form = page.form
		? [
				`<form method="post" action="${escapeHtml(page.form.action)}">`,
				`<input type="hidden" name="challenge" value="${escapeHtml(page.form.challenge)}">`,
				`<button type="submit">Confirm</button>`,
				"</form>",
			]
		: [];
	return [
		"<!doctype html>",
		'<html lang="en">',
		`<head><meta charset="utf-8"><title>${title}</title></head>`,
		"<body>",
		`<h1>${title}</h1>`,
		...lines,
		...form,
		"</body>",
		"</html>",
		"",
	].join("\n");
}
