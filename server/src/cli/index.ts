// Minimal admin CLI. `cairn token issue|revoke`, `cairn claim add`, `cairn subject verify`,
// `cairn admin bootstrap`, plus claim list/update/remove/export/import and IP bans. Talks to the same SQLite file the server uses. Out-of-protocol.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIP, isIPv6 } from "node:net";
import type { Database } from "better-sqlite3";
import { type Config, ConfigError, databaseError, loadConfig } from "../config.js";
import type { Claim } from "../domain/types.js";
import { parseClaim } from "../domain/validators.js";
import { wordRuns } from "../match/disclosure.js";
import { normalizeIp } from "../mcp/client_ip.js";
import { AdminTokensRepo } from "../storage/admin_tokens.repo.js";
import { ClaimsRepo } from "../storage/claims.repo.js";
import { openDatabase } from "../storage/db.js";
import { IpGuardRepo } from "../storage/ip_guard.repo.js";
import { SubjectRepo } from "../storage/subject.repo.js";
import { TokensRepo } from "../storage/tokens.repo.js";

export interface CliIO {
	stdout(line: string): void;
	stderr(line: string): void;
	exit(code: number): never;
}

const defaultIO: CliIO = {
	stdout(line) {
		process.stdout.write(`${line}\n`);
	},
	stderr(line) {
		console.error(line);
	},
	exit(code) {
		process.exit(code);
	},
};

export interface CliDeps {
	db: Database;
	config: Config;
	io: CliIO;
}

// How long `ban add` bans when --hours is left out.
const MANUAL_BAN_HOURS = 24;

function openConfigured(path: string): Database {
	try {
		return openDatabase(path);
	} catch (err) {
		throw databaseError(path, err);
	}
}

