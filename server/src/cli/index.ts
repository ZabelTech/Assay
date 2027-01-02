// Operator CLI. Talks to the same SQLite file the server uses.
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
import { isDeepStrictEqual, parseArgs } from "node:util";
import Database from "better-sqlite3";
import { type Config, ConfigError, databaseError, loadConfig } from "../config.js";
import { parseEmail } from "../domain/address.js";
import { buildCareer } from "../domain/career.js";
import type { Claim } from "../domain/types.js";
import { normalizeIp } from "../mcp/client_ip.js";
import { AdminAuditRepo } from "../storage/admin_audit.repo.js";
import { AdminTokensRepo, type IssuedAdminToken } from "../storage/admin_tokens.repo.js";
import { ClaimsRepo } from "../storage/claims.repo.js";
import { openDatabase } from "../storage/db.js";
import { IpGuardRepo } from "../storage/ip_guard.repo.js";
import { MatchesRepo } from "../storage/matches.repo.js";
import { SubjectRepo } from "../storage/subject.repo.js";
import { TokensRepo, tokenExpiryError } from "../storage/tokens.repo.js";
import { sameAddress, verifySubjectManually } from "../verification/subject.js";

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
	now?: () => number;
}

function fail(message: string): never {
	throw new Error(message);
}

interface Ctx {
	db: Database.Database;
	config: Config;
	now: () => number;
	out(line: string): void;
	note(line: string): void;
}

type Flags = Record<string, string | undefined>;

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
	// Validate address arguments before opening or migrating the database.
	normalizeArgs?(args: string[], flags: Flags): void;
	run(ctx: Ctx, args: string[], flags: Flags): void;
}

const DAY_MS = 86_400_000;
// A ban set by hand lasts one day unless --hours says otherwise. A constant: no setting feeds it.
const MANUAL_BAN_HOURS = 24;
const CLAIM_ADD_KEYS = ["type", "value", "visibility", "evidence", "disclosure"];
const CLAIM_UPDATE_KEYS = ["value", "visibility", "evidence", "disclosure"];

function wholeNumber(flag: string, raw: string): number {
	if (!/^[0-9]+$/.test(raw)) fail(`--${flag} must be a whole number, got "${raw}"`);
	return Number(raw);
}

function readJson(path: string): unknown {
	const label = path === "-" ? "stdin" : path;
	let text: string;
	try {
		text = readFileSync(path === "-" ? 0 : path, "utf8");
	} catch {
		return fail(`cannot read ${label}`);
	}
	try {
		return JSON.parse(text);
	} catch {
		return fail(`${label} is not valid JSON`);
	}
}

