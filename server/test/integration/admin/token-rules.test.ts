// Every credential ends. The admin token stops after 90 days and can be listed, replaced and
// withdrawn; a reader token lives at most 365 days. Each case below removes one way a
// credential could outlive its rule.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_TOKEN_LIFETIME_MS, adminTokenId } from "../../../src/storage/admin_tokens.repo.js";
import { MAX_TOKEN_LIFETIME_MS, tokenExpiryError } from "../../../src/storage/tokens.repo.js";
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
	const DEFAULT_LIFE = 90 * DAY;
	const json = { "content-type": "application/json" };

	it("on a server 91 days ahead the admin token of today is expired", async () => {
		const server = await buildTestServer({ now: () => Date.now() + 91 * DAY });
		const res = await server.adminFetch("/admin/api/whoami");
		expect(res.status).toBe(401);
		expect(JSON.stringify(await res.json())).toContain(
			"admin token expired; run cairn admin rotate",
		);
		server.close();
	});

	it("on a server 10 days ahead a reader token counts its days and its creation from there", async () => {
		const clock = Date.now() + 10 * DAY;
		const server = await buildTestServer({ now: () => clock });
		const res = await server.adminFetch("/admin/api/tokens", {
			method: "POST",
			headers: json,
			body: "{}",
		});
		expect(res.status).toBe(201);
		const { expires_at } = (await res.json()) as { expires_at: string };
		expect(expires_at).toBe(new Date(clock + DEFAULT_LIFE).toISOString());
		expect(server.tokens.list().map((t) => [t.created_at, t.expires_at])).toEqual([
			[new Date(clock).toISOString(), expires_at],
		]);
		server.close();
	});
});

