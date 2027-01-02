// Completing a verification makes the address of that very challenge the subject. Both ways of
// completing it, by link and by code, are asked for one row among neighbours whose keys sort lower,
// sort higher and differ only in case. Keys are fixed, so that the result never depends on chance.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tableRows } from "../../helpers/schema.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

let server: TestServer;
beforeEach(async () => {
	server = await buildTestServer({ subjectVerified: false });
});
afterEach(() => server.close());

function addChallenge(challenge: string, email: string, code: string | null = null): void {
	server.db
		.prepare(
			"INSERT INTO subject_challenges (challenge, email, method, code, created_at) VALUES (?, ?, ?, ?, ?)",
		)
		.run(
			challenge,
			email,
			code === null ? "click_through_link" : "code_return",
			code,
			"2030-01-01T00:00:00.000Z",
		);
}

const byLink = (challenge: string) =>
	server.rawFetch(`/admin/api/subject/verify/complete?challenge=${encodeURIComponent(challenge)}`);

const byCode = (email: string, code: string) =>
	server.rawFetch("/admin/api/subject/verify/complete", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ email, code }),
	});

const subject = async () =>
	(await server.adminFetch("/admin/api/subject")).json() as Promise<{
		email: string;
		verified: boolean;
	}>;

const consumed = () =>
	(tableRows(server.db).subject_challenges as { challenge: string; consumed: number }[])
		.filter((row) => row.consumed === 1)
		.map((row) => row.challenge);

async function expectNothing(asks: (() => Response | Promise<Response>)[]): Promise<void> {
	const before = tableRows(server.db);
	for (const ask of asks) expect((await ask()).status).toBe(400);
	expect(tableRows(server.db)).toEqual(before);
}

describe("completing a verification by link", () => {
	it("makes the address of that challenge the subject, and no other", async () => {
		// The other spelling comes first: a search that ignores case would meet it first.
		for (const key of ["KEY_M", "key_a", "key_z", "key_m"]) {
			addChallenge(key, `${key.toLowerCase()}.${key === "KEY_M" ? "cased" : "own"}@example.com`);
		}
		await expectNothing(["%", "key_n", "Key_M"].map((key) => () => byLink(key)));

		expect((await byLink("key_m")).status).toBe(200);

		expect(await subject()).toEqual({ email: "key_m.own@example.com", verified: true });
		expect(consumed()).toEqual(["key_m"]);
	});
});

describe("completing a verification by code", () => {
	const EMAIL = "mid@example.com";

	it("makes the address that was given the subject, and no other with the same code", async () => {
		// The newest challenge is taken first, so the neighbours are newer than the one asked for.
		addChallenge("asked", EMAIL, "CODE");
		for (const email of ["MID@example.com", "abc@example.com", "zed@example.com"]) {
			addChallenge(`for ${email}`, email, "CODE");
		}
		await expectNothing(
			["%", "nil@example.com", "Mid@example.com"].map((email) => () => byCode(email, "CODE")),
		);

		expect((await byCode(EMAIL, "CODE")).status).toBe(200);

		expect(await subject()).toEqual({ email: EMAIL, verified: true });
		expect(consumed()).toEqual(["asked"]);
	});

	it("uses up the challenge of the code that was given, and no other of that address", async () => {
		addChallenge("asked", EMAIL, "key_m");
		for (const code of ["KEY_M", "key_a", "key_z"]) addChallenge(`with ${code}`, EMAIL, code);
		await expectNothing(["%", "key_n", "Key_M"].map((code) => () => byCode(EMAIL, code)));

		expect((await byCode(EMAIL, "key_m")).status).toBe(200);

		expect(await subject()).toEqual({ email: EMAIL, verified: true });
		expect(consumed()).toEqual(["asked"]);
	});
});
