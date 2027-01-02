// One error model for the admin API. WHY: a client written against error.code and error.data.symbol
// must be able to tell its own mistake from a fault of the server, on every route, and a fault must
// never carry internal text. The other surfaces answer from the same table, each in its own shape.
import { HTTPException } from "hono/http-exception";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CairnError, ERROR_CODES, HTTP_STATUS } from "../../../src/domain/errors.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const JSON_HEADERS = { "content-type": "application/json" };
const post = (body: unknown): RequestInit => ({
	method: "POST",
	headers: JSON_HEADERS,
	body: JSON.stringify(body),
});

// The contract, written out: a change of a code or a status must be made here too, on purpose.
const CONTRACT = {
	token_invalid: [-32001, 401],
	token_expired: [-32002, 401],
	token_revoked: [-32003, 401],
	token_mismatch: [-32004, 400],
	claim_not_visible: [-32005, 404],
	claim_not_found: [-32006, 404],
	subject_unverified: [-32007, 403],
	malformed_input: [-32008, 400],
	rate_limited: [-32009, 429],
	unauthorized_admin: [-32010, 401],
	precondition_failed_verification: [-32011, 412],
	immutable_field: [-32012, 409],
	mail_unavailable: [-32013, 503],
	parse_error: [-32700, 400],
	invalid_request: [-32600, 400],
	method_not_found: [-32601, 404],
	internal_error: [-32603, 500],
} as const;
type ErrorSymbol = keyof typeof CONTRACT;

let server: TestServer;
beforeEach(async () => {
	server = await buildTestServer();
});
afterEach(() => {
	vi.restoreAllMocks();
	server.close();
});

// Other events may be logged too; only a fault says that the server is broken.
const faults = () =>
	server.logLines.filter((l) => l.event === "fault").map((l) => JSON.stringify(l));
const consoleSpies = () =>
	(["log", "info", "warn", "error"] as const).map((m) =>
		vi.spyOn(console, m).mockImplementation(() => {}),
	);

async function expectError(res: Response, symbol: ErrorSymbol) {
	const text = await res.text();
	expect(res.headers.get("content-type"), text).toContain("application/json");
	const body = JSON.parse(text) as {
		error: { code: number; message: string; data: { symbol: string; namespace?: string } };
	};
	expect(body.error.data.symbol, text).toBe(symbol);
	expect(body.error.code).toBe(CONTRACT[symbol][0]);
	// The spec asks for a namespace on codes that are not its own, and has none for its own.
	const own = body.error.code <= -32010 && body.error.code >= -32099;
	expect(body.error.data.namespace).toBe(own ? "assay" : undefined);
	expect(res.status).toBe(CONTRACT[symbol][1]);
	return text;
}

it("has one code and one status for every symbol, and no symbol without both", () => {
	expect(ERROR_CODES).toEqual(
		Object.fromEntries(Object.entries(CONTRACT).map(([k, v]) => [k, v[0]])),
	);
	expect(HTTP_STATUS).toEqual(
		Object.fromEntries(Object.entries(CONTRACT).map(([k, v]) => [k, v[1]])),
	);
});

it("uses the symbol as the text of an error that was thrown without one", () => {
	// WHY: an answer with an empty message tells the caller nothing.
	expect(new CairnError("claim_not_found").toRpcError()).toEqual({
		code: -32006,
		message: "claim_not_found",
		data: { symbol: "claim_not_found" },
	});
});

