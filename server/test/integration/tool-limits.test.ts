// What one caller can make the MCP tools do: a bounded number of calls per window, no stored row
// without a token, and a log that stops growing.
import { afterEach, describe, expect, it } from "vitest";
import { defaultClaims, publicProjectClaim } from "../fixtures/claims.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";

let server: TestServer;
afterEach(() => server.close());

// Valid arguments for every tool. A new tool needs its line here.
const VALID_ARGUMENTS: Record<string, unknown> = {
	query_career: { information_needed: "invented need" },
	list_claims: {},
	get_claim: { claim_id: publicProjectClaim.claim_id },
};

interface Caller {
	token?: string;
	ip?: string;
}

const call = (name: string, args: unknown, { token, ip }: Caller = {}) =>
	server.request({
		method: "tools/call",
		params: { name, arguments: args },
		token,
		extraHeaders: ip ? { "fly-client-ip": ip } : undefined,
	});

const symbolOf = (res: { body: any }): string | undefined => res.body.error?.data?.symbol;

async function toolNames(): Promise<string[]> {
	const listed = await server.request({ method: "tools/list" });
	const names = (listed.body.result.tools as { name: string }[]).map((t) => t.name);
	expect(names.length).toBeGreaterThanOrEqual(3);
	return names;
}

const auditRows = () =>
	(server.db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;

describe("the limit on tool calls", () => {
	it("holds for each tool the server lists, per token", async () => {
		// WHY: a tool outside the limit lets one caller write rows and burn work without end.
		server = await buildTestServer({ rateLimit: { window_ms: 60_000, max: 3 } });
		for (const name of await toolNames()) {
			const { token } = server.issueToken();
			const symbols: (string | undefined)[] = [];
			for (let i = 0; i < 5; i++) symbols.push(symbolOf(await call(name, {}, { token })));
			expect(symbols.slice(0, 3), name).not.toContain("rate_limited");
			expect(symbols.slice(3), name).toEqual(["rate_limited", "rate_limited"]);
		}
	});

	it("answers a burst without a token with rate_limited, stores nothing and bans nobody", async () => {
		// WHY: a limit that bans turns one busy reader behind a shared address into an outage for all.
		server = await buildTestServer({ claims: defaultClaims });
		let served = 0;
		const waits: unknown[] = [];
		for (let i = 0; i < 75; i++) {
			const res = await call("get_claim", VALID_ARGUMENTS.get_claim);
			if (symbolOf(res) === "rate_limited") waits.push(res.body.error.data.retry_after_seconds);
			else if (res.body.result) served++;
		}
		expect({ served, limited: waits.length }).toEqual({ served: 60, limited: 15 });
		for (const wait of waits) {
			expect(Number.isInteger(wait)).toBe(true);
			expect(wait).toBeGreaterThanOrEqual(1);
			expect(wait).toBeLessThanOrEqual(60);
		}
		expect(server.ipGuard.listBans()).toEqual([]);
		expect(auditRows()).toBe(0);
	});

	it("gives two addresses and two tokens a budget each", async () => {
		// WHY: with one budget for all, a single caller silences everybody else.
		server = await buildTestServer({
			env: { CLIENT_IP_HEADER: "fly-client-ip" },
			rateLimit: { window_ms: 60_000, max: 1 },
		});
		const a = server.issueToken().token;
		const b = server.issueToken().token;
		const limited = async (caller: Caller) =>
			symbolOf(await call("list_claims", {}, caller)) === "rate_limited";

		expect(await limited({ ip: "198.51.100.7" })).toBe(false);
		expect(await limited({ ip: "198.51.100.7" })).toBe(true);
		expect(await limited({ ip: "198.51.100.8" })).toBe(false);
		// From the address whose own budget is spent.
		expect(await limited({ ip: "198.51.100.7", token: a })).toBe(false);
		expect(await limited({ ip: "198.51.100.7", token: a })).toBe(true);
		expect(await limited({ ip: "198.51.100.7", token: b })).toBe(false);
	});
});

describe("the audit rows of tool calls", () => {
	it("are exactly one for a call with a token", async () => {
		server = await buildTestServer({ claims: defaultClaims });
		await call("get_claim", VALID_ARGUMENTS.get_claim, { token: server.issueToken().token });
		expect(auditRows()).toBe(1);
	});

	it("are none without a token and one with it, for each tool the server lists", async () => {
		// WHY: a stranger must not fill the disk, and no read by a token holder may go unrecorded.
		server = await buildTestServer({ claims: defaultClaims });
		const { token } = server.issueToken();
		for (const name of await toolNames()) {
			const args = VALID_ARGUMENTS[name];
			expect(args, `${name} has no arguments in this test`).toBeDefined();
			for (const [caller, rows] of [
				[{}, 0],
				[{ token }, 1],
			] as const) {
				const before = auditRows();
				const res = await call(name, args, caller);
				expect(res.body.error, name).toBeUndefined();
				expect(res.body.result, name).toBeDefined();
				expect(auditRows() - before, `${name}, ${rows} expected`).toBe(rows);
			}
		}
	});

	it("stay at the newest 100,000 on the composed server, which says once that it removes old ones", async () => {
		// WHY: rows vanish from a log that is meant as a record, so the operator must be told. A line
		// for every call would only bury the others.
		server = await buildTestServer({ claims: defaultClaims });
		server.db.exec(
			`INSERT INTO audit_log (request_id, token_id, timestamp, tool, claim_ids_returned)
			 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000)
			 SELECT 'old_' || i, 'tok_invented', '2026-01-01T00:00:00.000Z', 'get_claim', '[]' FROM n`,
		);
		const removalLines = () => server.logLines.filter((l) => l.event === "audit_rows_removed");
		const { token } = server.issueToken();
		await call("get_claim", VALID_ARGUMENTS.get_claim, { token });
		await call("get_claim", VALID_ARGUMENTS.get_claim, { token });

		expect(auditRows()).toBe(100_000);
		const oldest = server.db
			.prepare("SELECT request_id FROM audit_log ORDER BY rowid LIMIT 1")
			.get();
		expect(oldest).toEqual({ request_id: "old_3" });
		expect(removalLines()).toEqual([{ event: "audit_rows_removed", rows: 1 }]);
	});
});
