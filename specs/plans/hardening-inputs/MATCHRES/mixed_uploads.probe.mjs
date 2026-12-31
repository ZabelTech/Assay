// For 60 seconds ordinary and inflating 5 MB PDF uploads arrive alternately, each from a new address.
// Reads the peak of the resident memory of the server and all its child processes together.
// Run from the repository root on Linux after `npm run build`: node <this file> [seconds, default 60]
// The server runs on one core, like the machine in fly.toml, and with the allocator setting of the
// image: without it the C library keeps freed uploads, and the peak was up to 498 MB instead of 415.
// The totals per day are set high, because this probe asks for memory and not for the counters.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { constants, createDeflate } from "node:zlib";

const seconds = Number(process.argv[2] ?? 60);
const BOUND_MB = 450;
const CLIENTS = 8;
const FILE_BYTES = 5 * 1024 * 1024 - 2_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pdfWith(objects) {
	const parts = [Buffer.from("%PDF-1.4\n")];
	const offsets = [];
	let at = parts[0].length;
	objects.forEach((o, i) => {
		const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(o), Buffer.from("\nendobj\n")]);
		offsets.push(at);
		at += b.length;
		parts.push(b);
	});
	const rows = offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
	parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${rows}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`));
	return Buffer.concat(parts);
}
const stream = (data, extra = "") =>
	Buffer.concat([Buffer.from(`<</Length ${data.length}${extra}>>\nstream\n`), data, Buffer.from("\nendstream")]);
const HEAD = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
	"<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>"];
const FONT = "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>";
// One page of text and an unused stream of random bytes that brings the file to just under 5 MB.
function ordinaryPdf() {
	const text = "Staff Engineer at Acme. You will build and run distributed systems with our team. ".repeat(6);
	const page = Buffer.from(`BT /F1 12 Tf 40 700 Td ${text.match(/.{1,60}/g).map((l) => `(${l}) Tj 0 -14 Td`).join(" ")} ET`);
	return pdfWith([...HEAD, stream(page), FONT, stream(randomBytes(FILE_BYTES - 2_000))]);
}
// A page whose content inflates to about 4 GB, padded with random bytes to the same size.
async function inflatingPdf() {
	const deflate = createDeflate({ level: constants.Z_BEST_COMPRESSION });
	const out = [];
	deflate.on("data", (d) => out.push(d));
	const ended = new Promise((r) => deflate.once("end", r));
	const block = Buffer.alloc(16 * 1024 * 1024, " ");
	for (let i = 0; i < 256; i++) if (!deflate.write(block)) await new Promise((r) => deflate.once("drain", r));
	deflate.end();
	await ended;
	const packed = Buffer.concat(out);
	return pdfWith([...HEAD, stream(packed, "/Filter/FlateDecode"), FONT, stream(randomBytes(Math.max(1, FILE_BYTES - 2_000 - packed.length)))]);
}
const files = [ordinaryPdf(), await inflatingPdf()];
console.log(`files: ${files.map((f) => (f.length / 1048576).toFixed(2)).join(" and ")} MB`);

const port = 20000 + Math.floor(Math.random() * 30000);
const state = mkdtempSync(join(tmpdir(), "cairn-mixed-"));
const base = `http://127.0.0.1:${port}`;
const TASKSET = "/usr/bin/taskset";
const command = [process.execPath, "server/dist/index.js"];
if (existsSync(TASKSET)) command.unshift(TASKSET, "-c", "0");
else console.log("no taskset: the server uses every core");
const child = spawn(command[0], command.slice(1), {
	env: { PATH: process.env.PATH, HOME: state, PORT: String(port), DB_PATH: `${state}/cairn.db`, SUBJECT: "test@example.com", OPERATOR_URL: base,
		ANTHROPIC_API_KEY: "dummy", LLM_MODEL: "dummy", ANTHROPIC_BASE_URL: "http://127.0.0.1:9", CLIENT_IP_HEADER: "x-test-ip",
		MALLOC_MMAP_THRESHOLD_: "131072", MATCHES_PER_DAY_TOTAL: "100000", MATCH_MAX_DB_MB: "2000" },
	stdio: ["ignore", "pipe", "pipe"],
});
let exited = null;
child.on("exit", (code, signal) => (exited = { code, signal }));
let log = "";
child.stdout.on("data", (d) => (log += d));
child.stderr.on("data", (d) => (log += d));

// Resident memory in MB of one process, and the children of the server, both from /proc.
const rss = (pid) => {
	try { return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))[1]) / 1024; } catch { return 0; }
};
const children = () => {
	const found = [];
	try {
		for (const task of readdirSync(`/proc/${child.pid}/task`))
			found.push(...readFileSync(`/proc/${child.pid}/task/${task}/children`, "utf8").trim().split(" ").filter(Boolean));
	} catch {}
	return found;
};
let failed = true;
try {
	for (let i = 0; i < 100 && !exited; i++) {
		try { if ((await fetch(`${base}/healthz`)).ok) break; } catch {}
		await sleep(100);
	}
	if (exited) throw new Error(`the server did not start:\n${log}`);
	const peak = { sum: 0, server: 0, parser: 0 };
	const sampler = setInterval(() => {
		const server = rss(child.pid);
		const parser = children().reduce((a, pid) => a + rss(pid), 0);
		peak.server = Math.max(peak.server, server);
		peak.parser = Math.max(peak.parser, parser);
		peak.sum = Math.max(peak.sum, server + parser);
	}, 10);
	const until = Date.now() + seconds * 1000;
	const tally = {};
	let sent = 0;
	await Promise.all(Array.from({ length: CLIENTS }, async () => {
		while (Date.now() < until && !exited) {
			const n = sent++;
			const form = new FormData();
			form.set("pdf", new File([files[n % 2]], "job.pdf", { type: "application/pdf" }));
			let status;
			try {
				const res = await fetch(`${base}/api/match`, { method: "POST", body: form, headers: { "x-test-ip": `198.18.${(n >> 8) & 255}.${n & 255}` } });
				await res.text();
				status = String(res.status);
			} catch { status = "connection closed"; }
			tally[status] = (tally[status] ?? 0) + 1;
			await sleep(50);
		}
	}));
	clearInterval(sampler);
	const alive = !exited && (await fetch(`${base}/healthz`)).status === 200;
	failed = !alive || peak.sum >= BOUND_MB;
	console.log(`${sent} uploads in ${seconds} s: ${JSON.stringify(tally)}`);
	console.log(`peak: server and parser together ${peak.sum.toFixed(0)} MB (bound ${BOUND_MB}), server ${peak.server.toFixed(0)} MB, parser ${peak.parser.toFixed(0)} MB; healthz ${alive ? "200" : "no answer"}`);
} finally {
	if (!exited) child.kill("SIGTERM");
	await sleep(1000);
	if (!exited) child.kill("SIGKILL");
	rmSync(state, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
