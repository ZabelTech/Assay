import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../../src/config.js";
import { AdminAuditRepo } from "../../../src/storage/admin_audit.repo.js";
import { AdminTokensRepo, adminTokenId } from "../../../src/storage/admin_tokens.repo.js";
import { openDatabase } from "../../../src/storage/db.js";
import { callCli } from "../../helpers/cli.js";
import { tableRows } from "../../helpers/schema.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const DAY_MS = 86_400_000;
const now = Date.now();
const EXPIRY = new Date(now + 90 * DAY_MS).toISOString();
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const refuseAudit =
	"CREATE TRIGGER audit_fails BEFORE INSERT ON admin_audit BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END";

function issued({ code, stdout, stderr }: ReturnType<typeof callCli>): string {
	expect(code, stderr.join("\n")).toBe(0);
	const lines = stdout.filter((line) => line.startsWith("admin_token: "));
	expect(lines).toHaveLength(1);
	const token = lines[0]!.slice("admin_token: ".length);
	expect(token).toMatch(/^[\w-]{22}$/);
	expect(stdout.join("\n").split(token)).toHaveLength(2);
	expect(stderr.join("\n")).not.toContain(token);
	return token;
}

describe("admin tokens on a running server", () => {
	let s: TestServer;
	beforeEach(async () => {
		s = await buildTestServer({ now: () => now });
	});
	afterEach(() => s.close());

	const cli = (verb: string, at = now) => callCli(["admin", verb], { db: s.db, now: () => at });
	const whoami = async (token: string) =>
		s.adminFetch("/admin/api/whoami", { headers: { authorization: `Bearer ${token}` } });

	it("rotates and revokes live credentials with one audit row per change", async () => {
		expect((await whoami(s.adminToken)).status).toBe(200);
		const second = s.adminTokens.issue(now).token;
		const rotated = cli("rotate");
		const next = issued(rotated);
		const id = adminTokenId(next);
		expect(rotated.stdout).toContain(`token_id: ${id}`);
		expect(rotated.stdout).toContain(`expires_at: ${EXPIRY}`);
		expect(rotated.stdout).toContain("revoked: 2");
		expect((await whoami(s.adminToken)).status).toBe(401);
		expect((await whoami(second)).status).toBe(401);
		expect((await whoami(next)).status).toBe(200);

		const revoked = cli("revoke");
		expect(revoked).toEqual({ code: 0, stdout: ["revoked: 1"], stderr: [] });
		expect((await whoami(next)).status).toBe(401);
		const audit = s.adminAudit.list();
		expect(audit.map(({ timestamp, ...row }) => row)).toEqual([
			{ action: "admin_token.rotate", target: id, details: { via: "cli", revoked: 2 } },
			{ action: "admin_token.revoke", details: { via: "cli", revoked: 1 } },
		]);
		for (const token of [s.adminToken, second, next]) {
			expect(JSON.stringify(audit)).not.toContain(token);
			expect(JSON.stringify(audit)).not.toContain(hash(token));
		}
		expect(cli("revoke").stdout).toEqual(["revoked: 0"]);
	});

	it("issues a token using the command clock, so an older credential is expired over HTTP", async () => {
		const result = cli("rotate", now - 91 * DAY_MS);
		const token = issued(result);
		const r = await whoami(token);
		expect(r.status).toBe(401);
		expect(JSON.stringify(await r.json())).toContain("admin token expired");
	});

	it("lists only the token id, dates, and state", () => {
		const expired = s.adminTokens.issue(now - 91 * DAY_MS).token;
		const revoked = s.adminTokens.issue(now - DAY_MS).token;
		s.db.prepare("UPDATE admin_tokens SET revoked = 1 WHERE token_hash = ?").run(hash(revoked));
		const r = cli("list");
		expect(r.code).toBe(0);
		expect(r.stderr).toEqual([]);
		expect(r.stdout).toHaveLength(3);
		expect(r.stdout.map((line) => JSON.parse(line))).toEqual(s.adminTokens.list(now));
		expect(r.stdout.map((line) => JSON.parse(line).state)).toEqual([
			"expired",
			"revoked",
			"active",
		]);
		for (const token of [s.adminToken, expired, revoked]) {
			expect(r.stdout.join("\n")).not.toContain(token);
			expect(r.stdout.join("\n")).not.toContain(hash(token));
		}
		expect(s.adminAudit.list()).toEqual([]);
	});

	it.each(["rotate", "revoke"])(
		"rolls back %s when the audit insert is refused, leaving the existing token valid",
		async (verb) => {
			s.db.exec(refuseAudit);
			const before = tableRows(s.db);
			expect(cli(verb)).toEqual({ code: 1, stdout: [], stderr: ["audit unavailable"] });
			expect(tableRows(s.db)).toEqual(before);
			expect((await whoami(s.adminToken)).status).toBe(200);
		},
	);
});

describe("bootstrap on a database with no seeded subject", () => {
	const config = loadConfig({ DB_PATH: ":memory:" });

	it("records the first issuance and refuses a second bootstrap before setting its subject", () => {
		const db = openDatabase(":memory:");
		try {
			const cli = (args: string[]) =>
				callCli(["admin", "bootstrap", ...args], { db, config, now: () => now });
			const first = cli([]);
			const token = issued(first);
			expect(first.stdout).toContain(`expires_at: ${EXPIRY}`);
			const audit = new AdminAuditRepo(db).list();
			expect(audit.map(({ timestamp, ...row }) => row)).toEqual([
				{ action: "admin_token.bootstrap", target: adminTokenId(token), details: { via: "cli" } },
			]);
			expect(JSON.stringify(audit)).not.toContain(token);
			expect(JSON.stringify(audit)).not.toContain(hash(token));

			const before = tableRows(db);
			const second = cli(["--subject", "operator@example.com"]);
			expect(second.code).toBe(1);
			expect(second.stderr).toHaveLength(1);
			expect(second.stderr[0]).toContain("cairn admin rotate");
			expect(second.stdout).toEqual([]);
			expect(new AdminTokensRepo(db).list(now)).toMatchObject([{ state: "active" }]);
			expect(db.prepare("SELECT * FROM subjects").all()).toEqual([]);
			expect(tableRows(db)).toEqual(before);

			// Rollback alone is insufficient: the active-token check must precede any subject write.
			db.exec(
				"CREATE TRIGGER seed_fails BEFORE INSERT ON subjects BEGIN SELECT RAISE(ABORT, 'unexpected subject write'); END",
			);
			expect(cli(["--subject", "operator@example.com"])).toEqual(second);
		} finally {
			db.close();
		}
	});

	it("can issue after the last token expired", () => {
		const db = openDatabase(":memory:");
		try {
			new AdminTokensRepo(db).issue(now - 91 * DAY_MS);
			issued(callCli(["admin", "bootstrap"], { db, config, now: () => now }));
			expect(new AdminTokensRepo(db).list(now).map((entry) => entry.state)).toEqual([
				"expired",
				"active",
			]);
		} finally {
			db.close();
		}
	});

	it("rolls back the subject seed and issuance on audit failure", () => {
		const db = openDatabase(":memory:");
		try {
			db.exec(refuseAudit);
			const before = tableRows(db);
			const r = callCli(["admin", "bootstrap", "--subject", "operator@example.com"], {
				db,
				config,
			});
			expect(r).toEqual({ code: 1, stdout: [], stderr: ["audit unavailable"] });
			expect(tableRows(db)).toEqual(before);
		} finally {
			db.close();
		}
	});
});
