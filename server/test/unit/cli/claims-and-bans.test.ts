// The claim and ban commands the career-intake skill and the operator drive.
import type { Database } from "better-sqlite3";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../../src/config.js";
import { normalizeIp } from "../../../src/mcp/client_ip.js";
import { ClaimsRepo } from "../../../src/storage/claims.repo.js";
import { openDatabase } from "../../../src/storage/db.js";
import { IpGuardRepo } from "../../../src/storage/ip_guard.repo.js";

import { CLI_NOW, callCli, cliFiles } from "../../helpers/cli.js";

const { cleanup, file } = cliFiles();
afterAll(cleanup);
let db: Database;
beforeEach(() => {
	db = openDatabase(":memory:");
});
afterEach(() => db.close());

function cli(...argv: string[]): string[] {
	const r = callCli(argv, { db });
	expect(r.code, r.stderr.join("\n")).toBe(0);
	return r.stdout;
}

function refused(argv: string[], reason: RegExp): void {
	const r = callCli(argv, { db });
	expect(r.code).toBe(1);
	expect(r.stdout).toEqual([]);
	expect(r.stderr[0]).toMatch(reason);
}

const add = (claim: unknown) => cli("claim", "add", file(claim))[0]!.replace("added ", "");
const secret = { text: "Built the risk reporting platform for Globex from scratch" };

describe("cairn claim", () => {
	it("adds a claim from type, value and visibility alone", () => {
		const id = add({ type: "skill", value: { name: "Haskell" }, visibility: "public" });
		const claim = new ClaimsRepo(db).get(id)!;
		expect(claim.subject).toBe("alice@example.com");
		expect(claim.attestation).toEqual({ level: "self_attested" });
	});

	it("takes a confidential claim only with a disclosure that does not repeat it", () => {
		// WHY: the disclosure is what recruiters may read, so it is the one place a secret could slip out.
		const confidential = { type: "narrative", value: secret, visibility: "confidential" };
		refused(["claim", "add", file(confidential)], /disclosure/);
		refused(
			[
				"claim",
				"add",
				file({ ...confidential, disclosure: "Built the risk reporting platform for a client" }),
			],
			/repeats the confidential text/,
		);
		add({
			...confidential,
			disclosure: "Has set up a critical internal system from the ground up",
		});
		expect(new ClaimsRepo(db).list()).toHaveLength(1);
	});

	it("applies the same rule when an update makes a claim confidential", () => {
		const id = add({ type: "narrative", value: secret, visibility: "public" });
		refused(["claim", "update", id, file({ visibility: "confidential" })], /disclosure/);
		expect(new ClaimsRepo(db).get(id)!.visibility).toBe("public");
		cli(
			"claim",
			"update",
			id,
			file({ visibility: "confidential", disclosure: "A critical system" }),
		);
		expect(new ClaimsRepo(db).get(id)!.visibility).toBe("confidential");
	});

	it("moves claims to another server and names the ones only that server has", () => {
		const id = add({ type: "skill", value: { name: "Haskell" }, visibility: "public" });
		const exported = file(JSON.parse(cli("claim", "export").join("\n")));

		db.close();
		db = openDatabase(":memory:");
		const old = add({ type: "skill", value: { name: "COBOL" }, visibility: "public" });
		const out = cli("claim", "import", exported).join("\n");
		expect(new ClaimsRepo(db).get(id)).toBeDefined();
		expect(out).toContain(`still here: ${old}`);
	});

	it("imports all or nothing", () => {
		const good = { type: "skill", value: { name: "Go" }, visibility: "public" };
		add(good);
		const [claim] = JSON.parse(cli("claim", "export").join("\n"));
		db.close();
		db = openDatabase(":memory:");
		refused(
			["claim", "import", file([claim, { ...claim, claim_id: "x", visibility: "secret" }])],
			/visibility/,
		);
		expect(new ClaimsRepo(db).list()).toHaveLength(0);
	});

	it("fails on unknown ids instead of reporting success", () => {
		refused(["claim", "remove", "clm_nope"], /not found/);
		refused(["claim", "update", "clm_nope", file({ visibility: "public" })], /not found/);
	});
});

describe("cairn ban", () => {
	it("bans, lists and unbans, using the same IPv6 network the server sees", () => {
		cli("ban", "add", "2a01:4f8:1:2::9", "--hours", "2");
		const [line] = cli("ban", "list");
		expect(line).toContain("2a01:4f8:1:2::/64");
		cli("ban", "remove", line!.split("\t")[0]!);
		expect(cli("ban", "list")).toEqual([]);
	});

	it("bans the network the server sees, however it is spelled", () => {
		// WHY: a key the server never looks up is a ban that reports success and blocks nobody.
		cli("ban", "add", "2001:DB8::/64");
		expect(
			new IpGuardRepo(db, loadConfig({}).ipLimits).activeBan(
				normalizeIp("2001:db8::1234"),
				CLI_NOW,
			),
		).toBeDefined();
		cli("ban", "remove", "2001:db8::/64");
		expect(cli("ban", "list")).toEqual([]);
	});

	it("refuses durations that are not positive whole hours with a valid expiry", () => {
		for (const hours of ["0", "1.5", "9".repeat(50)]) {
			refused(["ban", "add", "203.0.113.7", `--hours=${hours}`], /--hours must be/);
		}
		expect(cli("ban", "list")).toEqual([]);
	});

	it("refuses to remove a ban that does not exist", () => {
		refused(["ban", "remove", "203.0.113.7"], /203.0.113.7 is not banned/);
	});

	it("refuses what is not an address or a /64", () => {
		for (const input of ["1.2.3.4.5", "1.2.3.4/64", "2001:db8::/48", "example.com"]) {
			refused(["ban", "add", input], /not an IP address/);
		}
		expect(cli("ban", "list")).toEqual([]);
	});
});
