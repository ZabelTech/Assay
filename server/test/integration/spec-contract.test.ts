// The spec is what another implementer builds from. Each check fails when the reference server and
// the spec text disagree on something a client can observe, so neither can change alone.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getValueValidator } from "../../src/domain/validators.js";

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

});
