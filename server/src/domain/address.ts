// The one rule for a mail address: exactly one @, a domain of at least two DNS labels, and a local part
// without the characters that a mail library reads as a list, a comment, a route or a display name.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
const LOCAL_FORBIDDEN = /[\s\x00-\x1f\x7f,;:<>()\[\]"\\/]/;
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

// Throws when the input is not one plain address. Returns the address in lower case.
export function parseEmail(input: unknown): string {
	const refuse = () => new Error("must be one plain email address");
	if (typeof input !== "string") throw refuse();
	const at = input.indexOf("@");
	if (at < 1 || at !== input.lastIndexOf("@")) throw refuse();
	const local = input.slice(0, at);
	const domain = input.slice(at + 1).toLowerCase();
	if (local.length > 64 || LOCAL_FORBIDDEN.test(local)) throw refuse();
	const labels = domain.split(".");
	if (domain.length > 253 || labels.length < 2 || !labels.every((l) => LABEL.test(l)))
		throw refuse();
	return `${local.toLowerCase()}@${domain}`;
}
