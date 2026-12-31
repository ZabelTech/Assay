// Probe: one strict address rule. Run with Node 22 from a tree that has nodemailer installed.
// It prints, for each candidate string: today's rule (emailZ regex), the strict rule, and what
// nodemailer's offline transport would put on the envelope. No network is used.
import nodemailer from "nodemailer";

const TODAY = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const LOCAL_FORBIDDEN = /[\s\x00-\x1f\x7f,;:<>()\[\]"\\/]/;
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
export function parseEmail(input) {
	if (typeof input !== "string") throw new Error("must be an email address");
	const at = input.indexOf("@");
	if (at < 1 || at !== input.lastIndexOf("@")) throw new Error("must be an email address");
	const local = input.slice(0, at);
	const domain = input.slice(at + 1).toLowerCase();
	if (local.length > 64 || LOCAL_FORBIDDEN.test(local)) throw new Error("must be an email address");
	const labels = domain.split(".");
	if (domain.length > 253 || labels.length < 2 || !labels.every((l) => LABEL.test(l))) {
		throw new Error("must be an email address");
	}
	return `${local.toLowerCase()}@${domain}`;
}

const bad = [
	"x@stripe.test@evil.test",
	"bob@stripe.test, eve@evil.test",
	"not-an-email",
	"a@evil.test(stripe.test)",
	"stripe.test:a@evil.test;",
	"<a@evil.test>",
	"bob@stripe.test,eve",
	"../../x@y.test",
	"a@stripe.test;b",
	"\"x\"<a@evil.test>",
	"a@stripe.test,<b%40evil.test>",
	"a@stripe.test>",
	"bob@acme.test\r\nBcc: eve@evil.test",
	"bob@acme.test\0",
	" bob@acme.test",
	"bob@acme",
	"bob@-acme.test",
	"bob@acme..test",
	"@acme.test",
	"bob@",
];
const good = [
	"bob@acme.test",
	"Bob.Builder+tag@Sub.Example.CO.UK",
	"o'brien@example.test",
	"a_b-c@xn--bcher-kva.example",
	"x@y.test",
];
const t = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
let badRefused = 0;
let goodAccepted = 0;
let badPassToday = 0;
for (const to of [...bad, ...good]) {
	let strict;
	try {
		strict = parseEmail(to);
	} catch {
		strict = null;
	}
	let envelope;
	try {
		envelope = (await t.sendMail({ from: "no-reply@op.test", to, subject: "s", text: "b" })).envelope.to;
	} catch (e) {
		envelope = `error: ${String(e).slice(0, 60)}`;
	}
	const isBad = bad.includes(to);
	const today = to.length >= 3 && TODAY.test(to);
	if (isBad && strict === null) badRefused++;
	if (isBad && today) badPassToday++;
	if (!isBad && strict !== null) goodAccepted++;
	console.log(JSON.stringify({ to, expected: isBad ? "refuse" : "accept", todayRule: today, strict, nodemailerEnvelope: envelope }));
}
console.log(`bad refused by strict rule: ${badRefused} of ${bad.length}; bad passing today's rule: ${badPassToday} of ${bad.length}; good accepted: ${goodAccepted} of ${good.length}`);
