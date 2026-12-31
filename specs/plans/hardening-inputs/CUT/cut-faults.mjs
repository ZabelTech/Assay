// Scratch list, not to be committed: the eight planted faults of the task CUT.
// Each fault, applied alone, must turn its listed test red. All eight were proven in planning.
// One entry holds the four things a fault is reported as: file, search text (find), replacement
// (replace) and the test that must fail (tests). `find` occurs exactly once in `file`.
// Replay them with the input file prove-mutants.mjs.
const SURFACE = "server/test/integration/removed-surface.test.ts";
const PAGES = "server/test/integration/html-headers.test.ts";
const TABLES = "server/test/unit/storage/removed-tables.test.ts";
const HEALTH = 'app.get("/healthz", (c) => c.text("ok"));';
const GATE = "const admin = requireAdmin(deps.adminTokens);";

export default [
	{
		name: "the removed page /app is mounted again",
		file: "server/src/mcp/transport.ts",
		find: HEALTH,
		replace: `${HEALTH}\n\tapp.get("/app", (c) => c.html("<p>paste</p>"));`,
		tests: [SURFACE],
	},
	{
		name: "a new HTML page is served without a script policy",
		file: "server/src/mcp/transport.ts",
		find: HEALTH,
		replace: `${HEALTH}\n\tapp.get("/new", (c) => c.html("<p>x</p>"));`,
		tests: [PAGES],
	},
	{
		name: "the CV route, which stays, is removed with the rest",
		file: "server/src/admin/routes.ts",
		find: "	mountAdminCvRoutes(app, { adminTokens: deps.adminTokens, claims: deps.claims });",
		replace: "",
		tests: [SURFACE],
	},
	{
		name: "a removed import route is mounted again",
		file: "server/src/admin/routes.ts",
		find: GATE,
		replace: `${GATE}\n\tapp.post("/admin/api/import/paste", admin, (c) => c.json({ drafts: [] }, 201));`,
		tests: [SURFACE],
	},
	{
		name: "a removed evidence route is mounted again below a claim",
		file: "server/src/admin/routes.ts",
		find: GATE,
		replace: `${GATE}\n\tapp.post("/admin/api/claims/:claim_id/evidence", admin, (c) => c.json({}, 201));`,
		tests: [SURFACE],
	},
	{
		name: "a new database gets a table of a removed feature",
		file: "server/src/storage/db.ts",
		find: "CREATE TABLE IF NOT EXISTS claims (",
		replace:
			"CREATE TABLE IF NOT EXISTS claim_drafts (draft_id TEXT PRIMARY KEY);\n\nCREATE TABLE IF NOT EXISTS claims (",
		tests: [TABLES],
	},
	{
		name: "an existing database loses a table of a removed feature",
		file: "server/src/storage/db.ts",
		find: "CREATE TABLE IF NOT EXISTS claims (",
		replace: "DROP TABLE IF EXISTS claim_drafts;\n\nCREATE TABLE IF NOT EXISTS claims (",
		tests: [TABLES],
	},
	{
		name: "a token is issued before the subject is verified",
		file: "server/src/admin/tokens.ts",
		find: "const gate = requireVerifiedSubject(c);",
		replace: "const gate = undefined as Response | undefined;",
		tests: ["server/test/integration/admin/end-to-end.test.ts"],
	},
];
