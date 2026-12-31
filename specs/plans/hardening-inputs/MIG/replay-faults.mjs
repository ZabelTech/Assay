// A tool for the work on schema migrations. Do not commit it.
// It plants each fault below in turn, runs the named test file, puts the file back, and prints
// whether the test went red. Run it from the repository root with Node 22:
//   node replay-faults.mjs            every fault
//   node replay-faults.mjs baseline   only faults whose file path contains "baseline" (any text)
// Every search text must occur exactly once in its file. If your code differs from the
// prototypes, change the search text here and report the text you used.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const RUNNER = "server/src/storage/migrations/index.ts";
const BASELINE = "server/src/storage/migrations/baseline.ts";
const OPEN = "server/src/storage/db.ts";
const INDEXES = "server/src/storage/migrations/query_indexes.ts";
const TEST = "server/test/unit/storage/migrations.test.ts";

const FAULTS = [
	{
		name: "the baseline does not add the two columns to a database of the first layout",
		file: BASELINE,
		find: `if (exists && !columns.includes("solicitation_id")) {`,
		replace: `if (exists && columns.includes("no_such_column")) {`,
	},
	{
		name: "the baseline drops a table of a removed feature",
		file: BASELINE,
		find: `db.exec(SCHEMA);`,
		replace: `db.exec(SCHEMA + "DROP TABLE IF EXISTS claim_drafts;");`,
	},
	{
		name: "the baseline creates a table of a removed feature in a new database",
		file: BASELINE,
		find: `db.exec(SCHEMA);`,
		replace: `db.exec(SCHEMA + "CREATE TABLE IF NOT EXISTS handles (id INTEGER PRIMARY KEY);");`,
	},
	{
		name: "a column is added by editing CREATE TABLE in the frozen schema text",
		file: BASELINE,
		find: `reason TEXT NOT NULL`,
		replace: `reason TEXT NOT NULL, note TEXT`,
	},
	{
		name: "a database with an unknown step is opened",
		file: RUNNER,
		find: `if (unknown.length > 0) {`,
		replace: `if (unknown.length > 99) {`,
	},
	{
		name: "no backup before the first pending step",
		file: RUNNER,
		find: `if (existing && !db.memory) {`,
		replace: `if (existing && !existing) {`,
	},
	{
		name: "the backup is readable by other users",
		file: RUNNER,
		find: `closeSync(openSync(tmp, "wx", 0o600));`,
		replace: `closeSync(openSync(tmp, "wx", 0o644));`,
	},
	{
		name: "an existing backup is overwritten",
		file: RUNNER,
		find: `if (existsSync(target)) {`,
		replace: `if (existsSync(target) && db.memory) {`,
	},
	{
		name: "steps run although the backup could not be written",
		file: RUNNER,
		find: `if (failure) throw new Error(message);`,
		replace: `if (failure) log(message);`,
	},
	{
		name: "a step runs outside a transaction",
		file: RUNNER,
		find: `applyInTransaction.immediate(step)`,
		replace: `applyStep(step)`,
	},
	{
		name: "a step runs a second time when another process applied it in the meantime",
		file: RUNNER,
		find: `if (db.prepare("SELECT 1 FROM schema_migrations WHERE name = ?").get(step.name)) return false;`,
		replace: `if (step.name === "") return false;`,
	},
	{
		name: "foreign keys stay enforced while steps run",
		file: RUNNER,
		find: `db.pragma("foreign_keys = OFF");`,
		replace: `db.pragma("foreign_keys = ON"); // planted`,
	},
	{
		name: "foreign keys stay off after the steps",
		file: RUNNER,
		find: `db.pragma("foreign_keys = ON");`,
		replace: `db.pragma("foreign_keys = OFF"); // planted`,
	},
	{
		name: "a step may leave rows that point to a missing row",
		file: RUNNER,
		find: `if (dangling.length > danglingBefore) {`,
		replace: `if (dangling.length > danglingBefore + 99) {`,
	},
	{
		name: "a database with an old dangling row can no longer be opened",
		file: RUNNER,
		find: `if (dangling.length > danglingBefore) {`,
		replace: `if (dangling.length > 0) {`,
	},
	{
		name: "pending steps are found by count, not by name",
		file: RUNNER,
		find: `const pending = steps.filter((s) => !applied.includes(s.name));`,
		replace: `const pending = steps.slice(applied.length);`,
	},
	{
		name: "the index on visibility stays, so the list of claims is sorted in a temporary B-tree",
		file: INDEXES,
		find: `DROP INDEX idx_claims_visibility;`,
		replace: `-- planted`,
	},
	{
		name: "the index on type does not carry the keyset columns",
		file: INDEXES,
		find: `ON claims (type, created_at, claim_id);`,
		replace: `ON claims (type);`,
	},
	{
		name: "the index for the delete by time leads with another column",
		file: INDEXES,
		find: `ON ip_events (at);`,
		replace: `ON ip_events (kind, at);`,
	},
	{
		name: "the index for the audit read is on another column",
		file: INDEXES,
		find: `ON audit_log (token_id);`,
		replace: `ON audit_log (tool);`,
	},
	{
		name: "a table is added to the frozen schema text",
		file: BASELINE,
		find: `db.exec(SCHEMA);`,
		replace: `db.exec(SCHEMA + "CREATE TABLE extra_table (x TEXT);");`,
	},
	{
		name: "an index is added to the frozen schema text",
		file: BASELINE,
		find: `db.exec(SCHEMA);`,
		replace: `db.exec(SCHEMA + "CREATE INDEX IF NOT EXISTS idx_extra ON claims (subject);");`,
	},
	{
		name: "a statement is added to the frozen step query-indexes",
		file: INDEXES,
		find: `CREATE INDEX idx_ip_events_at ON ip_events (at);`,
		replace: `CREATE INDEX idx_ip_events_at ON ip_events (at); CREATE INDEX idx_extra ON claims (subject);`,
	},
	{
		name: "openDatabase switches foreign keys off, which every start but the first would keep",
		file: OPEN,
		find: `db.pragma("foreign_keys = ON");`,
		replace: `db.pragma("foreign_keys = OFF");`,
	},
	{
		name: "the backup name is not covered by the ignore rules",
		file: RUNNER,
		find: ".before-${firstPendingStep}.db`",
		replace: ".before-${firstPendingStep}.bak`",
	},
	{
		name: "the backup name does not name the step, so the next upgrade makes no copy",
		file: RUNNER,
		find: ".before-${firstPendingStep}.db`",
		replace: ".before-upgrade.db`",
	},
	{
		name: "a step takes the write lock only at its first write",
		file: RUNNER,
		find: `applyInTransaction.immediate(step)`,
		replace: `applyInTransaction(step)`,
	},
	{
		name: "the line of a step goes past the log of the caller",
		file: RUNNER,
		find: `const stepLog: Log = existing ? log : () => {};`,
		replace: `const stepLog: Log = existing ? console.error : () => {};`,
	},
	{
		name: "a step writes its line for a new database too",
		file: RUNNER,
		find: `const stepLog: Log = existing ? log : () => {};`,
		replace: `const stepLog: Log = log;`,
	},
	{
		name: "the line for a kept backup does not say from when it is",
		file: RUNNER,
		find: ", written ${written}; it does not hold what was stored since`",
		replace: "`",
	},
];

const only = process.argv[2];
const list = FAULTS.filter((f) => !only || f.file.includes(only));
let notCaught = 0;
for (const fault of list) {
	const original = readFileSync(fault.file, "utf8");
	const count = original.split(fault.find).length - 1;
	if (count !== 1) {
		console.log(`SEARCH TEXT OCCURS ${count} TIMES | ${fault.name}`);
		notCaught++;
		continue;
	}
	writeFileSync(fault.file, original.replace(fault.find, () => fault.replace));
	let red = false;
	let summary = "";
	try {
		const run = spawnSync("npx", ["vitest", "run", "--root", "server", TEST.replace(/^server\//, "")], {
			encoding: "utf8",
		});
		red = run.status !== 0;
		summary = (run.stdout.match(/^\s*Tests\s+.*$/m) ?? [""])[0].trim();
	} finally {
		writeFileSync(fault.file, original);
	}
	if (!red) notCaught++;
	console.log(`${red ? "CAUGHT  " : "SURVIVED"} | ${fault.name}${red ? ` | ${summary}` : ""}`);
}
console.log(`${list.length} faults, ${notCaught} not caught. Every file is back as it was: check with git status.`);
process.exit(notCaught === 0 ? 0 : 1);