describe("the caller's mistakes answer 4xx with a symbol", () => {
	const cases: [string, () => Promise<Response>, ErrorSymbol][] = [
		[
			"no bearer",
			() => server.adminFetch("/admin/api/claims", { noAuth: true }),
			"unauthorized_admin",
		],
		[
			"a cursor that is not one",
			() => server.adminFetch("/admin/api/claims?cursor=garbage"),
			"malformed_input",
		],
		[
			"a limit that is not a whole number",
			() => server.adminFetch("/admin/api/claims?limit=1.5"),
			"malformed_input",
		],
		["a limit of zero", () => server.adminFetch("/admin/api/claims?limit=0"), "malformed_input"],
		[
			"a claim over the size limit",
			() =>
				server.adminFetch(
					"/admin/api/claims",
					post({ type: "skill", value: { name: "x".repeat(70_000) } }),
				),
			"malformed_input",
		],
		[
			"a claim of an unknown type",
			() => server.adminFetch("/admin/api/claims", post({ type: "nope", value: {} })),
			"malformed_input",
		],
		[
			"a claim that does not exist",
			() => server.adminFetch("/admin/api/claims/clm_none"),
			"claim_not_found",
		],
		[
			"an unknown verification method",
			() =>
				server.adminFetch("/admin/api/subject/verify/start", post({ method: "carrier_pigeon" })),
			"malformed_input",
		],
		[
			"a resend with nothing pending",
			() => server.adminFetch("/admin/api/subject/verify/resend", { method: "POST" }),
			"malformed_input",
		],
		[
			"a change of address without an address",
			() => server.adminFetch("/admin/api/subject/change-email", post({})),
			"malformed_input",
		],
		[
			"a solicitation without an endorser",
			() => server.adminFetch("/admin/api/endorsement/solicit", post({})),
			"malformed_input",
		],
		[
			"a reminder for an unknown solicitation",
			() => server.adminFetch("/admin/api/endorsement/sol_none/resolicit", { method: "POST" }),
			"claim_not_found",
		],
		[
			"a token with a past expiry",
			() => server.adminFetch("/admin/api/tokens", post({ expires_at: "2020-01-01T00:00:00Z" })),
			"malformed_input",
		],
	];
	it.each(cases)("%s", async (_name, send, symbol) => {
		await expectError(await send(), symbol);
		// A refusal is not a fault: no fault line is written.
		expect(faults()).toEqual([]);
	});

	// Every admin route behind the token that reads a body. `null` is valid JSON, so a handler that reads a field of it breaks.
	const bodyRoutes: [string, string][] = [
		["POST", "/admin/api/claims"],
		["PUT", "/admin/api/claims/:id"],
		["POST", "/admin/api/tokens"],
		["POST", "/admin/api/endorsement/solicit"],
		["POST", "/admin/api/subject/verify/start"],
		["POST", "/admin/api/subject/change-email"],
		["POST", "/admin/api/cv/compose"],
	];
	it("has admin refusal cases and routes that read JSON", () => {
		expect(cases.length).toBeGreaterThan(0);
		expect(bodyRoutes.length).toBeGreaterThan(0);
	});

	it.each(bodyRoutes)("%s %s refuses a body that is not a JSON object", async (method, path) => {
		const made = await server.adminFetch(
			"/admin/api/claims",
			post({ type: "skill", value: { name: "Go" } }),
		);
		const { claim } = (await made.json()) as { claim: { claim_id: string } };
		for (const body of ["null", "[]", '"text"', "{not json"]) {
			const res = await server.adminFetch(path.replace(":id", claim.claim_id), {
				method,
				headers: JSON_HEADERS,
				body,
			});
			await expectError(res, "malformed_input");
		}
		expect(faults()).toEqual([]);
	});

	it("refuses an update of a claim without a body", async () => {
		const made = await server.adminFetch(
			"/admin/api/claims",
			post({ type: "skill", value: { name: "Go" } }),
		);
		const { claim } = (await made.json()) as { claim: { claim_id: string } };
		await expectError(
			await server.adminFetch(`/admin/api/claims/${claim.claim_id}`, { method: "PUT" }),
			"malformed_input",
		);
		expect(faults()).toEqual([]);
	});

	it("does not remember a start that was refused", async () => {
		await server.adminFetch("/admin/api/subject/verify/start", post({ method: "carrier_pigeon" }));
		await expectError(
			await server.adminFetch("/admin/api/subject/verify/resend", { method: "POST" }),
			"malformed_input",
		);
		expect(server.outbox()).toHaveLength(0);
	});

	it("refuses a change before the subject is verified with 412", async () => {
		const fresh = await buildTestServer({ subjectVerified: false });
		try {
			await expectError(
				await fresh.adminFetch("/admin/api/tokens", post({})),
				"precondition_failed_verification",
			);
			expect(fresh.logLines.filter((l) => l.event === "fault")).toEqual([]);
		} finally {
			fresh.close();
		}
	});
});

