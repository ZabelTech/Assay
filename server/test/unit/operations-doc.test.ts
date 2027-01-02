import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { COMMANDS } from "../../src/cli/index.js";

const docs = new URL("../../../docs/", import.meta.url);
const readDoc = (name: string) => readFileSync(new URL(name, docs), "utf8");

it("documents only command names the cairn CLI accepts", () => {
	const commands = new Set(COMMANDS.map(({ name }) => name));
	const blocks = [
		...readDoc("operations.md").matchAll(/^([ \t]*)```[^\n]*\n([\s\S]*?)^\1```[ \t]*$/gm),
	];
	const names = blocks.flatMap(([, , block = ""]) =>
		[...block.matchAll(/^[ \t]*cairn[ \t]+([^\n]+)/gm)].map(
			([, line = ""]) => line.trim().split(/\s+(?=[<\[>\-|;&])/, 1)[0] ?? "",
		),
	);
	expect(names.length).toBeGreaterThan(0);
	expect(names.filter((name) => !commands.has(name))).toEqual([]);
});

it("documents operator settings by the names in the configuration table", () => {
	const configuration = readDoc("configuration.md");
	const settings = new Set(
		[...configuration.matchAll(/^\| `([A-Z0-9_]+)` \|/gm)].map(([, setting]) => setting),
	);
	const otherSettings = new Map([
		["FLY_API_TOKEN", "the GitHub production environment deploy secret, read by the Fly step"],
		["NODE_OPTIONS", "set by the image to enable source maps"],
		["MALLOC_MMAP_THRESHOLD_", "set by the image so the allocator returns freed buffers"],
	]);
	const names = new Set(
		[...readDoc("operations.md").matchAll(/`([A-Z][A-Z0-9]*_[A-Z0-9_]*)`/g)].map(
			([, name = ""]) => name,
		),
	);
	expect(names.size).toBeGreaterThan(0);
	expect([...names].filter((name) => !settings.has(name) && !otherSettings.has(name))).toEqual([]);
});
