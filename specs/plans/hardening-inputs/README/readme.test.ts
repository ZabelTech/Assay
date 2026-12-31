// The README is the first thing an integrator reads. If its example shows an answer the server
// never gives, the reader builds against something that does not exist. This test asks the server
// the README's own question on the fixture profile and compares the answer with the README.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { defaultClaims } from "../fixtures/claims.js";
import { buildTestServer } from "../helpers/server.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const readme = readFileSync(resolve(ROOT, "README.md"), "utf8");

// The text between a heading and the next heading of the same or a higher level.
function section(heading: string): string {
	const start = readme.indexOf(`\n${heading}\n`);
	if (start < 0) throw new Error(`README.md has no heading "${heading}"`);
	const level = heading.split(" ")[0]?.length ?? 2;
	const rest = readme.slice(start + heading.length + 2);
	const next = rest.search(new RegExp(`^#{1,${level}} `, "m"));
	return next < 0 ? rest : rest.slice(0, next);
}

// The JSON documents of a fenced block. Comment lines such as "// Input:" separate them.
function jsonDocuments(text: string): unknown[] {
	return [...text.matchAll(/```json\n([\s\S]*?)\n```/g)].flatMap((block) =>
		(block[1] ?? "")
			.split(/^\/\/.*$/m)
			.map((part) => part.trim())
			.filter(Boolean)
			.map((part) => JSON.parse(part)),
	);
}

describe("README.md", () => {
	it("shows the answer the server gives to its own example question", async () => {
		const [input, shown] = jsonDocuments(section("## How it works"));
		expect(input, "the example arguments").toBeTruthy();
		const server = await buildTestServer({ claims: defaultClaims });
		try {
			const res = await server.request({
				method: "tools/call",
				params: { name: "query_career", arguments: input },
			});
			expect(res.body.error).toBeUndefined();
			// The test helper has already put structuredContent in the place of result.
			const answer = res.body.result;
			// WHY: an example must not be a walk over nothing; an empty answer shows no claim shape.
			expect(answer.claims.length).toBeGreaterThan(0);
			expect(shown).toEqual(answer);
		} finally {
			server.close();
		}
	});
});
