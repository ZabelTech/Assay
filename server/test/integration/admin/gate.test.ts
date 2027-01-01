// The admin API is closed by default. Every route under /admin/api/ refuses a request
// without a valid admin token unless its method and path stand in the table of open routes
// below, and a route added tomorrow is closed without any auth code of its own.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_MAX_BODY_BYTES, OPEN_ADMIN_ROUTES } from "../../../src/admin/routes.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

// Why each open route is open. A route that is open in the code and missing here fails the walk.
const OPEN: Record<string, string> = {
	"GET /admin/api/subject/verify/complete": "the challenge mailed to the subject is the credential",
	"POST /admin/api/subject/verify/complete": "the code mailed to the subject is the credential",
	"GET /admin/api/endorsement/complete": "the challenge mailed to the endorser is the credential",
};
// WHY: a walk over zero routes would pass. There are 19 closed and 3 open routes.
const MIN_ROUTES = 22;

// The limit as a number of its own: the uploads below end at a multiple of it, also on code
// that does not export the constant yet. With an undefined limit they would never end.
const LIMIT = 131072;

type Legs = Record<string, Record<string, string>>;

describe("admin gate", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ subjectVerified: true });
	});
	afterEach(() => server.close());

	function adminRoutes(): string[] {
		const out = new Set<string>();
		for (const r of server.app.routes) {
			if (!r.path.startsWith("/admin/api/") || r.path === "/admin/api/*") continue;
			for (const method of r.method === "ALL" ? ["GET", "POST"] : [r.method])
				out.add(`${method} ${r.path}`);
		}
		return [...out];
	}

	// Every way of arriving without a valid admin token. Call it once per test: it revokes the helper's token.
	function refusedLegs(): Legs {
		const revoked = server.adminToken;
		server.adminTokens.revokeAll();
		return {
			"no bearer": {},
			"wrong bearer": { authorization: "Bearer wrong" },
			"revoked bearer": { authorization: `Bearer ${revoked}` },
			"expired bearer": {
				authorization: `Bearer ${server.adminTokens.issue(Date.now() - 91 * 86400_000).token}`,
			},
			"reader token as bearer": { authorization: `Bearer ${server.issueToken().token}` },
		};
	}

	it("opens exactly the routes of the table above, each with a reason", () => {
		// WHY: opening a route then takes an edit in two places, and the second one asks for the reason.
		expect([...OPEN_ADMIN_ROUTES].sort()).toEqual(Object.keys(OPEN).sort());
	});

	it("refuses every route outside the open table on all five legs", async () => {
		const routes = adminRoutes();
		expect(routes.length).toBeGreaterThanOrEqual(MIN_ROUTES);
		for (const [route, why] of Object.entries(OPEN)) {
			expect(routes, `${route} is listed as open but is not a route`).toContain(route);
			expect(why.length, `${route} needs a reason`).toBeGreaterThan(10);
		}
		const legs = refusedLegs();
		const leaked: string[] = [];
		const closedOpen: string[] = [];
		for (const route of routes) {
			const [method, path] = route.split(" ") as [string, string];
			const url = path.replace(/:[A-Za-z_]+/g, "x");
			for (const [leg, headers] of Object.entries(legs)) {
				const res = await server.rawFetch(url, { method, headers });
				if (route in OPEN) {
					if (res.status === 401) closedOpen.push(`${route} (${leg})`);
				} else if (res.status !== 401) leaked.push(`${route} (${leg}) -> ${res.status}`);
			}
		}
		expect(leaked).toEqual([]);
		expect(closedOpen).toEqual([]);
	});

	it("closes a route that was added without any auth code, on all five legs", async () => {
		// WHY: the real routes also carry their own check, so only a route without auth code
		// shows what the gate itself lets through.
		// Hono refuses new routes after the first request, so register before fetching.
		server.app.post("/admin/api/__probe", (c) => c.json({ ok: true }));
		server.app.all("/admin/api/__probe_all", (c) => c.json({ ok: true }));
		const probes = [
			["POST", "/admin/api/__probe"],
			["GET", "/admin/api/__probe_all"],
			["DELETE", "/admin/api/__probe_all"],
		] as const;
		for (const [method, path] of probes) {
			expect(
				(await server.adminFetch(path, { method })).status,
				`${method} ${path} with the token`,
			).toBe(200);
		}
		const legs = refusedLegs();
		const leaked: string[] = [];
		for (const [method, path] of probes) {
			for (const [leg, headers] of Object.entries(legs)) {
				const res = await server.rawFetch(path, { method, headers });
				if (res.status !== 401) leaked.push(`${method} ${path} (${leg}) -> ${res.status}`);
			}
		}
		expect(leaked).toEqual([]);
	});

	it("opens exactly the listed method and path: a longer path or another case stays closed", async () => {
		// WHY: the open list is compared as a whole string. A prefix match or a lower-cased path
		// would open every route that someone later puts below or beside a mailed link.
		server.app.get("/admin/api/endorsement/complete/__probe", (c) => c.json({ ok: true }));
		server.app.get("/admin/api/Endorsement/complete", (c) => c.json({ ok: true }));
		for (const path of [
			"/admin/api/endorsement/complete/__probe",
			"/admin/api/Endorsement/complete",
		]) {
			expect((await server.rawFetch(path, {})).status, path).toBe(401);
			expect((await server.adminFetch(path, {})).status, `${path} with the token`).toBe(200);
		}
	});

	it("has no spelling of a closed path that gets past the gate", async () => {
		// WHY: gate and router must read the same path. Each spelling reaches the server as sent;
		// dot segments are left out because `new Request` resolves them before the server sees them.
		const spellings = [
			"/admin/api/claims/",
			"/admin/api//claims",
			"//admin/api/claims",
			"/ADMIN/api/claims",
			"/admin/api/%63laims",
			"/admin/api/nope",
		];
		const answers: Record<string, number> = {};
		for (const path of spellings) {
			expect(
				new URL(`http://localhost${path}`).pathname,
				"the spelling reaches the server as sent",
			).toBe(path);
			answers[path] = (await server.rawFetch(path, {})).status;
		}
		expect(Object.entries(answers).filter(([, s]) => s !== 401 && s !== 404)).toEqual([]);
		// A path under the prefix that is no route is closed too, so the answer tells a stranger nothing.
		expect(answers["/admin/api/nope"]).toBe(401);
	});

	it("answers the cross-origin preflight before the gate and allows no foreign origin", async () => {
		const res = await server.rawFetch("/admin/api/claims", {
			method: "OPTIONS",
			headers: { origin: "https://evil.example", "access-control-request-method": "POST" },
		});
		expect(res.status).toBe(204);
		expect(res.headers.get("access-control-allow-origin")).toBeNull();
	});

	it("answers HEAD on an open completion route with 401, so a link scanner completes nothing", async () => {
		// WHY: the router answers HEAD with the GET handler, which would use up the mailed challenge.
		for (const path of ["/admin/api/subject/verify/complete", "/admin/api/endorsement/complete"]) {
			const res = await server.rawFetch(`${path}?challenge=x`, { method: "HEAD" });
			expect(res.status, path).toBe(401);
		}
	});
});

