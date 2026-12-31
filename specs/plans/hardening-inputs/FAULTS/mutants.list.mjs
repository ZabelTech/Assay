// Prototype of the list of planted faults (planning session, 30 December 2026).
// One entry: name (the rule that the fault breaks), area, file, find (occurs exactly once in file),
// replace, test (the one test file that has to fail).
//
// The search texts are those of the tree right after the scope cut. Later tasks change these lines,
// so every entry has to be found again in the tree you receive. Result of the prototype runner on
// the tree after the cut: 22 faults, 10 caught, 12 survive, 72 to 133 seconds on a busy 16-core machine.
// "today" under each entry says which. A fault that survived is the reason an earlier task wrote
// a test; take its final form from that task's hand-over.
//
// The faults that must be on the list stand in the input file kept-faults.md. The committed list keeps
// no comment of this file and no task id.
//
// Rules that deserve a fault, by area, with the task whose hand-over should hold it. Choose about
// five per area. This table is a reading aid, delete it from the committed list.
//   access       closed MCP mode (kept strength), admin gate walks the route list (ADMIN), expired and
//                revoked admin token (TOKENS), expired and revoked reader token, a mail link does not
//                act on GET (SUBJECT, ENDORSE), cross-site POST refused and policy header present (EDGE1),
//                a manual ban blocks anonymous POST only (EDGE2), internal addresses and redirects
//                refused by the link fetcher (kept strength, MATCHIN)
//   visibility   permissioned needs a token, unknown visibility stays hidden, anonymous list is exactly
//                the public claims, the page after a cursor (DISC, TESTS), derived claims are not stored
//                (CLAIMS), query_career filters before it searches (QUERY), confidential never over MCP
//   disclosure   public id is not the conversation id, endorser local part, an entry disappears while a
//                claim it used is gone or less visible (MATCHDATA), confidential text reaches the scoring call only, approved wording
//                instead of the claim value, for permissioned claims too (DISC), no internal
//                error text in an answer (MCP), the model that answers query_career gets visible claims
//                only and may cite no other (ANSWER)
//   limits       30 questions, upload size, text length, body limit on every route (EDGE1, MATCHIN),
//                uploads in flight, parse time and memory, daily totals (MATCHRES, ANSWER), MCP rate limit,
//                audit rows kept (EDGE2), token lifetime at most 365 days (TOKENS), retention (MATCHKEEP)
//   stored data  token stored as hash, old address events deleted, address change in one transaction,
//                interrupted run marked failed, foreign keys on (all STORE), a migration step never
//                empties a table (MIG), a failed run keeps nothing and no file is stored (MATCHKEEP)
// Left out on purpose: reading a challenge and marking it used in two statements instead of one.
// Inside one process the two forms behave the same, so no test can tell them apart.
export default [
	{
		// today: caught
		name: "a request without a token is refused when MCP is closed",
		area: "access",
		file: "server/src/mcp/transport.ts",
		find: "if (!deps.mcpPublic && (authResult instanceof CairnError || !authResult.authenticated)) {",
		replace: "if (false) {",
		test: "server/test/integration/mcp-private.test.ts",
	},
	{
		// today: caught
		name: "an admin route refuses a request without an accepted admin token",
		area: "access",
		file: "server/src/admin/auth.ts",
		find: 'if (status !== "valid") return unauthorized(c, "admin token not accepted");',
		replace: "",
		test: "server/test/integration/admin/auth.test.ts",
	},
	{
		// today: caught
		name: "an expired token is refused",
		area: "access",
		file: "server/src/storage/tokens.repo.ts",
		find: 'if (new Date(record.expires_at).getTime() <= Date.now()) return { kind: "expired", record };',
		replace: "",
		test: "server/test/unit/token-lifecycle.test.ts",
	},
	{
		// today: survives, EDGE1 writes the test
		name: "the recruiter page is served with its content security policy",
		area: "access",
		file: "server/src/match/routes.ts",
		find: '"content-security-policy": CSP,',
		replace: "",
		test: "server/test/integration/match/match.test.ts",
	},
	{
		// today: caught
		name: "a permissioned claim needs a token",
		area: "visibility",
		file: "server/src/domain/visibility.ts",
		find: 'return claim.visibility === "permissioned" && auth.authenticated;',
		replace: 'return claim.visibility === "permissioned";',
		test: "server/test/unit/visibility-filter.test.ts",
	},
	{
		// today: survives, DISC writes the test
		name: "a visibility the code does not know stays hidden",
		area: "visibility",
		file: "server/src/domain/visibility.ts",
		find: 'if (claim.visibility === "public") return true;',
		replace:
			'if (claim.visibility !== "private" && claim.visibility !== "confidential" && claim.visibility !== "permissioned") return true;',
		test: "server/test/unit/visibility-filter.test.ts",
	},
	{
		// today: caught, but only by the pagination case
		name: "a caller without a token gets the public claims",
		area: "visibility",
		file: "server/src/tools/list_claims.ts",
		find: "const window = filtered.slice(0, limit);",
		replace: "const window = ctx.auth.authenticated ? filtered.slice(0, limit) : [];",
		test: "server/test/integration/tools/list_claims.test.ts",
	},
	{
		// today: survives; caught as soon as vitest requires an assertion per test
		name: "the page after a cursor holds the remaining claims",
		area: "visibility",
		file: "server/src/tools/list_claims.ts",
		find: "const window = filtered.slice(0, limit);",
		replace: "const window = opts.cursor ? [] : filtered.slice(0, limit);",
		test: "server/test/integration/tools/list_claims.test.ts",
	},
	{
		// today: caught
		name: "the public id of an assessment is not the id that continues the conversation",
		area: "disclosure",
		file: "server/src/storage/matches.repo.ts",
		find: 'match_id,\n\t\t\t\t\trandomBytes(16).toString("hex"),',
		replace: "match_id,\n\t\t\t\t\tmatch_id,",
		test: "server/test/integration/match/match.test.ts",
	},
	{
		// today: caught
		name: "the local part of an endorser address is shown only on request",
		area: "disclosure",
		file: "server/src/verification/endorser.ts",
		find: "if (input.discloseLocal) {",
		replace: "if (true) {",
		test: "server/test/integration/verification/endorser-verification.test.ts",
	},
	{
		// today: survives, MATCHDATA adds the rule on used claims to the same condition
		name: "only a finished assessment can be opened by its public id",
		area: "disclosure",
		file: "server/src/storage/matches.repo.ts",
		find: "WHERE public_id = ? AND status = 'done'",
		replace: "WHERE public_id = ?",
		test: "server/test/integration/match/match.test.ts",
	},
	{
		// today: survives, MATCHIN writes the test (limits.test.ts beside this file)
		name: "a conversation ends after 30 questions",
		area: "limits",
		file: "server/src/match/routes.ts",
		find: "if (match.messages.length >= MAX_QUESTIONS_PER_MATCH * 2) {",
		replace: "if (false) {",
		test: "server/test/integration/match/match.test.ts",
	},
	{
		// today: caught
		name: "a caller without a token is slowed down after the allowed number of MCP calls",
		area: "limits",
		file: "server/src/mcp/transport.ts",
		find: "if (!check.ok) {",
		replace: "if (false) {",
		test: "server/test/integration/rate-limit.test.ts",
	},
	{
		// today: survives, MATCHIN writes the test (limits.test.ts beside this file)
		name: "a job text of more than 60,000 characters is refused",
		area: "limits",
		file: "server/src/match/job_source.ts",
		find: "if (trimmed.length > MAX_CHARS) {",
		replace: "if (false) {",
		test: "server/test/integration/match/match.test.ts",
	},
	{
		// today: survives, MATCHIN writes the test (limits.test.ts beside this file)
		name: "an upload of more than 5 MB is refused",
		area: "limits",
		file: "server/src/match/routes.ts",
		find: "maxSize: MAX_UPLOAD_BYTES + 10_000,",
		replace: "maxSize: Number.MAX_SAFE_INTEGER,",
		test: "server/test/integration/match/match.test.ts",
	},
	{
		// today: caught, MATCHIN replaces the parser
		name: "a PDF that takes too long is given up",
		area: "limits",
		file: "server/src/adapters/pdf_parser.ts",
		find: "timer = setTimeout(() => reject(new Error(`PDF took longer than ${timeoutMs} ms`)), timeoutMs);",
		replace: "",
		test: "server/test/unit/match/job_source.test.ts",
	},
	{
		// today: caught
		name: "a link that leads to a 6to4 address is refused",
		area: "access",
		file: "server/src/adapters/public_fetch.ts",
		find: 'nonPublicV6.addSubnet("2002::", 16, "ipv6");',
		replace: "",
		test: "server/test/unit/match/job_source.test.ts",
	},
	{
		// today: survives, STORE writes the test
		name: "a reader token is stored as a hash",
		area: "stored data",
		file: "server/src/storage/tokens.repo.ts",
		find: 'return createHash("sha256").update(token).digest("hex");',
		replace: "return token;",
		test: "server/test/unit/token-lifecycle.test.ts",
	},
	{
		// today: survives, STORE writes the test
		name: "address events older than a day are deleted",
		area: "stored data",
		file: "server/src/storage/ip_guard.repo.ts",
		find: "this.db.prepare(`DELETE FROM ip_events WHERE at <= ?`).run(now - DAY_MS);",
		replace: "",
		test: "server/test/unit/match/ip_guard.test.ts",
	},
	{
		// today: survives, STORE writes the test
		name: "a change of the subject address removes dependent rows in one transaction",
		area: "stored data",
		file: "server/src/admin/subject.ts",
		find: "const cascade = deps.db.transaction(() => {",
		replace: "const cascade = (() => {",
		test: "server/test/integration/admin/subject.test.ts",
	},
	{
		// today: survives, STORE writes the test
		name: "an assessment that a restart interrupted is marked failed",
		area: "stored data",
		file: "server/src/storage/matches.repo.ts",
		find: "SET status = 'failed', error = ? WHERE status = 'running'",
		replace: "SET status = 'failed', error = ? WHERE status = 'never'",
		test: "server/test/integration/match/match.test.ts",
	},
	{
		// today: survives, STORE writes the test
		name: "foreign keys are enforced",
		area: "stored data",
		file: "server/src/storage/db.ts",
		find: 'db.pragma("foreign_keys = ON");',
		replace: 'db.pragma("foreign_keys = OFF");',
		test: "server/test/unit/storage/migrations.test.ts",
	},
];
