// The server says which build it is. Every place that reports a version must give
// the same string: the package version plus the first 12 characters of the build commit.
// WHY: without it nobody can tell whether a running server holds a given fix. An operator
// compares this string with the commit that was meant to be deployed.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildTestServer } from "../helpers/server.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
// Read here, not imported from the server, so that a wrong read in the server cannot agree with itself.
const PACKAGE_VERSION = (
	JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }
).version;
const COMMIT = "0123456789abcdef0123456789abcdef01234567";

async function reported(env: Record<string, string>) {
	const server = await buildTestServer({ env });
	try {
		const info = await server.request({
			method: "resources/read",
			params: { uri: "cairn://server_info" },
		});
		const init = await server.request({
			method: "initialize",
			params: {
				protocolVersion: "2025-06-18",
				capabilities: {},
				clientInfo: { name: "t", version: "1" },
			},
		});
		const health = await server.rawFetch("/healthz");
		return {
			serverInfo: JSON.parse(info.body.result.contents[0].text).implementation.version as string,
			initialize: init.body.result.serverInfo.version as string,
			healthStatus: health.status,
			healthBody: await health.text(),
		};
	} finally {
		server.close();
	}
}

describe("reported version", () => {
	it("is the package version plus 12 characters of the build commit, in all three places", async () => {
		const expected = `${PACKAGE_VERSION}+${COMMIT.slice(0, 12)}`;
		expect(await reported({ GIT_SHA: COMMIT })).toEqual({
			serverInfo: expected,
			initialize: expected,
			healthStatus: 200,
			healthBody: `ok ${expected}`,
		});
	});

	it("ends in +unknown when no build commit was passed in, so a working-tree build never looks like a release", async () => {
		const expected = `${PACKAGE_VERSION}+unknown`;
		expect(await reported({})).toEqual({
			serverInfo: expected,
			initialize: expected,
			healthStatus: 200,
			healthBody: `ok ${expected}`,
		});
	});

	it("no source file carries a version literal of its own", () => {
		// Walks the class: a fourth place that reports "0.0.0" by hand fails here.
		const hits: string[] = [];
		const walk = (dir: string) => {
			for (const name of readdirSync(dir)) {
				const path = join(dir, name);
				if (statSync(path).isDirectory()) walk(path);
				else if (name.endsWith(".ts") && /"\d+\.\d+\.\d+"/.test(readFileSync(path, "utf8")))
					hits.push(path.slice(ROOT.length));
			}
		};
		walk(join(ROOT, "server/src"));
		expect(hits).toEqual([]);
	});
});
