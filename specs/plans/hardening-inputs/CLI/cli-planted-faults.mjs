// Planted faults for the CLI frame prototype of the planning session (2026-12-30).
// Run from the repository root of a tree that holds the prototype as server/src/cli/index.ts and the three
// control files under server/test/unit/cli/. For each fault: plant it, run the named test files, restore.
// A fault is: name, find (text that occurs exactly once in the file), replace, tests (must fail).
// Set ONLY=<pattern> to run a part; the search texts of the others are still counted.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const file = "server/src/cli/index.ts";
const original = readFileSync(file, "utf8");
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const DRY = process.env.DRY === "1";
const faults = [
  { name: "old entry comparison", find: "if (startedDirectly()) runCli(process.argv.slice(2));", replace: "if (import.meta.url === `file://${process.argv[1]}`) runCli(process.argv.slice(2));", tests: ["test/unit/cli/entry.test.ts"] },
  { name: "revoke prints success without looking", find: "if (!new TokensRepo(ctx.db).revoke(id)) fail(`token ${id} not found`);", replace: "new TokensRepo(ctx.db).revoke(id);", tests: ["test/unit/cli/walk.test.ts"] },
  { name: "flags not strict", find: "strict: true,", replace: "strict: false,", tests: ["test/unit/cli/walk.test.ts"] },
  { name: "argument count not checked", find: "if (parsed.positionals.length !== command.args.length) {", replace: "if (parsed.positionals.length < command.args.length) {", tests: ["test/unit/cli/walk.test.ts"] },
  { name: "number through Number()", find: "if (!/^\\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) {", replace: "if (!(Number(raw) >= min) || Number(raw) > max) {", tests: ["test/unit/cli/walk.test.ts"] },
  { name: "no upper bound on days", find: 'wholeNumber("days", flags.days ?? "90", 1, MAX_EXPIRY_MS / DAY_MS)', replace: 'wholeNumber("days", flags.days ?? "90", 1, 1e9)', tests: ["test/unit/cli/walk.test.ts"] },
  { name: "database opened whether it exists or not", find: "if (!command.createsDatabase) fail(`no database at ${config.dbPath}; check DB_PATH`);", replace: "", tests: ["test/unit/cli/entry.test.ts", "test/unit/cli/data-commands.test.ts"] },
  { name: "settings and database before the command is known", find: "\t\tconst found = findCommand(argv);\n\t\tif (!found) fail(usageText());", replace: "\t\tif (!depsIn?.db) openDatabase((depsIn?.config ?? loadConfig()).dbPath).close();\n\t\tconst found = findCommand(argv);\n\t\tif (!found) fail(usageText());", tests: ["test/unit/cli/entry.test.ts"] },
  { name: "subject verify marks the argument", find: 'subjects.markVerified(subject, { challenge_method: "x:manual_cli" });', replace: 'subjects.markVerified(email!, { challenge_method: "x:manual_cli" });', tests: ["test/unit/cli/walk.test.ts"] },
  { name: "subject verify accepts any address", find: "if (email.toLowerCase() !== subject.toLowerCase()) {", replace: "if (false) {", tests: ["test/unit/cli/walk.test.ts"] },
  { name: "old label", find: '{ challenge_method: "x:manual_cli" }', replace: '{ challenge_method: "manual_cli" }', tests: ["test/unit/cli/walk.test.ts"] },
  { name: "unknown patch fields dropped", find: '\t\t\tonlyKeys(patch, CLAIM_UPDATE_KEYS, "");\n', replace: "\t\t\tfor (const k of Object.keys(patch)) if (!CLAIM_UPDATE_KEYS.includes(k)) delete patch[k];\n", tests: ["test/unit/cli/walk.test.ts"] },
  { name: "claim add lets the file set server fields", find: 'const CLAIM_ADD_KEYS = ["type", "value", "visibility", "evidence", "disclosure"];', replace: 'const CLAIM_ADD_KEYS = ["type", "value", "visibility", "evidence", "disclosure", "claim_id", "subject", "attestation", "created_at", "updated_at"];', tests: ["test/unit/cli/walk.test.ts"] },
  { name: "backup by file copy", find: 'ctx.db.prepare("VACUUM INTO ?").run(file);', replace: 'process.getBuiltinModule("node:fs").copyFileSync(ctx.config.dbPath, file!);', tests: ["test/unit/cli/data-commands.test.ts"] },
  { name: "backup overwrites", find: 'closeSync(openSync(file, "wx", 0o600));', replace: 'closeSync(openSync(file, "w", 0o600));', tests: ["test/unit/cli/data-commands.test.ts"] },
  { name: "backup readable by all", find: 'closeSync(openSync(file, "wx", 0o600));', replace: 'closeSync(openSync(file, "wx", 0o644));', tests: ["test/unit/cli/data-commands.test.ts"] },
  { name: "backup opens through openDatabase", find: "\t\t\town = command.readOnly\n\t\t\t\t? new Database(config.dbPath, { readonly: true, fileMustExist: true })\n\t\t\t\t: openDatabase(config.dbPath);", replace: "\t\t\town = openDatabase(config.dbPath);", tests: ["test/unit/cli/data-commands.test.ts"] },
  { name: "subject verify relabels a mail verification", find: "\t\t\tif (subjects.isVerified(subject)) {\n\t\t\t\tctx.out(`${subject} is verified already; nothing changed`);\n\t\t\t\treturn;\n\t\t\t}\n", replace: "", tests: ["test/unit/cli/walk.test.ts"] },
  { name: "bootstrap ignores that --subject differs from the server's subject", find: "if (current && current.toLowerCase() !== flags.subject.toLowerCase()) {", replace: "if (false) {", tests: ["test/unit/cli/walk.test.ts"] },
  { name: "bootstrap accepts any string as the subject", find: "if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(flags.subject))", replace: "if (false)", tests: ["test/unit/cli/walk.test.ts"] },
  { name: "export leaves out private claims", find: "ctx.out(JSON.stringify(new ClaimsRepo(ctx.db).list(), null, 2));", replace: 'ctx.out(JSON.stringify(new ClaimsRepo(ctx.db).list().filter((c) => c.visibility !== "private"), null, 2));', tests: ["test/unit/cli/data-commands.test.ts"] },
  { name: "export wrapped in an object", find: "ctx.out(JSON.stringify(new ClaimsRepo(ctx.db).list(), null, 2));", replace: "ctx.out(JSON.stringify({ claims: new ClaimsRepo(ctx.db).list() }, null, 2));", tests: ["test/unit/cli/data-commands.test.ts"] },
  { name: "import ignores whose claims they are", find: "if (foreign) {", replace: "if (false) {", tests: ["test/unit/cli/data-commands.test.ts"] },
  { name: "import writes claim by claim, outside one transaction", find: "\t\t\tconst incoming = input.map((c) => parseOwnClaim(c));\n", replace: "\t\t\tconst incoming: Claim[] = [];\n\t\t\tfor (const c of input) { const one = parseOwnClaim(c); new ClaimsRepo(ctx.db).insert(one); incoming.push(one); }\n", tests: ["test/unit/cli/data-commands.test.ts"] },
  { name: "validation error printed as a stack", find: "\t\tfor (const line of failureLines(err)) io.stderr(line);\n\t\tio.exit(1);", replace: "\t\tif (!(err instanceof CliFailure)) throw err;\n\t\tfor (const line of failureLines(err)) io.stderr(line);\n\t\tio.exit(1);", tests: ["test/unit/cli/entry.test.ts"] },
];
let survived = 0;
for (const f of faults) {
  if (ONLY && !ONLY.test(f.name)) { const n = original.split(f.find).length - 1; if (n !== 1) console.log(`BAD FIND (${n}x): ${f.name}`); continue; }
  let s = original;
  const count = s.split(f.find).length - 1;
  if (count !== 1) { console.log(`BAD FIND (${count}x): ${f.name}`); survived++; continue; }
  s = s.replace(f.find, f.replace);
  if (f.pre) s = f.pre(s);
  writeFileSync(file, s);
  const r = spawnSync("npx", ["vitest", "run", "--root", "server", ...f.tests], { encoding: "utf8" });
  const line = (r.stdout.match(/Tests\s+.*$/m) || ["?"])[0].replace(/\x1b\[[0-9;]*m/g, "");
  const caught = r.status !== 0;
  if (!caught) survived++;
  console.log(`${caught ? "caught  " : "SURVIVED"} | ${f.name} | ${line.trim()}`);
  writeFileSync(file, original);
}
writeFileSync(file, original);
console.log(`${faults.length} faults, ${survived} survived`);
