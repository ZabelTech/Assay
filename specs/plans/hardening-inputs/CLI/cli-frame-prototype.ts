// Operator CLI. Talks to the same SQLite file the server uses. Out-of-protocol.
//
// PROTOTYPE of the planning session (2026-12-30). It was written against the tree BEFORE the cut and
// BEFORE the tasks TOKENS, CLAIMS, SUBJECT, MATCHDATA, PLUMB and CONFIG. It shows the frame only:
// one command table, strict arguments, one failure path, the command resolved before any setting is
// read or any file is opened, a read-only path for backup, and an entry check on real paths.
// It passes the three control files that come with it and the 13 CLI tests that existed before.
//
// NOT in it, and to be built from what the earlier tasks hand over:
// - admin list, admin rotate, admin revoke, the refusal of a second bootstrap, audit rows
// - match list, show, remove, and the line that counts hidden entries
// - the expiry rule of TOKENS (this file derives the bound from MAX_EXPIRY_MS itself)
// - the address rule of SUBJECT (this file uses a local pattern) and the one source for the subject
// - removal of parseOwnClaim (it stays here because ClaimsRepo.insert does not validate yet)
// - the recorded method and time in the "verified already" line
import { randomBytes } from "node:crypto";
import {
	closeSync,
	existsSync,
	openSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
} from "node:fs";
import { createRequire } from "node:module";
import { isIP, isIPv6 } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import Database from "better-sqlite3";
import { ZodError } from "zod";
import { MAX_EXPIRY_MS } from "../admin/tokens.js";
import { type Config, loadConfig } from "../config.js";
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
	db: Database.Database;
	config: Config;
	io: CliIO;
	now: () => number;
}

// The only way a command reports failure. runCli prints the message and exits 1, in one place.
class CliFailure extends Error {}

function fail(message: string): never {
	throw new CliFailure(message);
}

interface Ctx {
	db: Database.Database;
	config: Config;
	now: () => number;
	out(line: string): void;
	note(line: string): void;
}

export interface Command {
	// One or two words, as typed.
	name: string;
	// The rest of the usage line: arguments and flags.
	synopsis: string;
	help?: string;
	// Names of the positional arguments. All are required.
	args: string[];
	// Flags this command accepts. Anything else is refused.
	flags: string[];
	// True if the command may run when DB_PATH names a file that does not exist yet.
	createsDatabase?: boolean;
	// True if the command only reads: the file is opened read-only and no schema step runs on it.
	readOnly?: boolean;
	run(ctx: Ctx, args: string[], flags: Record<string, string | undefined>): void;
}

const DAY_MS = 86_400_000;
// A ban set by hand lasts one day unless --hours says otherwise. A constant: no setting feeds it.
const DEFAULT_BAN_HOURS = 24;
const CLAIM_ADD_KEYS = ["type", "value", "visibility", "evidence", "disclosure"];
const CLAIM_UPDATE_KEYS = ["value", "visibility", "evidence", "disclosure"];

// A flag value that must be a whole number within a range.
function wholeNumber(flag: string, raw: string, min: number, max: number): number {
	if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) {
		fail(`--${flag} must be a whole number from ${min} to ${max}, got "${raw}"`);
	}
	return Number(raw);
}

function readJson(path: string): Record<string, unknown> {
	let text: string;
	try {
		text = readFileSync(path === "-" ? 0 : path, "utf8");
	} catch {
		return fail(`cannot read ${path}`);
	}
	try {
		return JSON.parse(text);
	} catch {
		return fail(`${path === "-" ? "stdin" : path} is not valid JSON`);
	}
}

// A key the command does not know is refused: a typo must not be dropped without a word.
function onlyKeys(input: Record<string, unknown>, allowed: string[], hint: string): void {
	const unknown = Object.keys(input).filter((k) => !allowed.includes(k));
	if (unknown.length > 0)
		fail(`unknown field ${unknown.join(", ")}; allowed: ${allowed.join(", ")}${hint}`);
}

// An address or an IPv6 /64, in any spelling → the key the server looks bans up by.
function banKey(input: string): string {
	const address = input.trim().replace(/\/64$/, "");
	const valid = address === input.trim() ? isIP(address) : isIPv6(address);
	if (!valid) fail(`not an IP address or IPv6 /64 network: ${input}`);
	return normalizeIp(address);
}

function currentSubject(ctx: Ctx): string {
	const subject = new SubjectRepo(ctx.db).getCurrentSubject() ?? ctx.config.subject;
	if (!subject)
		fail(
			"this server has no subject yet; set SUBJECT or run: cairn admin bootstrap --subject <email>",
		);
	return subject;
}

