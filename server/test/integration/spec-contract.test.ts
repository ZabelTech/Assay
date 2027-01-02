// The spec and the reference server must agree on what another implementation can exchange.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { CairnError, ERROR_CODES, type ErrorSymbol } from "../../src/domain/errors.js";
import {
	getValueValidator,
	parseAttestation,
	parseClaim,
	parseEvidence,
} from "../../src/domain/validators.js";
import { canonicalizeForHash } from "../../src/verification/endorser.js";
import { emailAttestedEndorsement, identityClaim } from "../fixtures/claims.js";
import { type TestServer, buildTestServer } from "../helpers/server.js";
import { StubLlm } from "../helpers/stub_llm.js";

const spec = new URL("../../../spec/cairn-v0.md", import.meta.url);

const numberedHeading = /^(#{2,6}) (\d+(?:\.\d+)*)(?:\. | )/;

async function readSection(number: string): Promise<string> {
	const input = createReadStream(spec, { encoding: "utf8", highWaterMark: 4096 });
	const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
	const section: string[] = [];
	let depth = 0;
	try {
		for await (const line of lines) {
			const heading = numberedHeading.exec(line);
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

const numberedHeadings = [
	"## 1. Overview",
	"### 1.1 Scope: cold-query only",
	"### 1.2 What is and is not in v0",
	"## 2. Conformance",
	"## 3. Terminology",
	"## 4. Identity",
	"### 4.1 Subject email verification",
	"### 4.2 Endorser identity",
	"### 4.3 Operator identity",
	"## 5. The Career Object",
	"## 6. Claims",
	"### 6.1 Common claim fields",
	"### 6.2 Standard claim types",
	"### 6.3 Custom claim types",
	"## 7. Attestation",
	"### 7.1 `self_attested`",
	"### 7.2 `email_attested`",
	"#### 7.2.1 Challenge methods",
	"### 7.3 `derived`",
	"### 7.4 Multiple attestations",
	"## 8. Evidence",
	"### 8.1 The evidence array",
	"### 8.2 The `url` evidence type",
	"### 8.3 The `document` evidence type",
	"### 8.4 The `image` evidence type",
	"### 8.5 The `screenshot` evidence type",
	"### 8.6 Multi-evidence corroboration",
	"## 9. Visibility and permissioning",
	"### 9.1 Tokenized endpoint URLs",
	"### 9.1.1 Token transport",
	"### 9.2 Token issuance is not a protocol primitive",
	"### 9.3 Revocation",
	"### 9.4 Audit logging",
	"### 9.5 Tokens in URLs: security considerations",
	"## 10. Protocol surface",
	"### 10.1 Tools",
	"#### 10.1.1 `query_career` (REQUIRED)",
	"#### 10.1.2 `list_claims` (REQUIRED)",
	"#### 10.1.3 `get_claim` (REQUIRED)",
	"### 10.2 Resources",
	"#### 10.2.1 `identity` (REQUIRED)",
	"#### 10.2.2 `schema` (REQUIRED)",
	"#### 10.2.3 `server_info` (REQUIRED)",
	"### 10.3 Server self-description",
	"#### 10.3.1 The `server_info` payload",
	"#### 10.3.2 What `server_info` does not contain",
	"### 10.4 Error model",
	"## 11. Versioning",
	"## 12. Security considerations",
	"## 13. Privacy considerations",
	"## 14. Open questions in v0",
	"## 15. Request for comments toward v0.1",
	"### 15.1 Decentralized Identifiers as canonical subject identity",
	"### 15.2 Subject signatures and canonicalization",
	"### 15.3 Source-verified attestation",
	"### 15.4 Issuer-attested via Verifiable Credentials",
	"### 15.5 Peer-attested via DID signatures",
	"### 15.6 Embedded document and image signature validation",
	"### 15.7 Signed JWT tokens with audience binding",
	"### 15.8 OAuth-based client identity",
	"### 15.9 DKIM-verified signed-reply email attestation",
	"### 15.10 Per-request nonces",
	"### 15.11 `verify_claim` tool",
	"## 16. References",
];

async function readNumberedHeadings(): Promise<string[]> {
	const input = createReadStream(spec, { encoding: "utf8" });
	const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
	const headings: string[] = [];
	for await (const line of lines) {
		if (numberedHeading.test(line)) headings.push(line);
	}
	return headings;
}

interface InputSchema {
	properties?: Record<string, InputSchema>;
	required?: string[];
	maximum?: number;
}

const fieldNames = (block: string) =>
	[...block.matchAll(/"([a-z_]+)"(\?)?\s*:/g)].map(
		([, name, optional]) => `${name}${optional ?? ""}`,
	);

const schemaFields = (schema: InputSchema): string[] =>
	Object.entries(schema.properties ?? {}).flatMap(([name, field]) => [
		`${name}${schema.required?.includes(name) ? "" : "?"}`,
		...schemaFields(field),
	]);

async function callTool(server: TestServer, name: string, args: Record<string, unknown>) {
	return await server.request({ method: "tools/call", params: { name, arguments: args } });
}

function fieldPaths(value: Record<string, unknown>, prefix = ""): string[] {
	return Object.entries(value).flatMap(([key, child]) => {
		const path = prefix + key;
		if (child && typeof child === "object" && !Array.isArray(child)) {
			return [path, ...fieldPaths(child as Record<string, unknown>, `${path}.`)];
		}
		return [path];
	});
}

describe("protocol surface and published guidance", () => {
	it("publishes all protocol error codes and namespaces implementation-specific ones", async () => {
		const section = await readSection("10.4");
		const rows = [...section.matchAll(/^\|`(-\d+)`\s*\|`([a-z_]+)`/gm)];
		const documented = Object.fromEntries(rows.map(([, code, name]) => [name, Number(code)]));
		expect(rows).toHaveLength(Object.keys(documented).length);
		expect(ERROR_CODES).toMatchObject(documented);
		for (const code of [-32700, -32600, -32601, -32603]) {
			expect(Object.values(documented)).toContain(code);
		}
		for (const [name, code] of Object.entries(ERROR_CODES)) {
			if (code >= -32099 && code <= -32000 && !(name in documented)) {
				const data = new CairnError(name as ErrorSymbol).toRpcError().data;
				expect(data?.namespace, name).toEqual(expect.stringMatching(/\S/));
			}
		}
	});

	it("documents resource addresses, content, revision and transport refusals in their own sections", async () => {
		const open = await buildTestServer({ claims: [identityClaim] });
		const closed = await buildTestServer({ mcpPublic: false });
		try {
			const listed = await open.request({ method: "resources/list" });
			const resources: { name: string; uri: string }[] = listed.body.result.resources;
			const subsections: Record<string, string> = {
				identity: "10.2.1",
				schema: "10.2.2",
				server_info: "10.2.3",
			};
			expect(resources.map(({ name }) => name).sort()).toEqual(Object.keys(subsections).sort());
			for (const { name, uri } of resources) {
				const body = await readSection(subsections[name]!);
				const read = await open.request({ method: "resources/read", params: { uri } });
				expect(read.status, name).toBe(200);
				const [content] = read.body.result.contents;
				expect(content.uri).toBe(uri);
				expect(body).toContain(`URI: \`${uri}\`.`);
				expect(body).toContain(`MIME type: \`${content.mimeType}\`.`);
				const keys = /^Payload keys: (.+)\.$/m.exec(body)?.[1];
				assert(keys, name);
				const documented = [...keys.matchAll(/`([a-z0-9_]+)`/g)].map(([, key]) => key);
				expect(documented.sort(), name).toEqual(Object.keys(JSON.parse(content.text)).sort());
			}

			const initialized = await open.request({ method: "initialize", params: {} });
			expect((await readSection("10")).split(/^### /m)[0]).toContain(
				`\`${initialized.body.result.protocolVersion}\``,
			);

			const mismatch = await open.rawFetch("/mcp?t=fixture-query", {
				method: "POST",
				headers: { authorization: "Bearer fixture-header" },
				body: "not JSON",
			});
			const missing = await closed.rawFetch("/mcp", { method: "POST", body: "not JSON" });
			const overLimit = await open.rawFetch("/mcp", {
				method: "POST",
				body: "a".repeat(1024 * 1024),
			});
			expect(missing.headers.get("www-authenticate")).toBe("Bearer");
			const errors = await readSection("10.4");
			for (const [response, status, symbol, message] of [
				[mismatch, 400, "token_mismatch", "tokens disagree across transport forms"],
				[missing, 401, "token_invalid", "this server requires a token"],
				[overLimit, 413, "malformed_input", "request body exceeds size limit"],
			] as const) {
				expect(response.status).toBe(status);
				expect(await response.json()).toEqual({
					jsonrpc: "2.0",
					id: null,
					error: { code: ERROR_CODES[symbol], message, data: { symbol } },
				});
				expect(errors).toContain(
					`|\`${status}\`|\`${symbol}\`|\`${ERROR_CODES[symbol]}\`|\`${message}\`|`,
				);
			}
		} finally {
			open.close();
			closed.close();
		}
	});

	it("describes every server_info field sent and requires only fields present in the response", async () => {
		const server = await buildTestServer();
		try {
			const response = await server.request({
				method: "resources/read",
				params: { uri: "cairn://server_info" },
			});
			const actual = fieldPaths(JSON.parse(response.body.result.contents[0].text)).sort();
			const section = await readSection("10.3.1");
			const rows = [...section.matchAll(/^\|`([a-z0-9_.]+)`\|(REQUIRED|OPTIONAL)\|/gm)];
			const fields = rows.map(([, field]) => field);
			expect(new Set(fields).size).toBe(fields.length);
			expect(fields).toEqual(expect.arrayContaining(actual));
			expect(actual).toEqual(
				expect.arrayContaining(
					rows.filter(([, , need]) => need === "REQUIRED").map(([, field]) => field),
				),
			);
		} finally {
			server.close();
		}
	});

	it("preserves the numbered headings that citations depend on", async () => {
		expect(await readNumberedHeadings()).toEqual(numberedHeadings);
	});

	it("keeps the security and privacy guidance and the open, resolved and future work entries", async () => {
		for (const [number, minimum, prefixes] of [
			[
				"12",
				13,
				[
					"All Cairn endpoints SHOULD serve over",
					"Servers SHOULD rate-limit unauthenticated `query_career` requests",
					"Servers SHOULD rate-limit document and image",
					"Content hashes on rich evidence (\u00a78.3,",
					"Screenshots provide no cryptographic guarantees and",
					"Derived claims (\u00a77.3) are server-mediated and",
					"Email-attested endorsements (\u00a77.2) depend on the",
					"v0 does not provide cryptographic protection",
					"Email compromise is identity hijack in",
					"Operator identity is unverified in v0.",
					"Server behavior declarations in `server_info.behaviors` \u2014",
					"Implementations SHOULD bound the size of",
				],
			],
			[
				"13",
				11,
				[
					"Career data is sensitive. Servers MUST",
					"Servers MUST log access to permissioned",
					"Servers MUST honor revocation of URL",
					"Rich evidence (documents, images, screenshots) carries",
					"Servers SHOULD strip GPS coordinates and",
					"Servers MUST NOT log full document",
					"Servers SHOULD support encrypted-at-rest storage of",
					"Querying agents SHOULD minimize the claims",
					"Endorsers' email addresses are personal data.",
					"The subject's email is a stable",
				],
			],
		] as const) {
			const section = await readSection(number);
			expect(section.match(/^- /gm)?.length, number).toBeGreaterThanOrEqual(minimum);
			for (const prefix of prefixes) expect(section, number).toContain(`\n- ${prefix}`);
		}

		const questions = (await readSection("14")).split("\nResolved in v0:\n");
		expect(questions).toHaveLength(2);
		const titles = (body: string) =>
			[...body.matchAll(/^\S+ \*\*(.+?)\*\*/gm)].map(([, title]) => title);
		expect(titles(questions[0]!)).toEqual([
			"Custom type registry.",
			"Resource vs. tool access.",
			"Verification freshness for email-attested claims.",
			"Single-use tokens.",
			"Derivation method vocabulary.",
			"Derived-claim freshness semantics.",
			"Audit-log retention semantics.",
		]);
		expect(titles(questions[1]!)).toEqual([
			"Per-field visibility within a claim",
			"`request_access` as a protocol tool",
			"Server-side trust signaling",
			"`query_career` output shape",
			"Endorser identity floor in v0",
			"Subject identity",
			"`availability` freshness",
			"`employment.end_date: null` ambiguity",
			"Token fan-out detection in v0",
		]);

		const future = await readSection("15");
		const entries = future.split(/^### 15\.\d+ /m).slice(1);
		expect(entries).toHaveLength(11);
		for (const entry of entries) {
			for (const label of ["Mechanism", "Value", "Open questions"]) {
				expect(entry).toContain(`\n**${label}.**`);
			}
		}
	});

	it("publishes the tool inputs and answer fields and explains stable listing and filtering", async () => {
		const claims = [
			{
				...identityClaim,
				claim_id: "clm_b",
				created_at: "2026-04-01T00:00:00Z",
				updated_at: "2026-04-03T00:00:00Z",
			},
			{
				...identityClaim,
				claim_id: "clm_a",
				created_at: "2026-04-01T00:00:00Z",
				updated_at: "2026-04-02T00:00:00Z",
			},
			{
				...identityClaim,
				claim_id: "clm_c",
				created_at: "2026-03-01T00:00:00Z",
				updated_at: "2026-04-04T12:00:00Z",
			},
		];
		const llm = new StubLlm();
		llm.careerAnswer = () => ({
			claim_ids: [claims[0]!.claim_id],
			text: "The name is in the profile.",
		});
		const open = await buildTestServer({ claims });
		const model = await buildTestServer({ claims, llm });
		try {
			const listing = await open.request({ method: "tools/list" });
			const tools: { name: string; inputSchema: InputSchema }[] = listing.body.result.tools;
			const sections: Record<string, string> = {
				query_career: "10.1.1",
				list_claims: "10.1.2",
				get_claim: "10.1.3",
			};
			expect(tools.map(({ name }) => name).sort()).toEqual(Object.keys(sections).sort());
			for (const tool of tools) {
				const section = await readSection(sections[tool.name]!);
				const shape = /^Input:\s*([\s\S]+?)^Output:/m.exec(section)?.[1];
				assert(shape, tool.name);
				expect(fieldNames(shape).sort(), tool.name).toEqual(schemaFields(tool.inputSchema).sort());
				const nested = /"client"\?:\s*\{([^}]+)\}/.exec(shape)?.[1];
				const client = tool.inputSchema.properties?.client;
				if (client) {
					assert(nested, "client input object");
					expect(fieldNames(nested).sort()).toEqual(schemaFields(client).sort());
				}
			}

			const queryDoc = await readSection("10.1.1");
			const output = /^Output:\s*([\s\S]+?)^```$/m.exec(queryDoc)?.[1];
			assert(output, "query_career output block");
			const documented = fieldNames(output).map((name) => name.replace(/\?$/, ""));
			for (const [server, question, expectedSelection] of [
				[model, "What name is stated?", "model"],
				[open, "identity", "keywords"],
				[open, "quartz", "keywords"],
			] as const) {
				const answer = await callTool(server, "query_career", { information_needed: question });
				expect(answer.body.result.selection.by).toBe(expectedSelection);
				expect(documented).toEqual(
					expect.arrayContaining(
						fieldPaths(answer.body.result)
							.filter((path) => !path.startsWith("visible_claims_by_type."))
							.map((path) => path.split(".").at(-1)),
					),
				);
				if (question === "quartz") {
					expect(answer.body.result.claims).toEqual([]);
					expect(answer.body.result.visible_claims_by_type).toEqual({ identity: 3 });
				}
			}

			const listDoc = await readSection("10.1.2");
			const listed = await callTool(open, "list_claims", { limit: 3 });
			const first = await callTool(open, "list_claims", { limit: 1 });
			const rows = [...listDoc.matchAll(/^\|`([a-z_]+)`\|(.+)\|$/gm)];
			const schema = tools.find(({ name }) => name === "list_claims")?.inputSchema;
			assert(schema, "list_claims input schema");
			expect(rows.map(([, field]) => field).sort()).toEqual(
				[...Object.keys(schema.properties ?? {}), ...Object.keys(first.body.result)].sort(),
			);

			const order =
				/^Order: ascending `(created_at|updated_at)`, then ascending `(claim_id)`\./m.exec(listDoc);
			assert(order, "documented listing order");
			const timestamp = order[1] as "created_at" | "updated_at";
			const expected = [...claims].sort(
				(a, b) => a[timestamp].localeCompare(b[timestamp]) || a.claim_id.localeCompare(b.claim_id),
			);
			const orderedIds = expected.map(({ claim_id }) => claim_id);
			const ids = (values: typeof claims) => values.map(({ claim_id }) => claim_id);
			expect(ids(listed.body.result.claims)).toEqual(orderedIds);

			let page = first.body.result;
			const pagedIds: string[] = [];
			for (let i = 0; i < claims.length; i++) {
				expect(page.claims).toHaveLength(1);
				pagedIds.push(...ids(page.claims));
				if (i < claims.length - 1) {
					expect(typeof page.next_cursor).toBe("string");
					page = (await callTool(open, "list_claims", { limit: 1, cursor: page.next_cursor })).body
						.result;
				}
			}
			expect(pagedIds).toEqual(orderedIds);
			expect(page).not.toHaveProperty("next_cursor");

			const since = rows.find(([, field]) => field === "since")?.[2];
			expect(since).toContain("`updated_at` at or after");
			for (const boundary of ["2026-04-03", "2026-04-03T02:00:00+02:00"]) {
				const filtered = await callTool(open, "list_claims", { since: boundary });
				expect(ids(filtered.body.result.claims)).toEqual(
					ids(expected.filter((claim) => claim.updated_at >= "2026-04-03T00:00:00Z")),
				);
			}
			const maximum = /Reference server page sizes: default (\d+), maximum (\d+)\./.exec(
				listDoc,
			)?.[2];
			expect(Number(maximum)).toBe(schema.properties?.limit?.maximum);
			const limitGood = await callTool(open, "list_claims", { limit: Number(maximum) });
			expect(limitGood.body.result.claims).toHaveLength(3);
			const limitBad = await callTool(open, "list_claims", { limit: Number(maximum) + 1 });
			expect(limitBad.body.error.data.symbol).toBe("malformed_input");
		} finally {
			open.close();
			model.close();
		}
	});
});
