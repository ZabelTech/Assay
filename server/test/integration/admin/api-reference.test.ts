import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OPEN_ADMIN_ROUTES } from "../../../src/admin/routes.js";
import { lastLink } from "../../helpers/confirm.js";
import { buildTestServer } from "../../helpers/server.js";

const reference = () =>
	readFileSync(new URL("../../../../docs/admin-api.md", import.meta.url), "utf8");

const inReference = (path: string) => path.startsWith("/admin/api/") || path.startsWith("/verify/");

describe("admin API reference", () => {
	it("lists every registered route exactly once and no unregistered routes", async () => {
		const documented = routeRows();
		const server = await buildTestServer();
		try {
			const routes = new Set<string>();
			for (const { method, path } of server.app.routes) {
				if (!inReference(path)) continue;
				if (method === "ALL" && path.endsWith("*")) continue;
				expect(method, `${method} ${path}: register the methods by name`).not.toBe("ALL");
				routes.add(`${method} ${path}`);
			}
			expect(
				[...routes].filter((route) => route.includes(" /admin/api/")).length,
			).toBeGreaterThanOrEqual(15);
			expect(documented.map(({ route }) => route).sort()).toEqual([...routes].sort());
		} finally {
			await server.close();
		}
	});

	it("identifies every route that can be used without an admin token", async () => {
		const open = routeRows()
			.filter(({ access }) => access === "open")
			.map(({ route }) => route);
		const server = await buildTestServer();
		try {
			const expected = new Set(OPEN_ADMIN_ROUTES);
			for (const { method, path } of server.app.routes) {
				if (path.startsWith("/verify/") && method !== "ALL") expected.add(`${method} ${path}`);
			}
			expect(open.sort()).toEqual([...expected].sort());
		} finally {
			await server.close();
		}
	});
});

function routeRows() {
	const table =
		/^(\| Method \| Path \| Access \| Purpose \| Body fields \|\n(?:\|[^\n]+\n)+)/m.exec(
			reference(),
		)?.[1];
	if (!table) throw new Error("Admin API route table is missing");
	return table
		.trimEnd()
		.split("\n")
		.slice(2)
		.map((line) => {
			const row = /^\| ([A-Z]+) \| `(\/[^ `]+)` \| (admin token|open) \| .+ \| .+ \|$/.exec(line);
			if (!row) throw new Error(`Invalid admin API route row: ${line}`);
			const [, method, path, access] = row;
			return { route: `${method} ${path}`, access };
		});
}

const flowNames = [
	"first start",
	"verify the subject by mail",
	"solicit an endorsement",
	"issue and revoke a reader token",
];

describe("documented admin API flows", () => {
	it("has a runnable block for each operator flow", () => {
		expect(flowNames.length).toBeGreaterThan(0);
		expect([...flows().keys()]).toEqual(flowNames);
	});

	it.each(flowNames)("runs the requests for %s as written", async (name) => {
		const lines = flows().get(name);
		if (!lines?.length) throw new Error(`Missing requests for ${name}`);
		const server = await buildTestServer({
			subjectVerified: !flowNames.slice(0, 2).includes(name),
		});
		try {
			const variables = new Map([
				["BASE_URL", server.operatorUrl],
				["ADMIN_TOKEN", server.adminToken],
				["SUBJECT_EMAIL", server.subject],
				["ENDORSER_EMAIL", "endorser@example.com"],
			]);
			for (const line of lines) {
				await runCurlLine(line, server, variables);
			}
			if (name === "verify the subject by mail") {
				expect(server.subjects.verificationOf(server.subject)).toMatchObject({
					verified: true,
					challenge_method: "click_through_link",
				});
			}
			if (name === "solicit an endorsement") {
				expect(server.claims.list({ type: "endorsement" })).toMatchObject([
					{ attestation: { level: "email_attested" } },
				]);
			}
			if (name === "issue and revoke a reader token") {
				expect(server.tokens.list()).toMatchObject([
					{ token_id: variables.get("TOKEN_ID"), revoked: true },
				]);
			}
		} finally {
			await server.close();
		}
	});
});

function flows() {
	const blocks = [
		...reference().matchAll(/\x60\x60\x60sh\n# flow: ([^\n]+)\n([\s\S]*?)\n\x60\x60\x60/g),
	];
	const result = new Map<string, string[]>();
	for (const [, name = "", body = ""] of blocks) {
		if (result.has(name)) throw new Error(`Duplicate admin API flow: ${name}`);
		result.set(name, body.trim().split("\n").filter(Boolean));
	}
	return result;
}

// Interpret the documented curl subset and reject any option the runner cannot execute.
async function runCurlLine(
	line: string,
	server: Awaited<ReturnType<typeof buildTestServer>>,
	variables: Map<string, string>,
) {
	const command = /^curl -sS -X ([A-Z]+) "([^"]+)"(.*?) # (\d{3})(?: (mail|[A-Z_]+=\w+))?$/.exec(
		line,
	);
	if (!command) throw new Error(`Invalid documented curl command: ${line}`);
	const [, method = "", url = "", options = "", status, capture] = command;
	const expand = (value: string) =>
		value.replace(/\$([A-Z_]+)/g, (_, name: string) => {
			const replacement = variables.get(name);
			if (replacement === undefined) throw new Error(`Unbound flow variable: ${name}`);
			return replacement;
		});

	const headers = new Headers();
	let body: string | undefined;
	let remaining = options;
	while (remaining) {
		const option = /^ (-H|--data-raw) (?:"((?:[^"\\]|\\["\\])*)"|'([^']*)')/.exec(remaining);
		if (!option) throw new Error(`Unsupported curl options: ${remaining}`);
		const [, flag, doubleQuoted, singleQuoted = ""] = option;
		const value =
			doubleQuoted === undefined ? singleQuoted : expand(doubleQuoted.replace(/\\(["\\])/g, "$1"));
		if (flag === "-H") {
			const separator = value.indexOf(": ");
			if (separator < 1) throw new Error(`Invalid curl header: ${line}`);
			headers.append(value.slice(0, separator), value.slice(separator + 2));
		} else {
			if (body !== undefined) throw new Error(`Duplicate curl body: ${line}`);
			body = value;
		}
		remaining = remaining.slice(option[0].length);
	}

	const target = new URL(expand(url));
	expect(target.origin).toBe(server.operatorUrl);
	const path = target.pathname + target.search;
	const response = await server.rawFetch(path, { method, headers, body });
	expect(response.status, line).toBe(Number(status));

	if (target.pathname === "/admin/api/subject/verify/start") {
		// Both overrides are optional. The server would silently use its defaults for a typo.
		const payload = JSON.parse(body ?? "{}");
		expect(payload).toEqual({
			email: server.subject,
			method: "click_through_link",
		});
		for (const field of ["email", "method"]) {
			const refused = await server.rawFetch(path, {
				method,
				headers,
				body: JSON.stringify({ ...payload, [field]: false }),
			});
			expect(refused.status, `An invalid ${field} must be refused`).toBe(400);
		}
	}

	if (capture === "mail") {
		const link = lastLink(server);
		const challenge = new URL(link).searchParams.get("challenge");
		if (!challenge) throw new Error("The captured mail has no challenge");
		variables.set("MAIL_LINK", link);
		variables.set("CHALLENGE", challenge);
	} else if (capture) {
		const [variable = "", field = ""] = capture.split("=");
		const payload = (await response.json()) as Record<string, unknown>;
		const value = payload[field];
		if (typeof value !== "string") throw new Error(`Missing string response field: ${field}`);
		variables.set(variable, value);
	}
}