// A wrong address is the caller's mistake too. WHY: a client reads the answer of the surface it talks to,
// so a mistyped path must not be the one answer that it cannot parse.
describe("an unknown path answers 404 in the shape of its surface", () => {
	const noSuchPath = {
		code: -32006,
		message: "no such path",
		data: { symbol: "claim_not_found" },
	};
	afterEach(() => expect(faults()).toEqual([]));

	it("as JSON-RPC under /mcp", async () => {
		const res = await server.rawFetch(
			"/mcp/none",
			post({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
		);
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ jsonrpc: "2.0", id: null, error: noSuchPath });
	});

	it("as an error object under /admin/api/", async () => {
		const res = await server.adminFetch("/admin/api/none");
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: noSuchPath });
	});

	it("as a sentence under /api/", async () => {
		const res = await server.rawFetch("/api/none");
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: "no such path" });
	});

	it("as plain text everywhere else", async () => {
		const res = await server.rawFetch("/none");
		expect(res.status).toBe(404);
		expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
	});
});

// The faults are thrown by routes that only this test adds, so that no change of a real route touches this file.
// Routes can be added until the first request.
describe("a fault of the server", () => {
	it("answers 500 internal_error without the fault's text, and logs it once without the address", async () => {
		const spies = consoleSpies();
		server.app.post("/admin/api/fault-of-this-test", () => {
			throw new Error("connect ECONNREFUSED 10.0.0.5:587");
		});
		const res = await server.adminFetch(
			"/admin/api/fault-of-this-test?secret=in-the-query",
			post({}),
		);
		const text = await expectError(res, "internal_error");
		expect(text).not.toContain("ECONNREFUSED");
		expect(faults()).toHaveLength(1);
		expect(JSON.parse(faults()[0]!)).toMatchObject({
			method: "POST",
			route: "/admin/api/fault-of-this-test",
		});
		expect(faults()[0]).toContain("ECONNREFUSED");
		expect(faults()[0]).not.toContain("in-the-query");
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
	});

	it("keeps the token out of the log when the fault happens on the path form of the MCP address", async () => {
		const spies = consoleSpies();
		const { token } = server.issueToken();
		vi.spyOn(server.tokens, "check").mockImplementation(() => {
			throw new Error("SQLITE_FULL: database or disk is full");
		});
		const res = await server.request({ method: "tools/list", token, tokenForm: "path" });
		expect(res.status).toBe(500);
		expect(res.body).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32603 } });
		expect(JSON.stringify(res.body)).not.toContain("SQLITE");
		expect(faults()).toHaveLength(1);
		expect(JSON.stringify(server.logLines)).not.toContain(token);
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
	});

	it("is not claimed for a refusal that the framework throws, such as a body limit", async () => {
		server.app.post("/admin/api/thrown-by-the-framework", () => {
			throw new HTTPException(413, { res: new Response("Payload Too Large", { status: 413 }) });
		});
		const res = await server.adminFetch("/admin/api/thrown-by-the-framework", { method: "POST" });
		expect(res.status).toBe(413);
		expect(faults()).toEqual([]);
	});

	it("gives the public page a sentence, because its script shows error as text", async () => {
		server.app.get("/api/fault-of-this-test", () => {
			throw new Error("SQLITE_BUSY");
		});
		const res = await server.rawFetch("/api/fault-of-this-test");
		expect(res.status).toBe(500);
		const body = (await res.json()) as { error: unknown };
		expect(typeof body.error).toBe("string");
		expect(body.error).not.toContain("SQLITE");
		expect(faults()).toHaveLength(1);
	});
});
