// MCP read surfaces against every visibility level, including one the code does not know.
// WHY: the allow-list for MCP is the reason a candidate can store confidential and private claims on a
// server that answers strangers. Each surface must return exactly the allowed ids, not merely "not the
// private one".
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Claim } from "../../../src/domain/types.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

function claim(n: number, visibility: string): Claim {
	return {
		claim_id: `clm_${n}_${visibility.toLowerCase()}`,
		subject: "alice@example.com",
		type: "narrative",
		value: { text: `Quillmoor entry ${n}` },
		attestation: { level: "self_attested" },
		visibility: visibility as Claim["visibility"],
		...(visibility === "confidential" ? { disclosure: "Something general" } : {}),
		created_at: `2024-01-0${n}T00:00:00.000Z`,
		updated_at: `2024-01-0${n}T00:00:00.000Z`,
	};
}
// Hidden rows sit between the visible ones, so a page that counted hidden rows would come back short.
const rows = [
	claim(1, "confidential"),
	claim(2, "public"),
	claim(3, "Private"),
	claim(4, "permissioned"),
	claim(5, "private"),
	claim(6, "public"),
];
const PUBLIC = ["clm_2_public", "clm_6_public"];
const WITH_TOKEN = ["clm_2_public", "clm_4_permissioned", "clm_6_public"];

describe("MCP and visibility levels", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({ claims: [] });
		// Written with SQL: the write path refuses a level it does not know, and so does the table.
		server.db.pragma("ignore_check_constraints = ON");
		const insert = server.db.prepare(
			"INSERT INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body) VALUES (?, ?, ?, ?, ?, ?, ?)",
		);
		for (const c of rows)
			insert.run(
				c.claim_id,
				c.subject,
				c.type,
				c.visibility,
				c.created_at,
				c.updated_at,
				JSON.stringify(c),
			);
	});
	afterEach(() => server.close());

	const call = (name: string, args: unknown, token?: string) =>
		server.request({ method: "tools/call", params: { name, arguments: args }, token });

	it("list_claims returns exactly the allowed ids, page by page", async () => {
		for (const [token, allowed] of [
			[undefined, PUBLIC],
			[server.issueToken().token, WITH_TOKEN],
		] as const) {
			const all = await call("list_claims", {}, token);
			expect(all.body.result.claims.map((c: Claim) => c.claim_id)).toEqual(allowed);
			const paged: string[] = [];
			let cursor: string | undefined;
			do {
				const page = (await call("list_claims", { limit: 1, cursor }, token)).body.result;
				paged.push(...page.claims.map((c: Claim) => c.claim_id));
				cursor = page.next_cursor;
			} while (cursor);
			expect(paged).toEqual(allowed);
		}
	});

	it("get_claim and query_career never return a level outside the allow-list", async () => {
		for (const [token, allowed] of [
			[undefined, PUBLIC],
			[server.issueToken().token, WITH_TOKEN],
		] as const) {
			for (const c of rows) {
				const got = await call("get_claim", { claim_id: c.claim_id }, token);
				expect(
					got.body.result !== undefined,
					`${c.claim_id} ${token ? "with" : "without"} token`,
				).toBe(allowed.includes(c.claim_id));
			}
			const answer = JSON.stringify(
				(await call("query_career", { information_needed: "Quillmoor entry" }, token)).body,
			);
			for (const c of rows)
				expect(answer.includes(c.claim_id), c.claim_id).toBe(allowed.includes(c.claim_id));
		}
	});

	it("serves the identity resource only from a claim the caller may read", async () => {
		// WHY: the identity claim is a claim like any other. A hidden one must not put the name on the wire.
		for (const level of ["public", "permissioned", "confidential", "private", "Private"]) {
			server.db.prepare("DELETE FROM claims").run();
			const identity = {
				...claim(7, level),
				type: "identity",
				value: { name: "Quillmoor Person" },
			};
			server.db
				.prepare(
					"INSERT INTO claims (claim_id, subject, type, visibility, created_at, updated_at, body) VALUES (?, ?, ?, ?, ?, ?, ?)",
				)
				.run(
					identity.claim_id,
					identity.subject,
					identity.type,
					identity.visibility,
					identity.created_at,
					identity.updated_at,
					JSON.stringify(identity),
				);
			for (const token of [undefined, server.issueToken().token]) {
				const res = await server.request({
					method: "resources/read",
					params: { uri: "cairn://identity" },
					token,
				});
				const allowed = level === "public" || (level === "permissioned" && token !== undefined);
				expect(
					JSON.stringify(res.body).includes("Quillmoor Person"),
					`${level} ${token ? "with" : "without"} token`,
				).toBe(allowed);
			}
		}
	});
});
