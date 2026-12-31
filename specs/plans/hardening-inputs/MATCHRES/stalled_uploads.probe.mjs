// N uploads with Transfer-Encoding: chunked that send almost 5 MB and then stall.
// Run from the repository root after `npm run build`: node <this file> [number of uploads, default 30]
// ONE_IP=1 sends all of them from one address.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
const n = Number(process.argv[2] ?? 30);
const port = 20000 + Math.floor(Math.random() * 30000);
const state = mkdtempSync(join(tmpdir(), "cairn-stalled-"));
const env = { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), DB_PATH: `${state}/cairn.db`, SUBJECT: "test@example.com",
	OPERATOR_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: "dummy", LLM_MODEL: "dummy", ANTHROPIC_BASE_URL: "http://127.0.0.1:9", CLIENT_IP_HEADER: "x-test-ip" };
const child = spawn(process.execPath, ["server/dist/index.js"], { env, stdio: ["ignore", "pipe", "pipe"] });
let log = ""; child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
let exited = null; child.on("exit", (code, signal) => { exited = { code, signal }; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 150 && !exited; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch {} await sleep(100); }
const rss = () => { try { return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, "utf8"))[1]) / 1024; } catch { return NaN; } };
try {
	const before = rss();
	const chunk = Buffer.alloc(64 * 1024, 0x41);
	const head = (i) => `POST /api/match HTTP/1.1\r\nHost: x\r\nx-test-ip: 198.51.100.${process.env.ONE_IP ? 7 : i + 1}\r\nContent-Type: multipart/form-data; boundary=b\r\nTransfer-Encoding: chunked\r\n\r\n`;
	const socks = []; const answers = [];
	for (let i = 0; i < n; i++) {
		const s = net.connect(port, "127.0.0.1"); socks.push(s); answers.push("");
		s.on("data", (d) => (answers[i] += d)); s.on("error", () => {});
		s.write(head(i));
		const pre = Buffer.from(`--b\r\nContent-Disposition: form-data; name="pdf"; filename="j.pdf"\r\nContent-Type: application/pdf\r\n\r\n`);
		s.write(`${pre.length.toString(16)}\r\n`); s.write(pre); s.write("\r\n");
		for (let k = 0; k < 78; k++) { s.write(`${chunk.length.toString(16)}\r\n`); s.write(chunk); s.write("\r\n"); }   // 78 x 64 KB = 4.9 MB, no final chunk
	}
	await sleep(4000);
	const now = rss();
	const answered = answers.filter((a) => a.startsWith("HTTP/1.1")).map((a) => a.slice(9, 12));
	console.log(`${n} stalled chunked uploads of 4.9 MB, each from its own address: rss before ${before.toFixed(0)} MB, after 4 s ${now.toFixed(0)} MB, per upload ${((now - before) / n).toFixed(1)} MB; answers received so far: ${answered.length} ${JSON.stringify(answered.slice(0, 8))}`);
	const t = performance.now(); const h = await fetch(`${base}/healthz`); console.log("healthz", h.status, (performance.now() - t).toFixed(0), "ms");
	for (const s of socks) s.destroy();
	await sleep(1000); console.log(`after the senders left: rss ${rss().toFixed(0)} MB`);
} finally {
	if (!exited) child.kill("SIGTERM"); await sleep(300); if (!exited) child.kill("SIGKILL");
	console.log("exited:", JSON.stringify(exited), "| log tail:", log.split("\n").filter(Boolean).slice(-2).join(" | ").slice(0, 300));
	rmSync(state, { recursive: true, force: true });
}
