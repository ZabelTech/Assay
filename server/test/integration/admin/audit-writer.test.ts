// One writer records what the holder of the admin token changed. A handler names what it
// did; a state-changing route that names nothing still leaves a row. So a route added
// tomorrow cannot change data silently.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OPEN_ADMIN_ROUTES } from "../../../src/admin/routes.js";
import { adminTokenId } from "../../../src/storage/admin_tokens.repo.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const ADDRESS = "203.0.113.7";
// The one POST that changes nothing: it writes a CV text from the claims and stores nothing.
// WHY this list stands here too: a route that changes data and is put on the list in code
// would leave no row. Then this test demands one.
const READ_ONLY_POSTS = ["POST /admin/api/cv/compose"];
const json = (method: string, body?: unknown): RequestInit => ({
	method,
	headers: { "content-type": "application/json", "x-test-client": ADDRESS },
	body: body === undefined ? undefined : JSON.stringify(body),
});

describe("admin audit writer", () => {
	let server: TestServer;
	beforeEach(async () => {
		// The address comes from the header the operator named, so the test must name one.
		server = await buildTestServer({ subjectVerified: true, clientIpHeader: "x-test-client" });
	});
	afterEach(() => server.close());
	const rows = () => server.adminAudit.list();

	it("writes exactly one row for every state-changing route in the route list", async () => {
		// WHY: the list of writes is read from the app, so a new route is covered without a new test.
		const seen = new Set<string>();
		for (const r of server.app.routes) {
			if (!r.path.startsWith("/admin/api/") || r.path === "/admin/api/*") continue;
			for (const method of r.method === "ALL" ? ["POST"] : [r.method]) {
				const route = `${method} ${r.path}`;
				if (
					method === "GET" ||
					OPEN_ADMIN_ROUTES.has(route) ||
					READ_ONLY_POSTS.includes(route) ||
					seen.has(route)
				)
					continue;
				seen.add(route);
				const before = rows().length;
				const res = await server.adminFetch(r.path.replace(/:[A-Za-z_]+/g, "x"), json(method, {}));
				const added = rows().slice(before);
				expect(added.length, `${route} answered ${res.status}`).toBe(1);
				expect(added[0]?.details, route).toMatchObject({
					token_id: adminTokenId(server.adminToken),
					ip: ADDRESS,
				});
			}
		}
		// WHY: a walk over zero routes would pass. There are 10 closed routes that change something.
		expect(seen.size).toBeGreaterThanOrEqual(10);
	});

	it("names the action, keeps what the handler gave, and adds who", async () => {
		const res = await server.adminFetch(
			"/admin/api/claims",
			json("POST", { type: "skill", value: { name: "Rust" } }),
		);
		const { claim } = (await res.json()) as { claim: { claim_id: string } };
		expect(rows()).toEqual([
			{
				timestamp: expect.any(String),
				action: "claim.create",
				target: claim.claim_id,
				details: {
					type: "skill",
					visibility: "permissioned",
					token_id: adminTokenId(server.adminToken),
					ip: ADDRESS,
				},
			},
		]);
	});

	it("writes one row per successful change and no second one", async () => {
		// WHY: the walk above reaches routes with an id only through their refusal. This case
		// takes each named change through its success, and the exact list catches a double row.
		const created = await server.adminFetch(
			"/admin/api/claims",
			json("POST", { type: "skill", value: { name: "Rust" } }),
		);
		const { claim } = (await created.json()) as { claim: { claim_id: string } };
		await server.adminFetch(
			`/admin/api/claims/${claim.claim_id}`,
			json("PUT", { value: { name: "Rust", level: "expert" } }),
		);
		await server.adminFetch(`/admin/api/claims/${claim.claim_id}`, json("DELETE"));
		const issued = await server.adminFetch("/admin/api/tokens", json("POST", {}));
		const { token_id } = (await issued.json()) as { token_id: string };
		await server.adminFetch(`/admin/api/tokens/${token_id}`, json("DELETE"));
		const solicited = await server.adminFetch(
			"/admin/api/endorsement/solicit",
			json("POST", {
				endorser_email: "boss@acme.example",
				value: { endorser_name: "Boss", summary: "great" },
			}),
		);
		const { solicitation_id } = (await solicited.json()) as { solicitation_id: string };
		await server.adminFetch(`/admin/api/endorsement/${solicitation_id}/resolicit`, json("POST"));
		const link = /challenge=([\w-]+)/.exec(server.outbox().at(-1)?.body ?? "")?.[1] as string;
		await server.rawFetch(`/admin/api/endorsement/complete?challenge=${link}`, {});
		await server.adminFetch(
			"/admin/api/subject/change-email",
			json("POST", { new_email: "new@example.com" }),
		);
		const change = /challenge=([\w-]+)/.exec(server.outbox().at(-1)?.body ?? "")?.[1] as string;
		await server.rawFetch(`/admin/api/subject/verify/complete?challenge=${change}`, {});
		expect(rows().map((r) => [r.action, r.target])).toEqual([
			["claim.create", claim.claim_id],
			["claim.update", claim.claim_id],
			["claim.delete", claim.claim_id],
			["token.issue", token_id],
			["token.revoke", token_id],
			["endorsement.solicit", solicitation_id],
			["endorsement.resolicit", solicitation_id],
			["endorsement.complete", expect.stringMatching(/^clm_endorsement_/)],
			["subject.verify_requested", "new@example.com"],
			["subject.change", "new@example.com"],
		]);
	});

	it("records a refused attempt with its status and route pattern, without the path's query or the body", async () => {
		const res = await server.adminFetch(
			"/admin/api/claims/clm_nope?note=secret-in-query",
			json("DELETE", { secret: "in-body" }),
		);
		expect(res.status).toBe(404);
		expect(rows()).toEqual([
			{
				timestamp: expect.any(String),
				action: "DELETE /admin/api/claims/:claim_id",
				target: "/admin/api/claims/clm_nope",
				details: { status: 404, token_id: adminTokenId(server.adminToken), ip: ADDRESS },
			},
		]);
		expect(JSON.stringify(rows())).not.toContain("secret");
	});

	it("never stores the admin token or a mailed challenge", async () => {
		await server.adminFetch(
			"/admin/api/endorsement/solicit",
			json("POST", {
				endorser_email: "boss@acme.example",
				value: { endorser_name: "Boss", summary: "great" },
			}),
		);
		const challenge = /challenge=([\w-]+)/.exec(server.outbox().at(-1)?.body ?? "")?.[1] as string;
		await server.rawFetch(`/admin/api/endorsement/complete?challenge=${challenge}`, {});
		const stored = JSON.stringify(rows());
		expect(stored).not.toContain(server.adminToken);
		expect(stored).not.toContain(challenge);
		expect(rows().map((r) => r.action)).toEqual(["endorsement.solicit", "endorsement.complete"]);
	});

	it("writes nothing for a read, a refused token or an oversized body", async () => {
		await server.adminFetch("/admin/api/claims");
		// WHY: a composed CV is a read. A row for it would say that something changed.
		const composed = await server.adminFetch(
			"/admin/api/cv/compose",
			json("POST", { job_description: "Rust" }),
		);
		expect(composed.status, "the route is there").toBe(400);
		// Hono answers HEAD from the GET handler and still reports the method as HEAD.
		await server.adminFetch("/admin/api/claims", { method: "HEAD" });
		await server.rawFetch(
			"/admin/api/claims",
			json("POST", { type: "skill", value: { name: "x" } }),
		);
		await server.adminFetch("/admin/api/claims", json("POST", { pad: "x".repeat(200 * 1024) }));
		expect(rows()).toEqual([]);
	});

	it("records a route that names nothing, including one that throws", async () => {
		server.app.post("/admin/api/__probe/:id", (c) => c.json({ ok: true }));
		server.app.put("/admin/api/__boom", () => {
			throw new Error("boom");
		});
		await server.adminFetch("/admin/api/__probe/7", json("POST", {}));
		const boom = await server.adminFetch("/admin/api/__boom", json("PUT", {}));
		expect(boom.status).toBe(500);
		expect(rows().map((r) => [r.action, r.target, r.details?.status])).toEqual([
			["POST /admin/api/__probe/:id", "/admin/api/__probe/7", 200],
			["PUT /admin/api/__boom", "/admin/api/__boom", 500],
		]);
	});

	describe("completion by mailed link (no token)", () => {
		it("records a completed verification without an address, and nothing for a wrong challenge", async () => {
			await server.adminFetch("/admin/api/subject/verify/start", json("POST", {}));
			const challenge = /challenge=([\w-]+)/.exec(
				server.outbox().at(-1)?.body ?? "",
			)?.[1] as string;
			const before = rows().length;
			await server.rawFetch("/admin/api/subject/verify/complete?challenge=wrong", {
				headers: { "x-test-client": ADDRESS },
			});
			expect(rows().length).toBe(before);
			await server.rawFetch(`/admin/api/subject/verify/complete?challenge=${challenge}`, {
				headers: { "x-test-client": ADDRESS },
			});
			expect(rows().slice(before)).toEqual([
				{
					timestamp: expect.any(String),
					action: "subject.verify",
					target: server.subject,
					details: {},
				},
			]);
		});

		it("records nothing when a stranger posts a wrong code", async () => {
			// WHY: this POST is open. A fallback row for it would let anybody fill a table that has no bound.
			for (let i = 0; i < 3; i++) {
				const res = await server.rawFetch(
					"/admin/api/subject/verify/complete",
					json("POST", { email: server.subject, code: "000000" }),
				);
				expect(res.status).toBe(400);
			}
			expect(rows()).toEqual([]);
		});

		it("records a change of address with what it rewrote and deleted", async () => {
			await server.adminFetch(
				"/admin/api/claims",
				json("POST", { type: "skill", value: { name: "Rust" } }),
			);
			await server.adminFetch(
				"/admin/api/endorsement/solicit",
				json("POST", {
					endorser_email: "boss@acme.example",
					value: { endorser_name: "Boss", summary: "great" },
				}),
			);
			await server.adminFetch(
				"/admin/api/subject/change-email",
				json("POST", { new_email: "new@example.com" }),
			);
			const challenge = /challenge=([\w-]+)/.exec(
				server.outbox().at(-1)?.body ?? "",
			)?.[1] as string;
			const res = await server.rawFetch(
				`/admin/api/subject/verify/complete?challenge=${challenge}`,
				{},
			);
			expect(res.status).toBe(200);
			expect(rows().at(-1)).toEqual({
				timestamp: expect.any(String),
				action: "subject.change",
				target: "new@example.com",
				details: {
					old: server.subject,
					claims_rewritten: 1,
					claims_deleted: 0,
					solicitations_deleted: 1,
				},
			});
			expect(rows().map((r) => r.action)).toContain("subject.verify_requested");
		});

		it("does not change the address when the row cannot be written", async () => {
			// WHY: the most destructive admin action must not happen without its record.
			await server.adminFetch(
				"/admin/api/claims",
				json("POST", { type: "skill", value: { name: "Rust" } }),
			);
			await server.adminFetch(
				"/admin/api/subject/change-email",
				json("POST", { new_email: "new@example.com" }),
			);
			const challenge = /challenge=([\w-]+)/.exec(
				server.outbox().at(-1)?.body ?? "",
			)?.[1] as string;
			// A real failure of the write, not a spy: the suite runs on real storage.
			server.db.exec(
				"CREATE TRIGGER audit_fails BEFORE INSERT ON admin_audit BEGIN SELECT RAISE(ABORT, 'disk full'); END",
			);
			const res = await server.rawFetch(
				`/admin/api/subject/verify/complete?challenge=${challenge}`,
				{},
			);
			expect(res.status).toBe(500);
			expect(server.subjects.currentSubject()).toBe(server.subject);
			expect(server.claims.list().map((c) => c.subject)).toEqual([server.subject]);
		});
	});
});