function readJsonObject(path: string): Record<string, unknown> {
	const input = readJson(path);
	if (!input || typeof input !== "object" || Array.isArray(input)) {
		fail(`${path === "-" ? "stdin" : path} must contain a JSON object`);
	}
	return input as Record<string, unknown>;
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

// Only a command that writes claims may seed an empty subject from the setting.
function claimSubject(ctx: Ctx): string {
	const subjects = new SubjectRepo(ctx.db);
	const current = subjects.getCurrentSubject();
	if (current !== null) return current;
	if (ctx.config.subject) subjects.seedSubject(ctx.config.subject);
	return subjects.currentSubject();
}

function bootstrapAddress(input: string): string {
	try {
		return parseEmail(input);
	} catch (err) {
		return fail(`--subject: ${(err as Error).message}`);
	}
}

function matchesRepo(ctx: Ctx): MatchesRepo {
	return new MatchesRepo(ctx.db, {
		retentionDays: ctx.config.matchRetentionDays,
		maxDbBytes: ctx.config.matchMaxDbBytes,
		now: ctx.now,
	});
}

// Hold the write lock across both snapshots so the notice describes this change.
function writeClaim<T>(ctx: Ctx, write: (matches: MatchesRepo) => T): T {
	const now = ctx.now();
	const matches = matchesRepo({ ...ctx, now: () => now });
	const { result, newlyHidden } = ctx.db
		.transaction(() => {
			const hiddenBefore = new Set(
				matches
					.list()
					.filter((entry) => entry.state === "hidden")
					.map((entry) => entry.match_id),
			);
			const result = write(matches);
			const newlyHidden = matches
				.list()
				.filter((entry) => entry.state === "hidden" && !hiddenBefore.has(entry.match_id)).length;
			return { result, newlyHidden };
		})
		.immediate();
	if (newlyHidden > 0) {
		ctx.note(`${newlyHidden} public entries are now hidden; see cairn match list`);
	}
	return result;
}

function printAdminToken(ctx: Ctx, issued: IssuedAdminToken): void {
	ctx.out(`admin_token: ${issued.token}`);
	ctx.out(`expires_at: ${issued.expires_at}`);
	ctx.note("(shown once — store it now; the server keeps only a SHA-256 hash)");
}

export const COMMANDS: Command[] = [
	{
		name: "token issue",
		synopsis: "[--days N] [--audience HINT] [--purpose TEXT]",
		args: [],
		flags: ["days", "audience", "purpose"],
		run(ctx, _args, flags) {
			const days = wholeNumber("days", flags.days ?? "90");
			const now = ctx.now();
			const expiresAt = now + days * DAY_MS;
			const problem = tokenExpiryError(expiresAt, now);
			if (problem) fail(`--days: ${problem}`);
			const { token, token_id } = new TokensRepo(ctx.db).issue(
				{
					expires_at: new Date(expiresAt).toISOString(),
					audience_hint: flags.audience,
					purpose: flags.purpose,
				},
				now,
			);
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
			const input = readJsonObject(file);
			onlyKeys(
				input,
				CLAIM_ADD_KEYS,
				"; a file with claim_id and subject goes through: cairn claim import",
			);
			const now = new Date(ctx.now()).toISOString();
			const claims = new ClaimsRepo(ctx.db);
			const claim = ctx.db
				.transaction(() =>
					claims.insert({
						...input,
						claim_id: `clm_${randomBytes(8).toString("hex")}`,
						subject: claimSubject(ctx),
						attestation: { level: "self_attested" },
						created_at: now,
						updated_at: now,
					} as Claim),
				)
				.immediate();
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
			const patch = readJsonObject(file);
			onlyKeys(patch, CLAIM_UPDATE_KEYS, "");
			if (Object.keys(patch).length === 0) fail("nothing to update");
			const claims = new ClaimsRepo(ctx.db);
			const earlier = writeClaim(ctx, (matches) => {
				let previous: Claim | undefined;
				const updated = claims.update(id, (existing) => {
					previous = existing;
					const next = { ...existing, ...patch, updated_at: new Date(ctx.now()).toISOString() };
					if (patch.disclosure === null) next.disclosure = undefined;
					return next;
				});
				if (!updated) fail(`claim ${id} not found`);
				const textChanged =
					!isDeepStrictEqual(previous?.value, updated.value) ||
					!isDeepStrictEqual(previous?.evidence, updated.evidence) ||
					previous?.disclosure !== updated.disclosure;
				return textChanged ? matches.publishedWith(id) : 0;
			});
			if (earlier > 0) {
				ctx.note(
					`${earlier} public entries were written with the earlier text; read them with cairn match show`,
				);
			}
			ctx.out(`updated ${id}`);
		},
	},
	{
		name: "claim remove",
		synopsis: "<claim_id>",
		args: ["claim_id"],
		flags: [],
		run(ctx, [id = ""]) {
			writeClaim(ctx, () => {
				if (!new ClaimsRepo(ctx.db).delete(id)) fail(`claim ${id} not found`);
			});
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
			const input = readJson(file);
			if (!Array.isArray(input)) fail("claim import reads the JSON list that claim export writes");
			const incoming: Claim[] = input;
			const claims = new ClaimsRepo(ctx.db);
			const extra = writeClaim(ctx, () => {
				const subject = claimSubject(ctx);
				const ids = new Set<string>();
				for (const claim of incoming) {
					if (typeof claim?.subject === "string" && !sameAddress(claim.subject, subject)) {
						fail(
							`claim ${claim.claim_id} belongs to ${claim.subject}; this server's subject is ${subject}`,
						);
					}
					ids.add(claims.insert(claim).claim_id);
				}
				return claims.list().filter((c) => !ids.has(c.claim_id));
			});
			ctx.out(`imported ${incoming.length} claims`);
			for (const c of extra) {
				ctx.out(`not in this file, still here: ${c.claim_id} (${c.type}, ${c.visibility})`);
			}
		},
	},
	{
		name: "career export",
		synopsis: "[--level public|permissioned]",
		help: "one career object as JSON; for a backup use claim export",
		args: [],
		flags: ["level"],
		readOnly: true,
		run(ctx, _args, flags) {
			const level = flags.level ?? "public";
			if (level !== "public" && level !== "permissioned")
				fail("--level must be public or permissioned");

			// Read the subject and claims from the same snapshot during an address change.
			const { career, stored } = ctx.db.transaction(() => {
				const subjects = new SubjectRepo(ctx.db);
				const subject = subjects.getCurrentSubject();
				if (subject === null)
					fail(
						"no subject is set; run cairn admin bootstrap --subject <email>, then cairn subject verify <email>",
					);
				if (!subjects.isVerified(subject))
					fail("the current subject is not verified; run cairn subject verify <email>");
				const claims = new ClaimsRepo(ctx.db).list();
				return { career: buildCareer(subject, claims, level, ctx.now()), stored: claims.length };
			})();
			ctx.out(JSON.stringify(career, null, 2));
			ctx.note(`${career.claims.length} of ${stored} claims written, level ${level}`);
			if (level === "permissioned") {
				ctx.note(
					"this file holds what a reader token opens; it does not expire and cannot be revoked",
				);
			}
		},
	},
	{
		name: "subject verify",
		synopsis: "<email>",
		help: "marks this server's subject verified without a mail challenge",
		args: ["email"],
		flags: [],
		normalizeArgs(args) {
			args[0] = parseEmail(args[0]);
		},
		run(ctx, [email = ""]) {
			const result = verifySubjectManually({ subjects: new SubjectRepo(ctx.db) }, email);
			const record = `${result.challenge_method} at ${result.verified_at}`;
			if (result.verified_now) {
				ctx.out(`marked ${result.email} verified (${record}; no mail challenge took place)`);
			} else {
				ctx.out(`${result.email} is verified already (${record})`);
			}
		},
	},
	{
		name: "admin bootstrap",
		synopsis: "[--subject <email>]",
		args: [],
		flags: ["subject"],
		createsDatabase: true,
		normalizeArgs(_args, flags) {
			if (flags.subject !== undefined) flags.subject = bootstrapAddress(flags.subject);
		},
		run(ctx, _args, flags) {
			const subject = flags.subject;
			const subjects = new SubjectRepo(ctx.db);
			const adminTokens = new AdminTokensRepo(ctx.db);
			const audit = new AdminAuditRepo(ctx.db);
			const now = ctx.now();
			const { issued, seeded } = ctx.db
				.transaction(() => {
					if (adminTokens.list(now).some((entry) => entry.state === "active")) {
						fail("an active admin token already exists; run cairn admin rotate");
					}
					const current = subjects.getCurrentSubject();
					if (subject !== undefined && current !== null && !sameAddress(current, subject)) {
						fail(`this server's subject is ${current}; --subject cannot change it to ${subject}`);
					}
					const seeded = current === null && subject !== undefined ? subject : undefined;
					if (seeded !== undefined) subjects.seedSubject(seeded);
					const issued = adminTokens.issue(now);
					audit.record({
						action: "admin_token.bootstrap",
						target: issued.token_id,
						details: { via: "cli" },
					});
					return { issued, seeded };
				})
				.immediate();
			if (seeded !== undefined) ctx.out(`subject: ${seeded}`);
			printAdminToken(ctx, issued);
		},
	},
	{
		name: "admin list",
		synopsis: "",
		help: "one JSON object per admin token, without the secret",
		args: [],
		flags: [],
		run(ctx) {
			for (const entry of new AdminTokensRepo(ctx.db).list(ctx.now())) {
				ctx.out(JSON.stringify(entry));
			}
		},
	},
	{
		name: "admin rotate",
		synopsis: "",
		help: "revoke all admin tokens and issue one replacement",
		args: [],
		flags: [],
		run(ctx) {
			const adminTokens = new AdminTokensRepo(ctx.db);
			const audit = new AdminAuditRepo(ctx.db);
			const issued = ctx.db
				.transaction(() => {
					const rotated = adminTokens.rotate(ctx.now());
					audit.record({
						action: "admin_token.rotate",
						target: rotated.token_id,
						details: { via: "cli", revoked: rotated.revoked },
					});
					return rotated;
				})
				.immediate();
			printAdminToken(ctx, issued);
			ctx.out(`token_id: ${issued.token_id}`);
			ctx.out(`revoked: ${issued.revoked}`);
		},
	},
	{
		name: "admin revoke",
		synopsis: "",
		help: "revoke all admin tokens",
		args: [],
		flags: [],
		run(ctx) {
			const adminTokens = new AdminTokensRepo(ctx.db);
			const audit = new AdminAuditRepo(ctx.db);
			const revoked = ctx.db
				.transaction(() => {
					const count = adminTokens.revokeAll();
					audit.record({ action: "admin_token.revoke", details: { via: "cli", revoked: count } });
					return count;
				})
				.immediate();
			ctx.out(`revoked: ${revoked}`);
		},
	},
	{
		name: "match list",
		synopsis: "",
		help: "one JSON summary per submission, including publication state",
		args: [],
		flags: [],
		run(ctx) {
			for (const entry of matchesRepo(ctx).list()) ctx.out(JSON.stringify(entry));
		},
	},
	{
		name: "match show",
		synopsis: "<match_id>",
		help: "show a submission by match ID or public ID",
		args: ["match_id"],
		flags: [],
		run(ctx, [id = ""]) {
			const entry = matchesRepo(ctx).show(id);
			if (!entry) fail(`match ${id} not found`);
			ctx.out(JSON.stringify(entry));
		},
	},
	{
		name: "match remove",
		synopsis: "<match_id>",
		help: "remove a submission by match ID or public ID",
		args: ["match_id"],
		flags: [],
		run(ctx, [id = ""]) {
			matchesRepo(ctx).remove(id);
			ctx.out(`removed ${id}`);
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
			const hours = wholeNumber("hours", flags.hours ?? String(MANUAL_BAN_HOURS));
			const now = ctx.now();
			if (hours < 1 || !Number.isFinite(new Date(now + hours * 3_600_000).getTime())) {
				fail("--hours must be at least 1 and give a valid ban expiry");
			}
			const ip = banKey(input);
			new IpGuardRepo(ctx.db, ctx.config.ipLimits).ban(ip, hours, "manual", now);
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
		synopsis: "<target>",
		help: "a complete copy of the database, safe while the server runs; the file must not exist",
		args: ["target"],
		flags: [],
		readOnly: true,
		run(ctx, [target = ""]) {
			// Created first, for the owner only: the copy holds private claims and token hashes.
			// "wx" fails when the file exists, so a backup never replaces another.
			try {
				closeSync(openSync(target, "wx", 0o600));
			} catch (err) {
				if ((err as NodeJS.ErrnoException).code === "EEXIST")
					fail(`${target} exists already; a backup never overwrites a file`);
				throw err;
			}
			try {
				ctx.db.prepare("VACUUM INTO ?").run(target);
			} catch (err) {
				rmSync(target, { force: true });
				throw err;
			}
			ctx.out(`backup written: ${target} (${statSync(target).size} bytes)`);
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

function openConfigured(path: string, readOnly: boolean): Database.Database {
	try {
		return readOnly
			? new Database(path, { readonly: true, fileMustExist: true })
			: openDatabase(path);
	} catch (err) {
		throw databaseError(path, err);
	}
}

function oneLine(message: string): string {
	return message.replace(/[\r\n\u2028\u2029]+/g, " ");
}

export function runCli(argv: string[], depsIn?: Partial<CliDeps>): void {
	const io = depsIn?.io ?? defaultIO;
	try {
		const found = findCommand(argv);
		if (!found) {
			io.stderr(usageText());
		} else {
			const { command, rest } = found;
			const parsed = parseArgs({
				args: rest,
				options: Object.fromEntries(command.flags.map((f) => [f, { type: "string" as const }])),
				strict: true,
				allowPositionals: true,
			});
			if (parsed.positionals.length !== command.args.length) {
				fail(`cairn ${command.name} takes ${command.args.length} argument(s): ${command.synopsis}`);
			}
			const flags = parsed.values as Flags;
			command.normalizeArgs?.(parsed.positionals, flags);
			const config = depsIn?.config ?? loadConfig();
			const note = (line: string) => io.stderr(oneLine(line));
			const injected = depsIn?.db;
			const missing = !injected && config.dbPath !== ":memory:" && !existsSync(config.dbPath);
			if (missing && !command.createsDatabase)
				fail(`no database at ${config.dbPath}; check DB_PATH`);
			const db = injected ?? openConfigured(config.dbPath, command.readOnly ?? false);
			try {
				command.run(
					{ db, config, now: depsIn?.now ?? Date.now, out: (line) => io.stdout(line), note },
					parsed.positionals,
					flags,
				);
			} finally {
				if (!injected) db.close();
			}
			if (missing) note(`creating a new database at ${config.dbPath}`);
			return;
		}
	} catch (err) {
		if (err instanceof ConfigError) {
			for (const problem of err.problems) io.stderr(`Configuration error: ${oneLine(problem)}`);
		} else {
			io.stderr(oneLine(err instanceof Error ? err.message : String(err)));
		}
	}
	io.exit(1);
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