describe("admin body limit", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ subjectVerified: true });
	});
	afterEach(() => server.close());

	const json = { "content-type": "application/json" };

	// A body without Content-Length that counts what the server pulled from it.
	function upload(totalBytes: number, chunk = 16 * 1024) {
		const pulled = { bytes: 0 };
		const body = new ReadableStream<Uint8Array>(
			{
				pull(ctrl) {
					if (pulled.bytes >= totalBytes) return ctrl.close();
					pulled.bytes += chunk;
					ctrl.enqueue(new Uint8Array(chunk).fill(0x20));
				},
			},
			{ highWaterMark: 0 },
		);
		return { body, pulled };
	}

	// A valid claim, padded with spaces behind the JSON to an exact number of bytes.
	function claimOfBytes(bytes: number): string {
		const claim = JSON.stringify({ type: "skill", value: { name: "Rust" } });
		return claim + " ".repeat(bytes - claim.length);
	}

	it("is 131,072 bytes", () => {
		// WHY: a claim may hold 64 KiB of text, so the limit has to leave room for its JSON and not much more.
		expect(ADMIN_MAX_BODY_BYTES).toBe(LIMIT);
	});

	it("reads nothing from a caller without the token", async () => {
		// WHY: the gate stands in front of the limit. The limit reads; the gate must refuse first.
		const { body, pulled } = upload(4 * LIMIT);
		const res = await server.rawFetch("/admin/api/claims", {
			method: "POST",
			body,
			duplex: "half",
		} as RequestInit);
		expect(res.status).toBe(401);
		expect(pulled.bytes).toBe(0);
	});

	it("stops reading at the limit and answers 413 in the admin error shape", async () => {
		const { body, pulled } = upload(4 * LIMIT);
		const res = await server.adminFetch("/admin/api/claims", {
			method: "POST",
			body,
			duplex: "half",
		} as RequestInit);
		expect(res.status).toBe(413);
		const answer = (await res.json()) as { error: { message: string; data: { symbol: string } } };
		expect(answer.error.data.symbol).toBe("malformed_input");
		expect(answer.error.message).toBe("request body exceeds size limit");
		expect(pulled.bytes).toBeLessThanOrEqual(LIMIT + 16 * 1024);
		expect(server.claims.list()).toEqual([]);
	});

	it("refuses on the Content-Length header alone", async () => {
		// WHY: with the header the limit answers without reading. A string body carries no such
		// header inside the process, so the header is set by hand.
		const res = await server.adminFetch("/admin/api/claims", {
			method: "POST",
			headers: { ...json, "content-length": "131073" },
			body: "{}",
		});
		expect(res.status).toBe(413);
	});

	it("accepts a claim of exactly 131,072 bytes and refuses one byte more", async () => {
		// WHY: pins the number. A limit of 1 KiB would refuse real claims and no other case would notice.
		const atLimit = await server.adminFetch("/admin/api/claims", {
			method: "POST",
			headers: json,
			body: claimOfBytes(131072),
		});
		expect(atLimit.status).toBe(201);
		const above = await server.adminFetch("/admin/api/claims", {
			method: "POST",
			headers: json,
			body: claimOfBytes(131073),
		});
		expect(above.status).toBe(413);
		expect(server.claims.list()).toHaveLength(1);
	});

	it("limits the open completion route too", async () => {
		const { body, pulled } = upload(4 * LIMIT);
		const res = await server.rawFetch("/admin/api/subject/verify/complete", {
			method: "POST",
			body,
			duplex: "half",
		} as RequestInit);
		expect(res.status).toBe(413);
		expect(pulled.bytes).toBeLessThanOrEqual(LIMIT + 16 * 1024);
	});
});
