// 20 concurrent 5 MB PDF uploads from two addresses. Reads the peak memory of server and parser.
// Run from the repository root on Linux after `npm run build`: node <this file> [number, default 20]
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const n = Number(process.argv[2] ?? 20);
const port = 20000 + Math.floor(Math.random() * 30000);
const state = mkdtempSync(join(tmpdir(), "cairn-burst-"));
const env = { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), DB_PATH: `${state}/cairn.db`, SUBJECT: "test@example.com",
	OPERATOR_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: "dummy", LLM_MODEL: "dummy", ANTHROPIC_BASE_URL: "http://127.0.0.1:9", CLIENT_IP_HEADER: "x-test-ip" };
const child = spawn(process.execPath, ["server/dist/index.js"], { env, stdio: ["ignore", "pipe", "pipe"] });
let log = ""; child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
let exited = null; child.on("exit", (code, signal) => { exited = { code, signal }; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 100 && !exited; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch {} await sleep(100); }
const field = (pid, name) => { try { return Number(new RegExp(`${name}:\\s+(\\d+)`).exec(readFileSync(`/proc/${pid}/status`, "utf8"))[1]) / 1024; } catch { return 0; } };
const kids = () => { try { return execFileSync("pgrep", ["-P", String(child.pid)]).toString().trim().split("\n").filter(Boolean); } catch { return []; } };
// One page of text and an unused stream of random bytes that brings the file to just under 5 MB.
function pdfOfSize(bytes) {
	const text = "Staff Engineer at Acme. You will build and run distributed systems with our team. ".repeat(6);
	const page = Buffer.from(`BT /F1 12 Tf 40 700 Td ${text.match(/.{1,60}/g).map((l) => `(${l}) Tj 0 -14 Td`).join(" ")} ET`);
	const stream = (data) => Buffer.concat([Buffer.from(`<</Length ${data.length}>>\nstream\n`), data, Buffer.from("\nendstream")]);
	const objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
		"<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", stream(page),
		"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>", stream(randomBytes(bytes - 2_000))];
	const parts = [Buffer.from("%PDF-1.4\n")]; const offsets = []; let at = parts[0].length;
	objects.forEach((o, i) => { const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(o), Buffer.from("\nendobj\n")]); offsets.push(at); at += b.length; parts.push(b); });
	parts.push(Buffer.from(`xref\n0 7\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size 7/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`));
	return Buffer.concat(parts);
}
const pdf = pdfOfSize(5 * 1024 * 1024);
const post = async (ip) => {
	const form = new FormData(); form.set("pdf", new File([pdf], "job.pdf", { type: "application/pdf" }));
	try { const res = await fetch(`${base}/api/match`, { method: "POST", body: form, headers: { "x-test-ip": ip } }); await res.text(); return String(res.status); }
	catch (e) { return `failed:${e.cause?.code ?? e.message}`; }
};
try {
	const before = field(child.pid, "VmRSS");
	let peakSum = 0, peakKid = 0;
	const iv = setInterval(() => { const k = kids().reduce((a, p) => a + field(p, "VmRSS"), 0); peakKid = Math.max(peakKid, k); peakSum = Math.max(peakSum, k + field(child.pid, "VmRSS")); }, 20);
	const t0 = Date.now();
	const results = await Promise.all(Array.from({ length: n }, (_, i) => post(i % 2 ? "198.51.100.77" : "198.51.100.78")));
	const tally = {}; for (const r of results) tally[r] = (tally[r] ?? 0) + 1;
	const t = performance.now(); const hz = await fetch(`${base}/healthz`);
	clearInterval(iv);
	console.log(`${n} concurrent uploads of ${(pdf.length / 1048576).toFixed(1)} MB from two addresses: ${JSON.stringify(tally)} in ${Date.now() - t0} ms`);
	console.log(`server rss before ${before.toFixed(0)} MB, server peak (VmHWM) ${field(child.pid, "VmHWM").toFixed(0)} MB, parser process peak ${peakKid.toFixed(0)} MB, peak of the sum ${peakSum.toFixed(0)} MB; healthz ${hz.status} in ${(performance.now() - t).toFixed(0)} ms`);
} finally {
	if (!exited) child.kill("SIGTERM"); await sleep(300); if (!exited) child.kill("SIGKILL");
	console.log("exited:", JSON.stringify(exited));
	rmSync(state, { recursive: true, force: true });
}
