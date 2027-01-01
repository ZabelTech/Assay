// The two audit reads answer in pages. The tables only grow, so one request must not return all
// of a table, and a reader who follows the cursor must see every row exactly once.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

describe("audit read endpoints are paged", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ subjectVerified: true });
	});
	afterEach(() => server.close());

	async function readAll(path: string, limit?: number, filter: Record<string, string> = {}) {
		const sizes: number[] = [];
		const seen: string[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < 50; page++) {
			const q = new URLSearchParams(filter);
			if (limit !== undefined) q.set("limit", String(limit));
			if (cursor !== undefined) q.set("cursor", cursor);
			const res = await server.adminFetch(`${path}?${q}`);
			expect(res.status).toBe(200);
			const body = (await res.json()) as {
				entries: { target?: string; request_id?: string }[];
				next_cursor?: string;
			};
			sizes.push(body.entries.length);
			for (const e of body.entries) seen.push((e.target ?? e.request_id) as string);
			if (!body.next_cursor) return { sizes, seen };
			expect(body.next_cursor).not.toBe(cursor);
			cursor = body.next_cursor;
		}
		throw new Error("more than 50 pages");
	}

	it("GET /admin/api/admin_audit returns 100 rows by default and each row exactly once across pages", async () => {
		// WHY: the table only grows. One request must not return all of it.
		for (let i = 0; i < 1001; i++)
			server.adminAudit.record({ action: "filler", target: `row-${i}` });
		const first = await readAll("/admin/api/admin_audit");
		expect(first.sizes[0]).toBe(100);
		expect(first.sizes.length).toBe(11);
		expect(first.seen).toEqual(Array.from({ length: 1001 }, (_, i) => `row-${i}`));
		const big = await readAll("/admin/api/admin_audit", 1000);
		expect(big.sizes).toEqual([1000, 1]);
	});

	it("GET /admin/api/audit pages the same way and keeps its filters", async () => {
		for (let i = 0; i < 250; i++) {
			server.audit.record({
				request_id: `req-${i}`,
				token_id: i % 2 ? "tok_a" : "tok_b",
				timestamp: new Date().toISOString(),
				tool: "list_claims",
				claim_ids_returned: [],
			});
		}
		const all = await readAll("/admin/api/audit");
		expect(all.sizes).toEqual([100, 100, 50]);
		expect(all.seen).toEqual(Array.from({ length: 250 }, (_, i) => `req-${i}`));
		const res = await server.adminFetch("/admin/api/audit?token_id=tok_a&limit=1000");
		expect(((await res.json()) as { entries: unknown[] }).entries.length).toBe(125);
	});

	it("GET /admin/api/admin_audit keeps its filters on every page", async () => {
		// WHY: a filter that is lost while paging returns rows nobody asked for, and nothing says so.
		for (let i = 0; i < 6; i++)
			server.adminAudit.record({
				action: i % 2 ? "claim.create" : "token.issue",
				target: `row-${i}`,
			});
		const stamp = server.db.prepare("UPDATE admin_audit SET timestamp = ? WHERE target = ?");
		for (let i = 0; i < 6; i++) stamp.run(`2026-01-0${i + 1}T00:00:00.000Z`, `row-${i}`);
		const created = await readAll("/admin/api/admin_audit", 1, { action: "claim.create" });
		expect(created).toEqual({ sizes: [1, 1, 1], seen: ["row-1", "row-3", "row-5"] });
		const later = await readAll("/admin/api/admin_audit", 1, { since: "2026-01-04T12:00:00.000Z" });
		expect(later).toEqual({ sizes: [1, 1], seen: ["row-4", "row-5"] });
	});

	it.each(["0", "1001", "abc", "1.5", "-1", "1e2", "0x10"])("refuses limit=%s", async (limit) => {
		for (const path of ["/admin/api/audit", "/admin/api/admin_audit"]) {
			expect((await server.adminFetch(`${path}?limit=${limit}`)).status).toBe(400);
		}
	});

	it("refuses a cursor it did not issue", async () => {
		expect((await server.adminFetch("/admin/api/admin_audit?cursor=abc")).status).toBe(400);
	});
});
