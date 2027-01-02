// Follows a mailed link the way its reader does: takes the link from the mail, opens the page and
// presses the button. A test that built the link itself would pass with a mail that leads nowhere.
// Asserts with Node: a file that imports the test runner counts as a test that has to run.
import assert from "node:assert/strict";
import type { TestServer } from "./server.js";

// The one link in the newest mail, as it stands there.
export function lastLink(server: TestServer): string {
	const mail = server.outbox().at(-1);
	if (!mail) throw new Error("no mail in the outbox");
	const links = mail.body.match(/https?:\/\/\S+/g) ?? [];
	assert.equal(links.length, 1, "the mail holds exactly one link");
	const link = links[0] as string;
	assert.ok(link.startsWith(`${server.operatorUrl}/`), "the link starts with the operator URL");
	return link;
}

export async function open(
	server: TestServer,
	link: string,
	method: "GET" | "HEAD" = "GET",
): Promise<Response> {
	return server.app.fetch(new Request(link, { method }));
}

export interface Form {
	html: string;
	action: string;
	fields: URLSearchParams;
}

const attribute = (tag: string, name: string): string | undefined =>
	new RegExp(`\\b${name}="([^"]*)"`, "i").exec(tag)?.[1];

// Reads the page. Check first that the GET changed nothing.
export async function readForm(link: string, page: Response): Promise<Form> {
	assert.equal(page.status, 200, "the page of an open link");
	assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
	const html = await page.text();
	const form = /<form\b[^>]*>/i.exec(html)?.[0];
	if (!form) throw new Error("the page holds no form");
	assert.equal(attribute(form, "method")?.toLowerCase(), "post");
	const fields = new URLSearchParams();
	for (const input of html.match(/<input\b[^>]*>/gi) ?? []) {
		if ((attribute(input, "type") ?? "").toLowerCase() === "hidden") {
			fields.set(attribute(input, "name") ?? "", attribute(input, "value") ?? "");
		}
	}
	return { html, action: new URL(attribute(form, "action") ?? "", link).href, fields };
}

// Presses the button as the weakest browser does. The page sends `referrer-policy: no-referrer`, so
// the post carries `Origin: null`, and an older browser sends no Sec-Fetch-Site header. A check
// against other sites that is ever put on such a route refuses this request and turns every test
// of a link red, which is the point.
export async function submit(
	server: TestServer,
	form: Form,
	extra: { fields?: Record<string, string>; headers?: Record<string, string> } = {},
): Promise<Response> {
	const fields = new URLSearchParams(form.fields);
	for (const [name, value] of Object.entries(extra.fields ?? {})) fields.set(name, value);
	return server.app.fetch(
		new Request(form.action, {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				origin: "null",
				...extra.headers,
			},
			body: fields.toString(),
		}),
	);
}

// All of it for the newest mail, for tests whose subject is what comes after.
export async function confirmLastLink(server: TestServer): Promise<Response> {
	const link = lastLink(server);
	return submit(server, await readForm(link, await open(server, link)));
}
