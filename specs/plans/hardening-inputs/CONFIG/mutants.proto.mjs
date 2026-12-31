// Planted faults for the settings module: file, exact search text, replacement and the test file that must fail.
// The search texts match the prototype config.proto.ts only. Examples for the report of planted faults: do not commit this file.
export default [
	{ name: "numbers through Number() alone", file: "server/src/config.ts", find: "/^\\d+$/.test(text) ? Number(text) : Number.NaN", replace: "Number(text)", tests: ["server/test/unit/config.test.ts"] },
	{ name: "a flag also accepts 1", file: "server/src/config.ts", find: 'if (raw === "true") return true;', replace: 'if (raw === "true" || raw === "1") return true;', tests: ["server/test/unit/config.test.ts"] },
	{ name: "a misspelt flag reads as false", file: "server/src/config.ts", find: 'ctx.issues.push({ code: "custom", message: "must be true or false", input: raw });\n\t\t\treturn z.NEVER;', replace: "return false;", tests: ["server/test/unit/config.test.ts"] },
	{ name: "OPERATOR_URL keeps what was typed", file: "server/src/config.ts", find: "return url.origin; // no trailing slash", replace: "return value;", tests: ["server/test/unit/config.test.ts"] },
	{ name: "OPERATOR_URL may carry a path", file: "server/src/config.ts", find: 'url.pathname === "/" &&', replace: "", tests: ["server/test/unit/config.test.ts"] },
	{ name: "a new setting without kind and row", file: "server/src/config.ts", find: "\tLLM_EFFORT: oneOf(EFFORTS),", replace: "\tLLM_EFFORT: oneOf(EFFORTS),\n\tNEW_SETTING: text(),", tests: ["server/test/unit/config.test.ts"] },
	{ name: "smtp without host is accepted", file: "server/src/config.ts", find: 'if (env.MAILER === "smtp" && !set("SMTP_HOST"))', replace: "if (false)", tests: ["server/test/unit/config.test.ts"] },
	{ name: "empty text is kept", file: "server/src/config.ts", find: '.transform((raw: Raw) => (raw === undefined || raw === "" ? fallback : raw));', replace: ".transform((raw: Raw) => raw ?? fallback);", tests: ["server/test/unit/config.test.ts"] },
	{ name: "sender built from host with port", file: "server/src/config.ts", find: "new URL(s.OPERATOR_URL).hostname", replace: "new URL(s.OPERATOR_URL).host", tests: ["server/test/unit/config.test.ts"] },
	{ name: "the error repeats the value", file: "server/src/config.ts", find: "message: `must be one of: ${allowed.join(\", \")}`", replace: "message: `must be one of: ${allowed.join(\", \")}, got ${raw}`", tests: ["server/test/unit/config.test.ts"] },
	{ name: "the default changes without the table", file: "server/src/config.ts", find: "RATE_LIMIT_MAX: whole(60, 1),", replace: "RATE_LIMIT_MAX: whole(600, 1),", tests: ["server/test/unit/config.test.ts"] },
	{ name: "a wildcard origin is accepted", file: "server/src/config.ts", find: "if (!url || !/^https?:$/.test(url.protocol) || url.origin !== entry) {", replace: 'if (entry !== "*" && (!url || !/^https?:$/.test(url.protocol) || url.origin !== entry)) {', tests: ["server/test/unit/config.test.ts"] },
	{ name: "a name in prose instead of a row", file: "docs/configuration.md", find: "| `SMTP_PORT` | `25` | Port of the mail server, 1 to 65535. |", replace: "`SMTP_PORT` is the port of the mail server.", tests: ["server/test/unit/config.test.ts"] },
	{ name: "the origin list accepts any scheme", file: "server/src/config.ts", find: "!url || !/^https?:$/.test(url.protocol) || url.origin", replace: "!url || url.origin", tests: ["server/test/unit/config.test.ts"] },
	{ name: "user and pass swapped in the mapping", file: "server/src/config.ts", find: "user: s.SMTP_USER,\n\t\t\t\t\t\tpass: s.SMTP_PASS,", replace: "user: s.SMTP_PASS,\n\t\t\t\t\t\tpass: s.SMTP_USER,", tests: ["server/test/unit/config.test.ts"] },
	{ name: "the mapping writes a constant for RATE_LIMIT_WINDOW_MS", file: "server/src/config.ts", find: "window_ms: s.RATE_LIMIT_WINDOW_MS", replace: "window_ms: 60000", tests: ["server/test/unit/config.test.ts"] },
	{ name: "SUBJECT is taken as free text", file: "server/src/config.ts", find: "SUBJECT: address(),", replace: "SUBJECT: text(),", tests: ["server/test/unit/config.test.ts"] },
	{ name: "the address rule rewrites the setting", file: "server/src/config.ts", find: "parseEmail(raw);\n\t\t\t\treturn raw;", replace: "return parseEmail(raw);", tests: ["server/test/unit/config.test.ts"] },
];
