// Probe 2: what the service does when SQLite can no longer write.
// mode "full": PRAGMA max_page_count = current size, so growth fails with SQLITE_FULL (as on a full volume).
// mode "readonly": PRAGMA query_only, so every write fails (what the review simulated).
import { buildTestServer } from "../server/test/helpers/server.ts";
import { StubLlm } from "../server/test/helpers/stub_llm.ts";

const mode = process.argv[2];
const JOB = `Staff Engineer at Acme. ${"You will build and run distributed systems with our team. ".repeat(6)}`;
class SlowLlm extends StubLlm {
	async json(req: { system: string; user: string }) {
		await new Promise((r) => setTimeout(r, 150));
		return super.json(req);
	}
}
const llm = new SlowLlm([{ text: "Platform", category: "skills", priority: "must", verdict: "no_evidence", claim_ids: [] }]);
llm.summary = "x".repeat(20_000); // a result that needs new pages
const server = await buildTestServer({ llm });
if (process.argv[3] !== "nohandler") process.on("unhandledRejection", (e) => { console.log("UNHANDLED REJECTION:", String(e)); });
const submit = () => { const f = new FormData(); f.set("text", JOB); return server.rawFetch("/api/match", { method: "POST", body: f }); };

const running = await submit();
const { id } = (await running.json()) as any;
console.log("submitted while healthy:", running.status);
if (mode === "full") server.db.pragma(`max_page_count = ${server.db.pragma("page_count", { simple: true })}`);
else server.db.pragma("query_only = ON");

console.log("/healthz ->", (await server.rawFetch("/healthz")).status);
const f = new FormData(); f.set("pdf", new File([JOB + " ".repeat(300_000)], "x.pdf", { type: "application/pdf" }));
const up = await server.rawFetch("/api/match", { method: "POST", body: f });
console.log("POST /api/match (300 KB pdf) ->", up.status, (await up.text()).slice(0, 120));
const mcps = [];
for (let i = 0; i < 300; i++) {
	const r = await server.request({ method: "tools/call", params: { name: "list_claims", arguments: {} }, id: "r".repeat(200) + i });
	if (r.body.error) { mcps.push(`call ${i + 1}: HTTP ${r.status} ${JSON.stringify(r.body.error).slice(0, 160)}`); break; }
}
console.log("MCP list_claims ->", mcps[0] ?? "300 calls served");
await new Promise((r) => setTimeout(r, 900));
const row = server.db.prepare("SELECT status, error FROM matches WHERE match_id = ?").get(id);
console.log("the assessment that was running:", JSON.stringify(row));
console.log("still alive at the end of the probe");
