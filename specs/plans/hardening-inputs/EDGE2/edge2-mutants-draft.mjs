// DRAFT list of planted faults for EDGE2, in the form of the mutant runner (name, file, find,
// replace, tests). Each entry was run against the prototype patch that comes with it: all were
// caught by the control test. The search texts fit the prototype, not the real code: rewrite each
// so that it occurs exactly once in the file you changed, and point `tests` at your test files.
// The first 13 fit the prototype on the tree as found. The last 4 fit the ban check as it looks on
// top of the chain of EDGE1 (the second patch); there, three of the first 13 have no search text.

export default [
	{
		name: "only query_career is limited",
		file: "server/src/mcp/transport.ts",
		find: "return payload?.method === \"tools/call\";",
		replace: "return payload?.method === \"tools/call\" && payload?.params?.name === \"query_career\";",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "a call without a token writes a row",
		file: "server/src/mcp/transport.ts",
		find: "const audit = auth.token_id ? deps.audit :",
		replace: "const audit = true ? deps.audit :",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "daily limit bans again",
		file: "server/src/storage/ip_guard.repo.ts",
		find: "if (this.count(ip, action, now) >= max) return false;",
		replace: "if (this.count(ip, action, now) >= max) { this.ban(ip, 24, \"limit\", now); return false; }",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "audit rows are never removed",
		file: "server/src/storage/audit.repo.ts",
		find: "WHERE rowid <= (SELECT MAX(rowid) FROM audit_log) - ?",
		replace: "WHERE rowid < 0 AND rowid <= (SELECT MAX(rowid) FROM audit_log) - ?",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "window resets one millisecond late",
		file: "server/src/mcp/transport.ts",
		find: "if (!b || b.reset_at <= now) {",
		replace: "if (!b || b.reset_at < now) {",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "retry_after in milliseconds",
		file: "server/src/mcp/transport.ts",
		find: "Math.ceil((b.reset_at - now) / 1000) };",
		replace: "Math.ceil(b.reset_at - now) };",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "no sweep",
		file: "server/src/mcp/transport.ts",
		find: "if (now >= this.next_sweep) {",
		replace: "if (false) {",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "settings not checked",
		file: "server/src/mcp/transport.ts",
		find: "if (!Number.isInteger(value) || value < 1) {",
		replace: "if (false) {",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "all keys share one budget",
		file: "server/src/mcp/transport.ts",
		find: "const b = this.buckets.get(key);",
		replace: "key = \"all\"; const b = this.buckets.get(key);",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "ban blocks GET under /api too",
		file: "server/src/mcp/transport.ts",
		find: "if (c.req.method === \"POST\" && deps.ipGuard.activeBan(",
		replace: "if (deps.ipGuard.activeBan(",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "ban blocks token holders on /mcp",
		file: "server/src/mcp/transport.ts",
		find: "if (authResult instanceof CairnError || !authResult.authenticated) {\n\t\t\tconst ban =",
		replace: "if (true) {\n\t\t\tconst ban =",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "ban on /mcp answers in the page shape",
		file: "server/src/mcp/transport.ts",
		find: "return c.json(rpcError(null, new CairnError(\"rate_limited\", \"this address is blocked\", { retry_after_seconds })), 403);",
		replace: "return c.json({ error: \"Your address is temporarily blocked.\" }, 403);",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "ban no longer blocks /mcp",
		file: "server/src/mcp/transport.ts",
		find: "\t\t\tif (ban) {",
		replace: "\t\t\tif (ban && false) {",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "(shape on the chain) ban blocks GET too",
		file: "server/src/mcp/transport.ts",
		find: "if (c.req.method !== \"POST\" || !(mcp || path.startsWith(\"/api/\"))) return next();",
		replace: "if (!(mcp || path.startsWith(\"/api/\"))) return next();",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "(shape on the chain) ban blocks the admin API",
		file: "server/src/mcp/transport.ts",
		find: "if (c.req.method !== \"POST\" || !(mcp || path.startsWith(\"/api/\"))) return next();",
		replace: "if (c.req.method !== \"POST\") return next();",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "(shape on the chain) ban blocks token holders on /mcp",
		file: "server/src/mcp/transport.ts",
		find: "\t\tif (mcp && auth && !(auth instanceof CairnError) && auth.authenticated) return next();\n",
		replace: "",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
	{
		name: "(shape on the chain) ban no longer blocks /mcp",
		file: "server/src/mcp/transport.ts",
		find: "\t\tif (!ban) return next();",
		replace: "\t\tif (!ban || mcp) return next();",
		tests: ["server/test/integration/edge2-control.test.ts"],
	},
];