describe("reader token rules", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ subjectVerified: true });
	});
	afterEach(() => server.close());
	const send = (path: string, method: string, body?: unknown) =>
		server.adminFetch(path, {
			method,
			headers: { "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});

	it("the one rule: a time, in the future, at most 365 days ahead", () => {
		const now = Date.UTC(2027, 0, 1);
		expect(tokenExpiryError(Number.NaN, now)).toBe("expires_at must be an ISO 8601 timestamp");
		expect(tokenExpiryError(now, now)).toBe("expires_at must be in the future");
		expect(tokenExpiryError(now + MAX_TOKEN_LIFETIME_MS + 1, now)).toBe(
			"expires_at must be within 365 days",
		);
		expect(tokenExpiryError(now + MAX_TOKEN_LIFETIME_MS, now)).toBeUndefined();
		expect(tokenExpiryError(now + 1, now)).toBeUndefined();
		expect(MAX_TOKEN_LIFETIME_MS).toBe(365 * DAY);
	});

	it("the repository stores no token that outlives the rule, whoever calls", () => {
		// WHY: the CLI issued tokens valid until the year 2300 because only the API asked the rule.
		const now = Date.UTC(2027, 0, 1);
		expect(() =>
			server.tokens.issue(
				{ expires_at: new Date(now + MAX_TOKEN_LIFETIME_MS + 1).toISOString() },
				now,
			),
		).toThrow(/365 days/);
		expect(() => server.tokens.issue({ expires_at: "soon" }, now)).toThrow(/timestamp/);
		expect(server.tokens.list()).toEqual([]);
		const edge = server.tokens.issue(
			{ expires_at: new Date(now + MAX_TOKEN_LIFETIME_MS).toISOString() },
			now,
		);
		expect(server.tokens.list().map((t) => [t.token_id, t.created_at])).toEqual([
			[edge.token_id, new Date(now).toISOString()],
		]);
	});

	it("a stored token whose expiry cannot be read counts as expired", () => {
		const { token, token_id } = server.tokens.issue({
			expires_at: new Date(Date.now() + DAY).toISOString(),
		});
		server.db.prepare("UPDATE tokens SET expires_at = 'soon' WHERE token_id = ?").run(token_id);
		expect(server.tokens.check(token).kind).toBe("expired");
	});

	it.each([
		["more than 365 days ahead", () => new Date(Date.now() + 366 * DAY).toISOString()],
		["in the past", () => "2020-01-01T00:00:00Z"],
		["not a date", () => "soon"],
		["a number", () => 4102444800000],
	])(
		"POST /admin/api/tokens refuses an expiry that is %s and stores nothing",
		async (_label, expires_at) => {
			// WHY: a token that never expires in practice is a permanent credential.
			const res = await send("/admin/api/tokens", "POST", { expires_at: expires_at() });
			expect(res.status).toBe(400);
			expect(server.tokens.list()).toEqual([]);
			expect(server.adminAudit.list({ action: "token.issue" })).toEqual([]);
		},
	);

	it.each([
		["audience_hint", { name: "Ann" }],
		["purpose", 7],
		["expires_at", 2100],
	])("POST /admin/api/tokens refuses a %s that is no string", async (field, value) => {
		const res = await send("/admin/api/tokens", "POST", { [field]: value });
		expect(res.status).toBe(400);
		expect(server.tokens.list()).toEqual([]);
	});

	it("accepts an expiry of 365 days minus a minute", async () => {
		const res = await send("/admin/api/tokens", "POST", {
			expires_at: new Date(Date.now() + 365 * DAY - 60_000).toISOString(),
		});
		expect(res.status).toBe(201);
	});

	it("DELETE of an unknown token id answers 404 and claims no revocation", async () => {
		// WHY: "revoked" for an id with a typing error leaves the real token alive and the operator sure it is dead.
		const res = await send("/admin/api/tokens/never-existed", "DELETE");
		expect(res.status).toBe(404);
		expect(server.adminAudit.list({ action: "token.revoke" })).toEqual([]);
		expect(server.adminAudit.list().map((r) => [r.action, r.details?.status])).toEqual([
			["DELETE /admin/api/tokens/:token_id", 404],
		]);
		expect(server.tokens.revoke("never-existed")).toBe(false);
	});

	it("DELETE of a known id answers 204, also the second time, and the token stops working", async () => {
		const issued = (await (await send("/admin/api/tokens", "POST", {})).json()) as {
			token: string;
			token_id: string;
		};
		expect((await send(`/admin/api/tokens/${issued.token_id}`, "DELETE")).status).toBe(204);
		expect((await send(`/admin/api/tokens/${issued.token_id}`, "DELETE")).status).toBe(204);
		expect(server.tokens.check(issued.token).kind).toBe("revoked");
	});

	describe("when the audit row cannot be written", () => {
		// WHY: a token that nobody recorded, or a revocation that left no trace, is what somebody
		// with a stolen admin token would want. A real failure of the write, not a spy.
		const AUDIT_FAILS =
			"CREATE TRIGGER audit_fails BEFORE INSERT ON admin_audit BEGIN SELECT RAISE(ABORT, 'disk full'); END";

		it("POST answers 500 and stores no token", async () => {
			server.db.exec(AUDIT_FAILS);
			expect((await send("/admin/api/tokens", "POST", {})).status).toBe(500);
			expect(server.tokens.list()).toEqual([]);
			server.db.exec("DROP TRIGGER audit_fails");
			expect((await send("/admin/api/tokens", "POST", {})).status).toBe(201);
			expect(server.tokens.list()).toHaveLength(1);
		});

		it("DELETE answers 500 and the token still works", async () => {
			const { token, token_id } = server.issueToken();
			server.db.exec(AUDIT_FAILS);
			expect((await send(`/admin/api/tokens/${token_id}`, "DELETE")).status).toBe(500);
			expect(server.tokens.check(token).kind).toBe("valid");
			server.db.exec("DROP TRIGGER audit_fails");
			expect((await send(`/admin/api/tokens/${token_id}`, "DELETE")).status).toBe(204);
			expect(server.tokens.check(token).kind).toBe("revoked");
		});
	});
});
