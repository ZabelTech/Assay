// One source for the subject. WHY: after the candidate changes the address, no answer of the server
// may still carry the old one. The SUBJECT setting names the subject of a new database and nothing
// after that; a restart with the old setting must not bring the old address back.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/index.js";
import { loadConfig } from "../../src/config.js";
import { openDatabase } from "../../src/storage/db.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";

const OLD = "alice@example.com";
const NEW = "alice@new.example";
const JSON_HEADERS = { "content-type": "application/json" };

let server: TestServer | undefined;
let dir: string | undefined;
afterEach(() => {
	server?.close();
	server = undefined;
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});

async function changeAddress(s: TestServer): Promise<void> {
	await s.adminFetch("/admin/api/subject/change-email", {
		method: "POST",
		headers: JSON_HEADERS,
		body: JSON.stringify({ new_email: NEW }),
	});
	const challenge = /challenge=([A-Za-z0-9_-]+)/.exec(s.outbox().at(-1)!.body)![1];
	const done = await s.rawFetch(`/admin/api/subject/verify/complete?challenge=${challenge}`);
	expect(done.status).toBe(200);
}

async function addSkill(s: TestServer) {
	const res = await s.adminFetch("/admin/api/claims", {
		method: "POST",
		headers: JSON_HEADERS,
		body: JSON.stringify({ type: "skill", value: { name: "TypeScript" }, visibility: "public" }),
	});
	expect(res.status).toBe(201);
}

describe("after the candidate changes the address", () => {
	it("a restart with the old SUBJECT setting keeps the new address everywhere", async () => {
		dir = mkdtempSync(join(tmpdir(), "subject-"));
		const env = { DB_PATH: join(dir, "t.db"), SUBJECT: OLD };
		const first = await buildTestServer({ env });
		await addSkill(first);
		await changeAddress(first);
		first.close();

		server = await buildTestServer({ env });
		expect(server.subject).toBe(NEW);
		const who = (await (await server.adminFetch("/admin/api/whoami")).json()) as {
			subject: string;
			verified: boolean;
		};
		expect(who).toEqual({ subject: NEW, verified: true });
		const claims = server.claims.list();
		expect(claims).toHaveLength(1);
		expect(claims[0]!.subject).toBe(NEW);
	});
});

// A failing command throws what it printed. That holds whether the command throws itself or prints and exits.
function cli(db: Database, subject: string | undefined, ...argv: string[]) {
	const out: string[] = [];
	const io = {
		stdout: (l: string) => out.push(l),
		stderr: (l: string) => out.push(l),
		exit: (): never => {
			throw new Error(out.join("\n"));
		},
	};
	runCli(argv, { db, config: loadConfig(subject ? { SUBJECT: subject } : {}), io });
}

describe("the command line", () => {
	it("a command that only reads does not create a subject", () => {
		const db = openDatabase(":memory:");
		cli(db, OLD, "ban", "list");
		cli(db, OLD, "claim", "list");
		expect(db.prepare("SELECT COUNT(*) AS n FROM subjects").get()).toEqual({ n: 0 });
		db.close();
	});

	it("claim add fails with a clear message when no subject is known", () => {
		const db = openDatabase(":memory:");
		dir = mkdtempSync(join(tmpdir(), "subject-"));
		const file = join(dir, "c.json");
		writeFileSync(
			file,
			JSON.stringify({ type: "skill", value: { name: "Go" }, visibility: "public" }),
		);
		expect(() => cli(db, undefined, "claim", "add", file)).toThrow(/no subject is set/);
		expect(db.prepare("SELECT COUNT(*) AS n FROM claims").get()).toEqual({ n: 0 });
		db.close();
	});
});