const DISCLOSURE_QUOTE_WORDS = 5;

// Goes away when ClaimsRepo.insert owns the rule.
function parseOwnClaim(input: unknown): Claim {
	const claim = parseClaim(input);
	if (claim.visibility === "confidential") {
		const secret = wordRuns(claim.value, DISCLOSURE_QUOTE_WORDS);
		const quoted = [...wordRuns(claim.disclosure, DISCLOSURE_QUOTE_WORDS)].find((run) =>
			secret.has(run),
		);
		if (quoted) fail(`disclosure repeats the confidential text: "${quoted}"`);
	}
	return claim;
}

export const COMMANDS: Command[] = [
	{
		name: "token issue",
		synopsis: "[--days N] [--audience HINT] [--purpose TEXT]",
		args: [],
		flags: ["days", "audience", "purpose"],
		run(ctx, _args, flags) {
			const days = wholeNumber("days", flags.days ?? "90", 1, MAX_EXPIRY_MS / DAY_MS);
			const { token, token_id } = new TokensRepo(ctx.db).issue({
				expires_at: new Date(ctx.now() + days * DAY_MS).toISOString(),
				audience_hint: flags.audience,
				purpose: flags.purpose,
			});
			ctx.out(`token_id: ${token_id}`);
			ctx.out(`url: ${ctx.config.operatorUrl}/mcp?t=${token}`);
		},
	},
	{
		name: "token list",
		synopsis: "",
		help: "one JSON object per line, without the secret",
		args: [],
		flags: [],
		run(ctx) {
			for (const t of new TokensRepo(ctx.db).list()) ctx.out(JSON.stringify(t));
		},
	},
	{
		name: "token revoke",
		synopsis: "<token_id>",
		args: ["token_id"],
		flags: [],
		run(ctx, [id = ""]) {
			if (!new TokensRepo(ctx.db).revoke(id)) fail(`token ${id} not found`);
			ctx.out(`revoked ${id}`);
		},
	},
	{
		name: "claim add",
		synopsis: "<claim.json | ->",
		help: "{ type, value, visibility, evidence?, disclosure? }",
		args: ["file"],
		flags: [],
		createsDatabase: true,
		run(ctx, [file = ""]) {
			const input = readJson(file);
			onlyKeys(
				input,
				CLAIM_ADD_KEYS,
				"; a file with claim_id and subject goes through: cairn claim import",
			);
			const now = new Date(ctx.now()).toISOString();
			const claim = parseOwnClaim({
				...input,
				claim_id: `clm_${randomBytes(8).toString("hex")}`,
				subject: currentSubject(ctx),
				attestation: { level: "self_attested" },
				created_at: now,
				updated_at: now,
			});
			new ClaimsRepo(ctx.db).insert(claim);
			ctx.out(`added ${claim.claim_id}`);
		},
	},
	{
		name: "claim update",
		synopsis: "<claim_id> <patch.json | ->",
		help: "any of value, visibility, evidence, disclosure",
		args: ["claim_id", "file"],
		flags: [],
		run(ctx, [id = "", file = ""]) {
			const claims = new ClaimsRepo(ctx.db);
			const existing = claims.get(id) ?? fail(`claim ${id} not found`);
			const patch = readJson(file);
			onlyKeys(patch, CLAIM_UPDATE_KEYS, "");
			if (Object.keys(patch).length === 0) fail("nothing to update");
			if (patch.value !== undefined && existing.attestation.level === "email_attested") {
				fail(
					"the value of an email_attested claim is what the endorser confirmed; it cannot be edited",
				);
			}
			claims.insert(
				parseOwnClaim({ ...existing, ...patch, updated_at: new Date(ctx.now()).toISOString() }),
			);
			ctx.out(`updated ${id}`);
		},
	},
	{
		name: "claim remove",
		synopsis: "<claim_id>",
		args: ["claim_id"],
		flags: [],
		run(ctx, [id = ""]) {
			if (!new ClaimsRepo(ctx.db).delete(id)) fail(`claim ${id} not found`);
			ctx.out(`removed ${id}`);
		},
	},
	{
		name: "claim list",
		synopsis: "",
		help: "one JSON claim per line",
		args: [],
		flags: [],
		createsDatabase: true,
		run(ctx) {
			for (const c of new ClaimsRepo(ctx.db).list()) ctx.out(JSON.stringify(c));
		},
	},
	{
		name: "claim export",
		synopsis: "",
		help: "a JSON list of all claims, private and confidential ones included",
		args: [],
		flags: [],
		run(ctx) {
			ctx.out(JSON.stringify(new ClaimsRepo(ctx.db).list(), null, 2));
		},
	},
	{
		name: "claim import",
		synopsis: "<claims.json | ->",
		help: "what claim export wrote; inserts or updates by claim_id",
		args: ["file"],
		flags: [],
		createsDatabase: true,
		run(ctx, [file = ""]) {
			const input: unknown = readJson(file);
			if (!Array.isArray(input)) fail("claim import reads the JSON list that claim export writes");
			const subject = currentSubject(ctx);
			// Validate all before writing any.
			const incoming = input.map((c) => parseOwnClaim(c));
			const foreign = incoming.find((c) => c.subject.toLowerCase() !== subject.toLowerCase());
			if (foreign) {
				fail(
					`claim ${foreign.claim_id} belongs to ${foreign.subject}; this server's subject is ${subject}`,
				);
			}
			const claims = new ClaimsRepo(ctx.db);
			ctx.db.transaction(() => {
				for (const c of incoming) claims.insert(c);
			})();
			ctx.out(`imported ${incoming.length} claims`);
			const ids = new Set(incoming.map((c) => c.claim_id));
			for (const c of claims.list()) {
				if (!ids.has(c.claim_id))
					ctx.out(`not in this file, still here: ${c.claim_id} (${c.type}, ${c.visibility})`);
			}
		},
	},
	{
		name: "subject verify",
		synopsis: "<email>",
		help: "marks this server's subject verified without a mail challenge",
		args: ["email"],
		flags: [],
		run(ctx, [email = ""]) {
			const subject = currentSubject(ctx);
			if (email.toLowerCase() !== subject.toLowerCase()) {
				fail(`${email} is not this server's subject; the subject is ${subject}`);
			}
			const subjects = new SubjectRepo(ctx.db);
			// A record made by a mail challenge is never replaced by the weaker label.
			if (subjects.isVerified(subject)) {
				ctx.out(`${subject} is verified already; nothing changed`);
				return;
			}
			subjects.markVerified(subject, { challenge_method: "x:manual_cli" });
			ctx.out(`marked ${subject} verified (x:manual_cli: no mail challenge took place)`);
		},
	},
	{
		name: "admin bootstrap",
		synopsis: "[--subject <email>]",
		args: [],
		flags: ["subject"],
		createsDatabase: true,
		run(ctx, _args, flags) {
			const subjects = new SubjectRepo(ctx.db);
			if (flags.subject) {
				if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(flags.subject))
					fail(`--subject must be an email address, got "${flags.subject}"`);
				const current = subjects.getCurrentSubject();
				if (current && current.toLowerCase() !== flags.subject.toLowerCase()) {
					fail(
						`this server's subject is ${current}; --subject cannot change it to ${flags.subject}`,
					);
				}
				if (!current) {
					subjects.seedSubject(flags.subject);
					ctx.out(`subject: ${flags.subject}`);
				}
			}
			const { token } = new AdminTokensRepo(ctx.db).issue();
			ctx.out(`admin_token: ${token}`);
			ctx.out("(shown once - store it now; the server keeps only a SHA-256 hash)");
		},
	},
	{
		name: "ban list",
		synopsis: "",
		args: [],
		flags: [],
		run(ctx) {
			const bans = new IpGuardRepo(ctx.db, ctx.config.ipLimits);
			for (const b of bans.listBans(ctx.now())) {
				ctx.out(`${b.ip}\tuntil ${new Date(b.until).toISOString()}\t${b.reason}`);
			}
		},
	},
	{
		name: "ban add",
		synopsis: "<ip> [--hours N]",
		args: ["ip"],
		flags: ["hours"],
		run(ctx, [input = ""], flags) {
			const hours = wholeNumber("hours", flags.hours ?? String(DEFAULT_BAN_HOURS), 1, 8760);
			const ip = banKey(input);
			new IpGuardRepo(ctx.db, ctx.config.ipLimits).ban(ip, hours, "manual", ctx.now());
			ctx.out(`banned ${ip} for ${hours}h`);
		},
	},
	{
		name: "ban remove",
		synopsis: "<ip>",
		args: ["ip"],
		flags: [],
		run(ctx, [input = ""]) {
			const ip = banKey(input);
			if (!new IpGuardRepo(ctx.db, ctx.config.ipLimits).unban(ip)) fail(`${ip} is not banned`);
			ctx.out(`unbanned ${ip}`);
		},
	},
	{
		name: "backup",
		synopsis: "<file>",
		help: "a complete copy of the database, safe while the server runs; the file must not exist",
		args: ["file"],
		flags: [],
		readOnly: true,
		run(ctx, [file = ""]) {
			// Created first, for the owner only: the copy holds private claims and token hashes.
			// "wx" fails when the file exists, so a backup never replaces another.
			try {
				closeSync(openSync(file, "wx", 0o600));
			} catch (err) {
				if ((err as NodeJS.ErrnoException).code === "EEXIST")
					fail(`${file} exists already; a backup never overwrites a file`);
				throw err;
			}
			try {
				ctx.db.prepare("VACUUM INTO ?").run(file);
			} catch (err) {
				rmSync(file, { force: true });
				throw err;
			}
			ctx.out(`backup written: ${file} (${statSync(file).size} bytes)`);
		},
	},
];

