// The claim and ban commands the career-intake skill and the operator drive.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../../src/cli/index.js";
import { loadConfig } from "../../../src/config.js";
import { normalizeIp } from "../../../src/mcp/client_ip.js";
import { ClaimsRepo } from "../../../src/storage/claims.repo.js";
import { openDatabase } from "../../../src/storage/db.js";
import { IpGuardRepo } from "../../../src/storage/ip_guard.repo.js";

const dir = mkdtempSync(join(tmpdir(), "assay-cli-"));
let db: Database;
beforeEach(() => {
	db = openDatabase(":memory:");
});

function cli(...argv: string[]): string[] {
	const out: string[] = [];
	runCli(argv, {
		db,
		config: loadConfig({ SUBJECT: "alice@example.com" }),
		io: {
			stdout: (l) => out.push(l),
			stderr: (l) => out.push(l),
			exit: () => {
				throw new Error(out.join("\n"));
			},
		},
	});
	return out;
}

function file(content: unknown): string {
	const path = join(dir, `${Math.random()}.json`);
	writeFileSync(path, JSON.stringify(content));
	return path;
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
		expect(() => add(confidential)).toThrow(/disclosure/);
		expect(() =>
			add({ ...confidential, disclosure: "Built the risk reporting platform for a client" }),
		).toThrow(/repeats the confidential text/);
		add({
			...confidential,
			disclosure: "Has set up a critical internal system from the ground up",
		});
		expect(new ClaimsRepo(db).list()).toHaveLength(1);
	});

	it("applies the same rule when an update makes a claim confidential", () => {
		const id = add({ type: "narrative", value: secret, visibility: "public" });
		expect(() => cli("claim", "update", id, file({ visibility: "confidential" }))).toThrow(
			/disclosure/,
		);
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
		db = openDatabase(":memory:");
		expect(() =>
			cli("claim", "import", file([claim, { ...claim, claim_id: "x", visibility: "secret" }])),
		).toThrow();
		expect(new ClaimsRepo(db).list()).toHaveLength(0);
	});

	it("fails on unknown ids instead of reporting success", () => {
		expect(() => cli("claim", "remove", "clm_nope")).toThrow(/not found/);
		expect(() => cli("claim", "update", "clm_nope", file({ visibility: "public" }))).toThrow(
			/not found/,
		);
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
			new IpGuardRepo(db, loadConfig({}).ipLimits).activeBan(normalizeIp("2001:db8::1234")),
		).toBeDefined();
		cli("ban", "remove", "2001:db8::/64");
		expect(cli("ban", "list")).toEqual([]);
	});

	it("refuses what is not an address or a /64", () => {
		for (const input of ["1.2.3.4.5", "1.2.3.4/64", "2001:db8::/48", "example.com"]) {
			expect(() => cli("ban", "add", input), input).toThrow(/not an IP address/);
		}
		expect(cli("ban", "list")).toEqual([]);
	});
});
