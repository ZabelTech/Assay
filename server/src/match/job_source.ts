// PDF, link or pasted text → plain text of the job description.
import type { PdfParser } from "../adapters/pdf_parser.js";
import type { PublicFetch } from "../adapters/public_fetch.js";
import { MatchError } from "./evaluate.js";

const MIN_CHARS = 200;
export const MAX_CHARS = 60_000;

export function jobTextFromPaste(text: string): string {
	return checked(text, "This is too short for a job description. Please paste the whole text.");
}

export async function jobTextFromPdf(pdf: Buffer, parser: PdfParser): Promise<string> {
	let text: string;
	try {
		text = await parser.extractText(pdf);
	} catch (err) {
		console.warn(`PDF parsing failed: ${err instanceof Error ? err.message : String(err)}`);
		throw new MatchError("This file could not be read as a PDF.");
	}
	return checked(text, "This PDF contains no readable text. It may be a scan.");
}

export async function jobTextFromUrl(
	url: string,
	fetchPage: PublicFetch,
	parser: PdfParser,
): Promise<string> {
	let page: Awaited<ReturnType<PublicFetch>>;
	try {
		page = await fetchPage(url);
	} catch (err) {
		console.warn(`job link failed: ${err instanceof Error ? err.message : String(err)}`);
		throw new MatchError(
			"We could not open this link. Many job boards block automated access; please save the page as a PDF and upload that.",
		);
	}
	if (/application\/pdf/i.test(page.contentType)) return jobTextFromPdf(page.body, parser);
	const charset =
		/charset=["']?([\w-]+)/i.exec(page.contentType)?.[1] ?? metaCharset(page.body) ?? "utf-8";
	return checked(
		htmlToText(decode(page.body, charset)),
		"This page contains hardly any text. Please save it as a PDF and upload that.",
	);
}

// Job boards that render in the browser usually still ship the posting as schema.org JSON-LD.
export function htmlToText(html: string): string {
	const { text, jsonLd } = scanHtml(html);
	for (const json of jsonLd) {
		try {
			const posting = findJobPosting(JSON.parse(json));
			// The description field is itself HTML, often entity-encoded.
			if (posting) return tidy(scanHtml(decodeEntities(strings(posting).join("\n"))).text);
		} catch {
			// Not JSON, or nested deeper than the stack reaches. The visible text is still there.
		}
	}
	return tidy(text);
}

const HIDDEN = new Set(["script", "style", "noscript", "svg", "template"]);
const BREAKS = /^\/?(br|p|li|h\d|div|tr)$/;

// One forward pass. Patterns over a stranger's 5 MB page can go quadratic and would block the whole
// server, so only literal text is searched in it. Never in a lower-cased copy: some letters grow
// there, and every position after them would be wrong.
function scanHtml(html: string): { text: string; jsonLd: string[] } {
	const jsonLd: string[] = [];
	let text = "";
	let pos = 0;
	while (pos < html.length) {
		const open = html.indexOf("<", pos);
		const close = open < 0 ? -1 : html.indexOf(">", open);
		if (close < 0) {
			text += html.slice(pos);
			break;
		}
		text += html.slice(pos, open);
		const tag = /^\/?[a-z][a-z\d]*/i.exec(html.slice(open + 1, open + 21))?.[0] ?? "";
		const name = tag.toLowerCase();
		text += BREAKS.test(name) ? "\n" : " ";
		pos = close + 1;
		if (HIDDEN.has(name)) {
			const endTag = new RegExp(`</${name}`, "gi");
			endTag.lastIndex = pos;
			const end = endTag.exec(html)?.index;
			if (end === undefined) break;
			if (html.slice(open, close).toLowerCase().includes("application/ld+json"))
				jsonLd.push(html.slice(pos, end));
			pos = end;
		}
	}
	return { text, jsonLd };
}

// Collects into one list: joining a list per level would copy every string once for each level above it.
function strings(value: unknown, found: string[] = []): string[] {
	if (typeof value === "string" || typeof value === "number") found.push(String(value));
	else if (value !== null && typeof value === "object")
		for (const [key, v] of Object.entries(value)) if (!key.startsWith("@")) strings(v, found);
	return found;
}

function findJobPosting(node: unknown): object | undefined {
	if (node === null || typeof node !== "object") return undefined;
	const type = (node as { "@type"?: unknown })["@type"];
	if ([type].flat().includes("JobPosting")) return node;
	for (const child of Object.values(node)) {
		const found = findJobPosting(child);
		if (found) return found;
	}
	return undefined;
}

function tidy(text: string): string {
	return decodeEntities(text)
		.replace(/[^\S\n]+/g, " ")
		.replace(/\s*\n\s*/g, "\n")
		.trim();
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
};

function decodeEntities(text: string): string {
	return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name: string) => {
		if (!name.startsWith("#")) return ENTITIES[name.toLowerCase()] ?? whole;
		const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
	});
}

// Browsers look at the first 1,024 bytes too. A page whose meta tag is readable here is not UTF-16,
// whatever the tag says.
function metaCharset(body: Buffer): string | undefined {
	const start = body.toString("latin1", 0, 1024);
	return /<meta[^>]*charset\s*=\s*["']?(?!utf-16)([\w-]+)/i.exec(start)?.[1];
}

function decode(body: Buffer, charset: string): string {
	try {
		return new TextDecoder(charset).decode(body);
	} catch {
		return body.toString("utf8");
	}
}

function checked(text: string, tooShort: string): string {
	const trimmed = text.trim();
	if (trimmed.length < MIN_CHARS) throw new MatchError(tooShort);
	if (trimmed.length > MAX_CHARS) {
		throw new MatchError("This text is too long. Please send only the job description.");
	}
	return trimmed;
}
