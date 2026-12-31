// Scratch list, not to be committed: the planted faults of the task CV.
// Each fault, applied alone, must turn its listed test red. All were proven in planning.
// `find` occurs exactly once in `file`. Replay them with the input file prove-mutants.mjs.
const WRITER = "server/src/domain/cv.ts";
const ROUTE = "server/src/admin/cv.ts";
const UNIT = "server/test/unit/domain/cv.test.ts";
const PAGE = "server/test/integration/admin/cv.test.ts";
const VISIBLE = "filterByVisibility(deps.claims.list(), { authenticated: true })";

export default [
	{
		name: "hidden claims reach the CV",
		file: ROUTE,
		find: VISIBLE,
		replace: "deps.claims.list()",
		tests: [PAGE],
	},
	{
		name: "permissioned claims are missing from the CV",
		file: ROUTE,
		find: VISIBLE,
		replace: VISIBLE.replace("true", "false"),
		tests: [PAGE],
	},
	{
		name: "the route is open without the admin token",
		file: ROUTE,
		find: '"/admin/api/cv/compose", admin, async',
		replace: '"/admin/api/cv/compose", async',
		tests: [PAGE],
	},
	{
		name: "an empty CV is an answer",
		file: ROUTE,
		find: "if (cv.derived_from_claim_ids.length === 0) {",
		replace: "if (false) {",
		tests: [PAGE],
	},
	{
		name: "an ended job is printed as current",
		file: WRITER,
		find: 'if (status === "current")',
		replace: 'if (status !== "undisclosed")',
		tests: [UNIT],
	},
	{
		name: "the end of a job is printed although it is undisclosed",
		file: WRITER,
		find: 'if (status === "undisclosed" || !end_date)',
		replace: "if (!end_date)",
		tests: [UNIT],
	},
	{
		name: "claims are cited that were not printed",
		file: WRITER,
		find: "printed.push(...matching);",
		replace: "printed.push(...claims.filter((c) => c.type === type));",
		tests: [UNIT],
	},
	{
		name: "a name alone counts as a CV",
		file: WRITER,
		find: "if (identity && printed.length > 0) {",
		replace: "if (identity) {",
		tests: [UNIT],
	},
	{
		name: "function words match",
		file: WRITER,
		find: " && !FUNCTION_WORDS.has(w)",
		replace: "",
		tests: [UNIT],
	},
	{
		name: "codes, claim ids and addresses match",
		file: WRITER,
		find: "const { status, evidence_claims, url, ...text } = value;",
		replace: "const text = value;",
		tests: [UNIT],
	},
	{
		name: "a part of a word matches",
		file: WRITER,
		find: "jobWords.has(w)",
		replace: "[...jobWords].some((j) => j.includes(w))",
		tests: [UNIT],
	},
	{
		name: "a salary wish is printed",
		file: WRITER,
		find: '	["skill", "Skills", (v) => `${v.name}`],',
		replace:
			'	["skill", "Skills", (v) => `${v.name}`],\n	["compensation", "Salary", (v) => `${v.structure_notes}`],',
		tests: [UNIT],
	},
	{
		name: "the page gets an inline script",
		file: "web/cv.html",
		find: '<script src="/cv.js" defer></script>',
		replace: '<script src="/cv.js" defer></script><script>window.x = 1;</script>',
		tests: [PAGE],
	},
	{
		name: "the token field has a name, so a plain submit puts the token into the address",
		file: "web/cv.html",
		find: '<input id="token"',
		replace: '<input id="token" name="token"',
		tests: [PAGE],
	},
	{
		name: "the page stores the token",
		file: "web/cv.js",
		find: "event.preventDefault();",
		replace: 'event.preventDefault();\n	localStorage.setItem("token", $("token").value);',
		tests: [PAGE],
	},
];
