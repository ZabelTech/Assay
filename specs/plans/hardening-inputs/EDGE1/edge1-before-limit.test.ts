// Probe of the checker: do the checks that need no body stand in front of the default limit, and is Origin null refused?
import { afterEach, describe, expect, it } from "vitest";
import { defaultClaims } from "../fixtures/claims.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

const CHUNK = 64 * 1024;
let server: TestServer;
afterEach(() => server?.close());

function upload(bytes: number) {
	const pulled = { bytes: 0 };
	const body = new ReadableStream<Uint8Array>(
		{
			pull(ctrl) {
				if (pulled.bytes >= bytes) return ctrl.close();
				pulled.bytes += CHUNK;
				ctrl.enqueue(new Uint8Array(CHUNK).fill(0x20));
			},
		},
		{ highWaterMark: 0 },
	);
	return { body, pulled };
}
const send = (method: string, path: string, body: BodyInit | undefined, headers: Record<string, string> = {}) =>
	server.rawFetch(path, { method, body, headers, duplex: "half" } as RequestInit);

describe("checks that need no body stand in front of the default limit", () => {
	it("a banned address is refused before a byte of its post is read", async () => {
		server = await buildTestServer({ claims: defaultClaims, llm: new StubLlm([]), clientIpHeader: "fly-client-ip" });
		server.ipGuard.ban("198.51.100.7", 1, "by hand");
		const matchId = server.matches.create("a job", { kind: "text" } as any);
		for (const path of ["/mcp", `/api/match/${matchId}/questions`]) {
			const { body, pulled } = upload(1024 * 1024);
			const res = await send("POST", path, body, { "fly-client-ip": "198.51.100.7" });
			expect([path, res.status, pulled.bytes]).toEqual([path, 403, 0]);
		}
	});

	it("a post from another site is refused before a byte of it is read", async () => {
		server = await buildTestServer({ claims: defaultClaims, llm: new StubLlm([]) });
		const matchId = server.matches.create("a job", { kind: "text" } as any);
		const { body, pulled } = upload(1024 * 1024);
		const res = await send("POST", `/api/match/${matchId}/questions`, body, { "sec-fetch-site": "cross-site" });
		expect([res.status, pulled.bytes]).toEqual([403, 0]);
	});

	it("refuses an opaque origin when the browser sends no Sec-Fetch-Site", async () => {
		server = await buildTestServer({ claims: defaultClaims, llm: new StubLlm([]), operatorUrl: "https://assay.example" });
		const form = new FormData();
		form.set("text", "Staff Engineer. ".repeat(40));
		const res = await send("POST", "/api/match", form, { origin: "null" });
		expect(res.status).toBe(403);
		expect(server.db.prepare("SELECT COUNT(*) AS n FROM matches").get()).toEqual({ n: 0 });
	});
});
