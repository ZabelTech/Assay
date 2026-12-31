// Planning aid for the task "Pin the storage rules". Do not commit this file: only the task
// FAULTS commits a list of planted faults and a runner.
//   node replay-faults.mjs <path of the repository root> [name ...]
// For each fault it checks that the search text occurs exactly once, that the named test file
// passes without the fault, plants the fault, runs only the named test file, restores the file
// and prints "caught" or "SURVIVED". Exit code 1 when a fault survives or a search text is stale.
// Search texts are those of the tree formatted by the linter. If one is stale, correct it here
// and report the corrected text.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const faults = [
	{
		name: "m2 reader token stored as it is",
		file: "server/src/storage/tokens.repo.ts",
		find: `return createHash("sha256").update(token).digest("hex");`,
		replace: `return token;`,
		tests: ["server/test/unit/storage/tokens-at-rest.test.ts"],
	},
	{
		name: "m3 ip_events never pruned",
		file: "server/src/storage/ip_guard.repo.ts",
		find: "this.db.prepare(`DELETE FROM ip_events WHERE at <= ?`).run(now - DAY_MS);",
		replace: "",
		tests: ["server/test/unit/storage/ip-events-prune.test.ts"],
	},
	{
		name: "m3b pruning takes the whole window",
		file: "server/src/storage/ip_guard.repo.ts",
		find: "this.db.prepare(`DELETE FROM ip_events WHERE at <= ?`).run(now - DAY_MS);",
		replace: "this.db.prepare(`DELETE FROM ip_events WHERE at <= ?`).run(now - 1);",
		tests: ["server/test/unit/storage/ip-events-prune.test.ts"],
	},
	{
		name: "m4 change of address without its transaction",
		file: "server/src/admin/subject.ts",
		find: `const cascade = deps.db.transaction(() => {`,
		replace: `const cascade = (() => {`,
		tests: ["server/test/integration/admin/subject-cascade-rollback.test.ts"],
	},
	{
		name: "x4 change of address deletes completed requests too",
		file: "server/src/storage/subject.repo.ts",
		find: "this.db.prepare(`DELETE FROM endorsement_challenges WHERE consumed = 0`).run();",
		replace: "this.db.prepare(`DELETE FROM endorsement_challenges`).run();",
		tests: ["server/test/integration/admin/subject-cascade-rollback.test.ts"],
	},
	{
		name: "m5 production mailer without the header guard",
		file: "server/src/adapters/mailer.ts",
		find: `		assertSafeMailHeaders(email);
		await this.transporter.sendMail({`,
		replace: `		await this.transporter.sendMail({`,
		tests: ["server/test/unit/adapters/smtp-mailer.test.ts"],
	},
	{
		name: "m6 unfinished assessment opens by its public id",
		file: "server/src/storage/matches.repo.ts",
		find: `WHERE public_id = ? AND status = 'done'`,
		replace: `WHERE public_id = ?`,
		tests: ["server/test/unit/storage/matches.repo.test.ts"],
	},
	{
		name: "m7 interrupted runs stay running",
		file: "server/src/storage/matches.repo.ts",
		find: `error = ? WHERE status = 'running'`,
		replace: `error = ? WHERE status = 'never'`,
		tests: ["server/test/unit/storage/matches.repo.test.ts"],
	},
	{
		name: "m7b interrupted-run sweep also fails finished runs",
		file: "server/src/storage/matches.repo.ts",
		find: `error = ? WHERE status = 'running'`,
		replace: `error = ?`,
		tests: ["server/test/unit/storage/matches.repo.test.ts"],
	},
	{
		name: "m8a no write-ahead log",
		file: "server/src/storage/db.ts",
		find: `	db.pragma("journal_mode = WAL");\n`,
		replace: ``,
		tests: ["server/test/unit/storage/db.test.ts"],
	},
	{
		// Removing the line is not a fault: the SQLite build inside better-sqlite3 11 switches
		// foreign keys on by default, so the value stays 1. Switching it off is the fault.
		name: "m8b foreign keys switched off",
		file: "server/src/storage/db.ts",
		find: `db.pragma("foreign_keys = ON");`,
		replace: `db.pragma("foreign_keys = OFF");`,
		tests: ["server/test/unit/storage/db.test.ts"],
	},
	{
		name: "p1 public id equals the private match id (control, caught today)",
		file: "server/src/storage/matches.repo.ts",
		find: `					match_id,
					randomBytes(16).toString("hex"),
					source.kind,`,
		replace: `					match_id,
					match_id,
					source.kind,`,
		tests: ["server/test/integration/match/match.test.ts"],
	},
	{
		name: "p2 endorser local part always disclosed (control, caught today)",
		file: "server/src/verification/endorser.ts",
		find: `if (input.discloseLocal) {`,
		replace: `if (true) {`,
		tests: ["server/test/integration/verification/endorser-verification.test.ts"],
	},
];

const [tree, ...only] = process.argv.slice(2);
if (!tree) {
	console.error("usage: node replay-faults.mjs <repository root> [name ...]");
	process.exit(2);
}
const run = (tests) =>
	spawnSync("npx", ["vitest", "run", "--root", "server", "--reporter=dot", ...tests.map((t) => t.replace(/^server\//, ""))], {
		cwd: tree,
		encoding: "utf8",
		timeout: 240_000,
	});

let bad = 0;
for (const fault of faults) {
	if (only.length > 0 && !only.includes(fault.name)) continue;
	const path = join(tree, fault.file);
	const original = readFileSync(path, "utf8");
	const hits = original.split(fault.find).length - 1;
	if (hits !== 1) {
		console.log(`ANCHOR ${fault.name}: search text occurs ${hits} times in ${fault.file}`);
		bad++;
		continue;
	}
	const clean = run(fault.tests);
	if (clean.status !== 0) {
		console.log(`BROKEN ${fault.name}: the named tests fail without the fault`);
		bad++;
		continue;
	}
	writeFileSync(path, original.replace(fault.find, fault.replace));
	let result;
	try {
		result = run(fault.tests);
	} finally {
		writeFileSync(path, original);
	}
	const caught = result.status !== 0;
	console.log(`${caught ? "caught  " : "SURVIVED"} ${fault.name}  (${fault.tests.join(", ")})`);
	if (!caught) bad++;
}
process.exit(bad === 0 ? 0 : 1);