export function runCli(argv: string[], depsIn?: Partial<CliDeps>): void {
	const io: CliIO = depsIn?.io ?? defaultIO;
	let config: Config;
	let db: Database;
	try {
		config = depsIn?.config ?? loadConfig();
		db = depsIn?.db ?? openConfigured(config.dbPath);
	} catch (err) {
		if (!(err instanceof ConfigError)) throw err;
		for (const problem of err.problems) io.stderr(`Configuration error: ${problem}`);
		io.exit(1);
	}

	const claims = new ClaimsRepo(db);
	const tokens = new TokensRepo(db);
	const subjects = new SubjectRepo(db);
	const adminTokens = new AdminTokensRepo(db);
	const bans = new IpGuardRepo(db, config.ipLimits);

	function fail(message: string): never {
		io.stderr(message);
		return io.exit(1);
	}

	// An address or an IPv6 /64, in any spelling → the key the server looks bans up by.
	function banKey(input: string): string {
		const address = input.trim().replace(/\/64$/, "");
		const valid = address === input.trim() ? isIP(address) : isIPv6(address);
		if (!valid) fail(`not an IP address or IPv6 /64 network: ${input}`);
		return normalizeIp(address);
	}

	const [verb, noun, ...rest] = argv;

	function usage(): never {
		io.stderr(`usage:
  cairn token issue [--days N] [--audience HINT] [--purpose TEXT]
  cairn token revoke <token_id>
  cairn claim add <claim.json | ->            { type, value, visibility, evidence?, disclosure? }
  cairn claim update <claim_id> <patch.json | ->  any of the same fields except type
  cairn claim remove <claim_id>
  cairn claim list                           one JSON claim per line
  cairn claim export                         all claims as one JSON array
  cairn claim import <claims.json | ->       insert or update by claim_id
  cairn subject verify <email>
  cairn admin bootstrap [--subject <email>]
  cairn ban list | add <ip> [--hours N] | remove <ip>
visibility: public | permissioned | confidential (needs a disclosure) | private
"-" reads from stdin`);
		io.exit(1);
		throw new Error("unreachable"); // TS control-flow guard; io.exit is `never` but TS doesn't widen via method call.
	}

	if (verb === "token" && noun === "issue") {
		const args = parseArgs(rest);
		const days = Number(args.days ?? "90");
		const { token, token_id } = tokens.issue({
			expires_at: new Date(Date.now() + days * 86400000).toISOString(),
			audience_hint: args.audience,
			purpose: args.purpose,
		});
		io.stdout(`token_id: ${token_id}`);
		io.stdout(`url: ${config.operatorUrl}/mcp?t=${token}`);
	} else if (verb === "token" && noun === "revoke") {
		if (!rest[0]) usage();
		tokens.revoke(rest[0]);
		io.stdout(`revoked ${rest[0]}`);
	} else if (verb === "claim" && noun === "add") {
		if (!rest[0]) usage();
		// The only command that takes the subject from the setting. One that only reads creates none.
		if (config.subject) subjects.seedSubject(config.subject);
		const now = new Date().toISOString();
		const parsed = parseOwnClaim({
			claim_id: `clm_${randomBytes(8).toString("hex")}`,
			subject: subjects.currentSubject(),
			attestation: { level: "self_attested" },
			created_at: now,
			updated_at: now,
			...readJson(rest[0]),
		});
		claims.insert(parsed);
		io.stdout(`added ${parsed.claim_id}`);
	} else if (verb === "claim" && noun === "update") {
		const [id, file] = rest;
		if (!id || !file) usage();
		const existing = claims.get(id) ?? fail(`claim ${id} not found`);
		const { value, visibility, evidence, disclosure } = readJson(file);
		if (value && existing.attestation.level === "email_attested") {
			fail(
				"the value of an email_attested claim is what the endorser confirmed; it cannot be edited",
			);
		}
		const patch = Object.entries({ value, visibility, evidence, disclosure }).filter(
			([, v]) => v !== undefined,
		);
		if (patch.length === 0) fail("nothing to update");
		claims.insert(
			parseOwnClaim({
				...existing,
				...Object.fromEntries(patch),
				updated_at: new Date().toISOString(),
			}),
		);
		io.stdout(`updated ${id}`);
	} else if (verb === "claim" && noun === "remove") {
		if (!rest[0]) usage();
		if (!claims.delete(rest[0])) fail(`claim ${rest[0]} not found`);
		io.stdout(`removed ${rest[0]}`);
	} else if (verb === "claim" && noun === "list") {
		for (const c of claims.list()) io.stdout(JSON.stringify(c));
	} else if (verb === "claim" && noun === "export") {
		io.stdout(JSON.stringify(claims.list(), null, 2));
	} else if (verb === "claim" && noun === "import") {
		if (!rest[0]) usage();
		// Validate all before writing any.
		const incoming = (readJson(rest[0]) as unknown as unknown[]).map(parseOwnClaim);
		db.transaction(() => {
			for (const c of incoming) claims.insert(c);
		})();
		io.stdout(`imported ${incoming.length} claims`);
		const ids = new Set(incoming.map((c) => c.claim_id));
		for (const c of claims.list()) {
			if (!ids.has(c.claim_id))
				io.stdout(`not in this file, still here: ${c.claim_id} (${c.type}, ${c.visibility})`);
		}
	} else if (verb === "ban" && noun === "list") {
		for (const b of bans.listBans())
			io.stdout(`${b.ip}\tuntil ${new Date(b.until).toISOString()}\t${b.reason}`);
	} else if (verb === "ban" && noun === "add") {
		if (!rest[0]) usage();
		const hours = Number(parseArgs(rest.slice(1)).hours ?? MANUAL_BAN_HOURS);
		if (!(hours > 0)) usage();
		const ip = banKey(rest[0]);
		bans.ban(ip, hours, "manual");
		io.stdout(`banned ${ip} for ${hours}h`);
	} else if (verb === "ban" && noun === "remove") {
		if (!rest[0]) usage();
		const ip = banKey(rest[0]);
		if (!bans.unban(ip)) fail(`${ip} is not banned`);
		io.stdout(`unbanned ${ip}`);
	} else if (verb === "subject" && noun === "verify") {
		if (!rest[0]) usage();
		subjects.markVerified(rest[0], { challenge_method: "manual_cli" });
		io.stdout(`marked ${rest[0]} verified`);
	} else if (verb === "admin" && noun === "bootstrap") {
		// #7 admin bootstrap: provision the initial admin bearer token and (optionally) seed
		// the subject record. The subject's email is set by an admin out-of-band per #7;
		// this CLI is the canonical self-hosted path for that bootstrap step.
		// The token is printed once and never persisted in plaintext (only its SHA-256 hash).
		const args = parseArgs(rest);
		if (args.subject) {
			subjects.seedSubject(args.subject);
			io.stdout(`subject: ${args.subject}`);
		}
		const { token } = adminTokens.issue();
		io.stdout(`admin_token: ${token}`);
		io.stdout(`(shown once — store it now; the server keeps only a SHA-256 hash)`);
	} else {
		usage();
	}
}

function readJson(path: string): Partial<Claim> {
	return JSON.parse(readFileSync(path === "-" ? 0 : path, "utf8"));
}

const DISCLOSURE_QUOTE_WORDS = 5;

// The disclosure is what recruiters get to read instead of the claim, so it must not repeat it.
function parseOwnClaim(input: unknown): Claim {
	const claim = parseClaim(input);
	if (claim.visibility === "confidential") {
		const secret = wordRuns(claim.value, DISCLOSURE_QUOTE_WORDS);
		const quoted = [...wordRuns(claim.disclosure, DISCLOSURE_QUOTE_WORDS)].find((run) =>
			secret.has(run),
		);
		if (quoted) throw new Error(`disclosure repeats the confidential text: "${quoted}"`);
	}
	return claim;
}

function parseArgs(argv: string[]): Record<string, string> {
	const out: Record<string, string> = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === undefined) continue;
		if (a.startsWith("--")) {
			const key = a.slice(2);
			out[key] = argv[i + 1] ?? "";
			i++;
		}
	}
	return out;
}

// Allow direct invocation as a script (preserves the pre-existing CLI entry behaviour).
if (import.meta.url === `file://${process.argv[1]}`) {
	runCli(process.argv.slice(2));
}
