// The spec is what another implementer builds from. Each check fails when the reference server and
// the spec text disagree on something a client can observe, so neither can change alone.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getValueValidator } from "../../src/domain/validators.js";
import { CairnError, ERROR_CODES, type ErrorSymbol } from "../../src/mcp/errors.js";
import { buildTestServer } from "../helpers/server.js";

const ROOT = process.env.DOCS_REPO_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const spec = readFileSync(resolve(ROOT, "spec/cairn-v0.md"), "utf8");
const section = (from: string, to: string) => spec.slice(spec.indexOf(from), spec.indexOf(to));

describe("spec and reference server agree", () => {
	it("gives every standard claim type an example that the server accepts", () => {
		// WHY: a type without a value schema is implemented differently by every server (§6.2).
		const body = section("### 6.2 ", "### 6.3 ");
		const types = [...body.matchAll(/^#### `([a-z_]+)`$/gm)].map((m) => m[1]!);
		const examples = new Map<string, unknown>();
		for (const m of body.matchAll(/```json\n([\s\S]*?)\n```/g)) {
			const example = JSON.parse(m[1]!);
			examples.set(example.type, example.value);
		}
		const problems = types.filter((t) => !getValueValidator(t)?.safeParse(examples.get(t)).success);
		expect(problems).toEqual([]);
	});

	it("lists every protocol error code; any other code names its namespace", () => {
		// WHY: a client can only act on a code it can look up; §10.4 lets servers add codes only with data.namespace.
		const listed = Object.fromEntries(
			[...section("### 10.4 ", "## 11. ").matchAll(/^\|`(-32\d{3})`\|`([a-z_]+)`/gm)].map((m) => [m[2], Number(m[1])]),
		);
		expect(Object.keys(listed).length).toBeGreaterThanOrEqual(9);
		expect(ERROR_CODES).toMatchObject(listed);
		const unmarked = (Object.keys(ERROR_CODES) as ErrorSymbol[]).filter(
			(s) => !(s in listed) && ERROR_CODES[s] <= -32000 && ERROR_CODES[s] >= -32099 && !new CairnError(s).toRpcError().data?.namespace,
		);
		expect(unmarked).toEqual([]);
	});

	it("names the resource URIs and the MCP revision the server answers with", async () => {
		// WHY: §10.2 requires three resources; without their URIs no client can read them.
		const server = await buildTestServer();
		const list = await server.request({ method: "resources/list" });
		const init = await server.request({ method: "initialize", params: {} });
		const missing = [...list.body.result.resources.map((r: { uri: string }) => r.uri), init.body.result.protocolVersion].filter(
			(text: string) => !spec.includes(text),
		);
		expect(missing).toEqual([]);
	});
});