export function usageText(): string {
	const lines = COMMANDS.map((c) => {
		const line = `  cairn ${c.name} ${c.synopsis}`.trimEnd();
		return c.help ? `${line.padEnd(46)} ${c.help}` : line;
	});
	return [
		"usage:",
		...lines,
		"visibility: public | permissioned | confidential (needs a disclosure) | private",
		'"-" reads from stdin; a flag value that starts with a dash is written --flag=value',
	].join("\n");
}

function findCommand(argv: string[]): { command: Command; rest: string[] } | undefined {
	for (const words of [2, 1]) {
		const name = argv.slice(0, words).join(" ");
		const command = COMMANDS.find((c) => c.name === name);
		if (command) return { command, rest: argv.slice(words) };
	}
	return undefined;
}

// One line per problem, never a stack.
function failureLines(err: unknown): string[] {
	if (err instanceof ZodError)
		return err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`);
	return [err instanceof Error ? err.message : String(err)];
}

export function runCli(argv: string[], depsIn?: Partial<CliDeps>): void {
	const io = depsIn?.io ?? defaultIO;
	let own: Database.Database | undefined;
	try {
		// 1. The command and its arguments, before any setting is read or any file is opened.
		const found = findCommand(argv);
		if (!found) fail(usageText());
		const { command, rest } = found;
		const parsed = (() => {
			try {
				return parseArgs({
					args: rest,
					options: Object.fromEntries(command.flags.map((f) => [f, { type: "string" as const }])),
					strict: true,
					allowPositionals: true,
				});
			} catch (err) {
				return fail(
					`${(err as Error).message.split(". To specify")[0]}\n  cairn ${command.name} ${command.synopsis}`,
				);
			}
		})();
		if (parsed.positionals.length !== command.args.length) {
			fail(`cairn ${command.name} takes ${command.args.length} argument(s): ${command.synopsis}`);
		}

		// 2. Settings, then the database. A missing file is an error unless the command may start one.
		const config = depsIn?.config ?? loadConfig();
		let db = depsIn?.db;
		const note = (line: string) => io.stderr(line);
		if (!db) {
			if (config.dbPath !== ":memory:" && !existsSync(config.dbPath)) {
				if (!command.createsDatabase) fail(`no database at ${config.dbPath}; check DB_PATH`);
				note(`creating a new database at ${config.dbPath}`);
			}
			own = command.readOnly
				? new Database(config.dbPath, { readonly: true, fileMustExist: true })
				: openDatabase(config.dbPath);
			db = own;
		}

		// 3. The work. Success lines are printed by the command after the work is confirmed.
		command.run(
			{ db, config, now: depsIn?.now ?? Date.now, out: (line) => io.stdout(line), note },
			parsed.positionals,
			parsed.values as Record<string, string | undefined>,
		);
	} catch (err) {
		own?.close();
		own = undefined;
		for (const line of failureLines(err)) io.stderr(line);
		io.exit(1);
	} finally {
		own?.close();
	}
}

// True when this file is the program that was started, however the path was written: relative, without
// extension, through a symlink, from a directory with a space. Both sides are compared as real paths.
function startedDirectly(): boolean {
	const entry = process.argv[1];
	if (!entry) return false;
	try {
		const started = createRequire(import.meta.url).resolve(resolve(entry));
		return realpathSync(started) === realpathSync(fileURLToPath(import.meta.url));
	} catch {
		return false;
	}
}

if (startedDirectly()) runCli(process.argv.slice(2));
