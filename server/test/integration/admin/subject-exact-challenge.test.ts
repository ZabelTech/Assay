// Completing a verification makes the address of that very challenge the subject. It is asked for
// one row among neighbours whose keys sort lower, sort higher and differ only in case. Keys are fixed,
// so that the result never depends on chance.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tableRows } from "../../helpers/schema.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const now = Date.now();
let server: TestServer;
beforeEach(async () => {
	server = await buildTestServer({ subjectVerified: false, now: () => now });
});
afterEach(() => server.close());

function addChallenge(challenge: string, email: string): void {
	server.db
		.prepare(
			"INSERT INTO subject_challenges (challenge, email, method, created_at) VALUES (?, ?, ?, ?)",
		)
		.run(challenge, email, "click_through_link", new Date(now).toISOString());
}

const byLink = (challenge: string) =>
	server.rawFetch("/verify/subject", {
		method: "POST",
		body: new URLSearchParams({ challenge }),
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

		expect(await subject()).toMatchObject({ email: "key_m.own@example.com", verified: true });
		expect(consumed()).toEqual(["key_m"]);
	});
});
