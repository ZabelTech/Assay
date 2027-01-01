// The spec and the reference server must agree on what another implementation can exchange.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
	getValueValidator,
	parseAttestation,
	parseClaim,
	parseEvidence,
} from "../../src/domain/validators.js";
import { canonicalizeForHash } from "../../src/verification/endorser.js";
import { emailAttestedEndorsement, identityClaim } from "../fixtures/claims.js";

const spec = new URL("../../../spec/cairn-v0.md", import.meta.url);

async function readSection(number: string): Promise<string> {
	const input = createReadStream(spec, { encoding: "utf8", highWaterMark: 4096 });
	const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
	const section: string[] = [];
	let depth = 0;
	try {
		for await (const line of lines) {
			const heading = /^(#{2,6}) (\d+(?:\.\d+)*)(?:\. | )/.exec(line);
			if (depth) {
				if (heading && heading[1]!.length <= depth) break;
				section.push(line);
			} else if (heading?.[2] === number) {
				depth = heading[1]!.length;
				section.push(line);
			}
		}
	} finally {
		lines.close();
		input.destroy();
	}
	expect(section, `section ${number}`).not.toHaveLength(0);
	return section.join("\n");
}

const jsonBlocks = (body: string) => [...body.matchAll(/^```json\n([\s\S]+?)\n^```$/gm)];

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function serializeRfc8785(value: Json): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(serializeRfc8785).join(",")}]`;
	const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : Number(a > b)));
	return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${serializeRfc8785(item)}`).join(",")}}`;
}

function enumValues(issues: z.core.$ZodIssue[], field: string): unknown[] {
	return issues.flatMap((issue) => {
		if (issue.code === "invalid_union") {
			return issue.errors.flatMap((branch) => enumValues(branch, field));
		}
		if (issue.code === "invalid_value" && issue.path.length === 1 && issue.path[0] === field) {
			return issue.values;
		}
		return [];
	});
}

function valuesFromRefusal(parse: () => unknown, field: string): unknown[] {
	try {
		parse();
	} catch (error) {
		if (error instanceof z.ZodError) return enumValues(error.issues, field);
		throw error;
	}
	expect.unreachable(`the server accepted an unknown ${field}`);
}

describe("spec and reference server agree", () => {
	it("gives each standard type a complete example and describes the fields its validator keeps", async () => {
		// An example that validation silently strips can teach clients the wrong field names.
		const section = await readSection("6.2");
		const types = [...section.matchAll(/^#### `([a-z_]+)`\n([\s\S]*?)(?=^#### |$(?![\s\S]))/gm)];
		expect(types).toHaveLength(12);
		expect(new Set(types.map(([, type]) => type)).size).toBe(12);

		for (const typeSection of types) {
			const type = typeSection[1]!;
			const body = typeSection[2]!;
			const blocks = jsonBlocks(body);
			expect(blocks, type).toHaveLength(1);
			const example = JSON.parse(blocks[0]![1]!);
			expect(example.type, type).toBe(type);
			const schema = getValueValidator(type);
			assert(schema, `no validator for ${type}`);
			const value: Record<string, unknown> = example.value;
			expect(schema.parse(value), type).toEqual(value);
			const envelope = type === "endorsement" ? emailAttestedEndorsement : identityClaim;
			expect(parseClaim({ ...envelope, ...example }).value, type).toEqual(value);

			const rows = [
				...body.matchAll(/^\|\s*`([a-z_]+)`\s*\|[^|]+\|\s*(REQUIRED|RECOMMENDED|OPTIONAL)\s*\|/gm),
			];
			if (type === "preference") {
				expect(body).toMatch(/free-form/i);
				expect(Object.keys(value).length).toBeGreaterThan(0);
				expect(rows).toHaveLength(0);
				continue;
			}

			expect(schema).toBeInstanceOf(z.ZodObject);
			const keys = Object.keys((schema as z.ZodObject).shape).sort();
			expect(rows.map(([, field]) => field).sort(), type).toEqual(keys);
			expect(Object.keys(value).sort(), type).toEqual(keys);
			for (const [, field, required] of rows) {
				const withoutField = { ...value };
				Reflect.deleteProperty(withoutField, field!);
				// employment.end_date depends on status, so check those combinations below.
				if (type === "employment" && field === "end_date") {
					expect(required).toBe("OPTIONAL");
					continue;
				}
				expect(schema.safeParse(withoutField).success, `${type}.${field}`).toBe(
					required !== "REQUIRED",
				);
			}
			if (type === "employment") {
				const withoutEndDate = { ...value };
				Reflect.deleteProperty(withoutEndDate, "end_date");
				expect(schema.safeParse({ ...withoutEndDate, status: "ended" }).success).toBe(false);
				expect(schema.safeParse({ ...value, status: "ended", end_date: null }).success).toBe(false);
				expect(schema.safeParse({ ...value, status: "ended", end_date: "" }).success).toBe(false);
				expect(schema.safeParse({ ...value, status: "ended" }).success).toBe(true);
				expect(schema.safeParse({ ...value, status: "current" }).success).toBe(false);
				for (const status of ["current", "undisclosed"]) {
					expect(schema.safeParse({ ...withoutEndDate, status }).success).toBe(true);
					expect(schema.safeParse({ ...value, status, end_date: null }).success).toBe(true);
				}
				expect(schema.safeParse({ ...value, status: "undisclosed" }).success).toBe(true);
			}
		}
	});

	it("accepts each published attestation and evidence example without dropping any fields", async () => {
		// Readers should be able to copy any tagged example as a protocol object.
		for (const [section, parse, minimum] of [
			["7", parseAttestation, 3],
			["8", parseEvidence, 4],
		] as const) {
			const blocks = jsonBlocks(await readSection(section));
			expect(blocks.length, `JSON examples in §${section}`).toBeGreaterThanOrEqual(minimum);
			for (const [, block] of blocks) {
				const example = JSON.parse(block!);
				expect(parse(example)).toEqual(example);
			}
		}
	});

	it("matches the published payload hash to the server and an independent RFC 8785 serialization", async () => {
		// Sorting into an ordinary JS object can reorder integer-like property names again.
		const section = await readSection("7.2");
		const vector =
			/^```text\nvalue: (.+)\nserialization: (.+)\npayload_hash: (sha256:[a-f0-9]{64})\n^```$/m.exec(
				section,
			);
		assert(vector, "payload_hash test vector");
		const input = vector[1]!;
		const serialized = vector[2]!;
		const hash = vector[3]!;
		const value: Json = JSON.parse(input);
		expect(Object.keys(value ?? {})).toEqual(expect.arrayContaining(["10", "2"]));
		expect(serializeRfc8785(value)).toBe(serialized);
		expect(`sha256:${createHash("sha256").update(serialized, "utf8").digest("hex")}`).toBe(hash);
		expect(`sha256:${canonicalizeForHash(value)}`).toBe(hash);
	});

	it("names the visibility values and attestation levels the server accepts", async () => {
		// A client must learn every protocol level, and implementers must see local visibility separately.
		const section = await readSection("9");
		const overview = section.split(/^### /m)[0]!;
		const [protocol = "", informative] = overview.split(
			/^\*\*Informative: the reference server\*\*$/m,
		);
		expect(informative).toBeDefined();
		const visibility = [...protocol.matchAll(/^- \*\*`([a-z_]+)`\*\* — /gm)].map(
			([, value]) => value,
		);
		expect(visibility).toHaveLength(3);
		const local = /^The reference server uses `([a-z_]+)` as a local visibility value\b/m.exec(
			protocol,
		);
		assert(local, "local visibility value");
		visibility.push(local[1]!);
		expect(visibility.sort()).toEqual(
			valuesFromRefusal(
				() => parseClaim({ ...identityClaim, visibility: "none" }),
				"visibility",
			).sort(),
		);

		const attestation = await readSection("7");
		const levels = [...attestation.matchAll(/^### 7\.[1-3] `([a-z_]+)`$/gm)].map(
			([, level]) => level,
		);
		expect(levels).toHaveLength(3);
		expect(levels.sort()).toEqual(
			valuesFromRefusal(() => parseAttestation({ level: "none" }), "level").sort(),
		);
	});
});
