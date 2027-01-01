// Every credential ends. The admin token stops after 90 days and can be listed, replaced and
// withdrawn. Each case below removes one way a credential could outlive its rule.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_TOKEN_LIFETIME_MS, adminTokenId } from "../../../src/storage/admin_tokens.repo.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const DAY = 86400_000;

describe("admin token life cycle, seen over HTTP", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ subjectVerified: true });
	});
	afterEach(() => server.close());
	const whoami = (token: string) =>
		server.rawFetch("/admin/api/whoami", { headers: { authorization: `Bearer ${token}` } });

	it("refuses a token made more than 90 days ago and says what to do", async () => {
		// WHY: a token that never ends is a permanent key to every claim, including private ones.
		const old = server.adminTokens.issue(Date.now() - ADMIN_TOKEN_LIFETIME_MS - 1000);
		const res = await whoami(old.token);
		expect(res.status).toBe(401);
		expect(JSON.stringify(await res.json())).toContain(
			"admin token expired; run cairn admin rotate",
		);
	});

	it("accepts a token one minute before its 90 days end", async () => {
		const young = server.adminTokens.issue(Date.now() - ADMIN_TOKEN_LIFETIME_MS + 60_000);
		expect((await whoami(young.token)).status).toBe(200);
	});

	it("rotate: the old token stops on the next request and the new one works", async () => {
		const before = server.adminToken;
		const next = server.adminTokens.rotate();
		expect(next.revoked).toBe(1);
		expect((await whoami(before)).status).toBe(401);
		expect((await whoami(next.token)).status).toBe(200);
	});

	it("revokeAll: no admin token works afterwards and the count is told", async () => {
		const second = server.adminTokens.issue();
		expect(server.adminTokens.revokeAll()).toBe(2);
		expect(server.adminTokens.revokeAll()).toBe(0);
		expect((await whoami(server.adminToken)).status).toBe(401);
		expect((await whoami(second.token)).status).toBe(401);
	});

	it("list shows id, dates and state, and never the token or its whole hash", () => {
		const now = Date.now();
		const expired = server.adminTokens.issue(now - ADMIN_TOKEN_LIFETIME_MS - DAY);
		const active = server.adminTokens.issue(now);
		const listed = server.adminTokens.list(now);
		expect(active.token_id, "the id that audit rows carry").toBe(adminTokenId(active.token));
		expect(listed.find((t) => t.token_id === expired.token_id)).toMatchObject({ state: "expired" });
		expect(listed.find((t) => t.token_id === active.token_id)).toEqual({
			token_id: active.token_id,
			created_at: new Date(now).toISOString(),
			expires_at: new Date(now + ADMIN_TOKEN_LIFETIME_MS).toISOString(),
			state: "active",
		});
		server.adminTokens.revokeAll();
		expect(server.adminTokens.list(now).map((t) => t.state)).toEqual([
			"revoked",
			"revoked",
			"revoked",
		]);
		const shown = JSON.stringify(listed);
		for (const token of [expired.token, active.token, server.adminToken]) {
			expect(shown).not.toContain(token);
			expect(shown).not.toContain(createHash("sha256").update(token).digest("hex"));
		}
		expect(listed.every((t) => /^[0-9a-f]{12}$/.test(t.token_id))).toBe(true);
	});

	it.each([
		["cannot be read", "x"],
		["leaves no room for an end", "+275760-09-13T00:00:00.000Z"],
	])("a token whose creation time %s is expired, and list still answers", async (_label, at) => {
		// WHY: an unreadable date must not make a token immortal, and must not break the command
		// that is there to find it. The repository cannot store such a date, so SQL writes it.
		server.db.prepare("UPDATE admin_tokens SET created_at = ?").run(at);
		const res = await whoami(server.adminToken);
		expect(res.status).toBe(401);
		expect(JSON.stringify(await res.json())).toContain(
			"admin token expired; run cairn admin rotate",
		);
		expect(server.adminTokens.list()).toEqual([
			{
				token_id: adminTokenId(server.adminToken),
				created_at: at,
				expires_at: null,
				state: "expired",
			},
		]);
		server.adminTokens.revokeAll();
		expect(server.adminTokens.list()[0]?.state).toBe("revoked");
	});

	it("rotate leaves the old token valid when the new one cannot be stored", () => {
		// WHY: a failed rotate must not lock the operator out with no token at all.
		// A real failure of the write, not a spy: the suite runs on real storage.
		server.db.exec(
			"CREATE TRIGGER issue_fails BEFORE INSERT ON admin_tokens BEGIN SELECT RAISE(ABORT, 'disk full'); END",
		);
		expect(() => server.adminTokens.rotate()).toThrow("disk full");
		expect(server.adminTokens.check(server.adminToken)).toBe("valid");
	});
});

describe("the clock of the server decides, not the clock of the machine", () => {
	it("on a server 91 days ahead the admin token of today is expired", async () => {
		const server = await buildTestServer({ now: () => Date.now() + 91 * DAY });
		const res = await server.adminFetch("/admin/api/whoami");
		expect(res.status).toBe(401);
		expect(JSON.stringify(await res.json())).toContain(
			"admin token expired; run cairn admin rotate",
		);
		server.close();
	});
});
