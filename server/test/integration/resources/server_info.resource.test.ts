// §10.3 — server_info: structured factual metadata. No free-text trust statements, no scalar scores.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

describe("§10.3 server_info resource", () => {
	let server: TestServer;
	beforeEach(async () => {
		server = await buildTestServer({});
	});
	afterEach(() => server.close());

	async function readInfo() {
		const res = await server.request({
			method: "resources/read",
			params: { uri: "cairn://server_info" },
		});
		expect(res.status).toBe(200);
		expect(res.body.result?.contents).toEqual([
			{ uri: "cairn://server_info", mimeType: "application/json", text: expect.any(String) },
		]);
		return JSON.parse(res.body.result.contents[0].text);
	}

	it("declares cairn/0.1 protocol_version", async () => {
		const info = await readInfo();
		expect(info.protocol_version).toBe("cairn/0.1");
	});

	it("declares the three required tools and three required resources", async () => {
		// The conformance metadata names the tools; resource discovery advertises the resource URIs.
		const info = await readInfo();
		expect(info.conformance.required_tools.sort()).toEqual([
			"get_claim",
			"list_claims",
			"query_career",
		]);
		const res = await server.request({ method: "resources/list" });
		expect(res.status).toBe(200);
		expect(res.body.result?.resources.map(({ uri }: { uri: string }) => uri).sort()).toEqual([
			"cairn://identity",
			"cairn://schema",
			"cairn://server_info",
		]);
	});

	it("enforces the three v0 attestation levels", async () => {
		const info = await readInfo();
		expect(info.conformance.attestation_levels_enforced.sort()).toEqual([
			"derived",
			"email_attested",
			"self_attested",
		]);
	});

	it("declares operator.type from the {hosted, self_hosted, experimental} enum", async () => {
		// WHY: §10.3.1 — operator.type MUST be one of three values; any other indicates misconfiguration.
		const info = await readInfo();
		expect(["hosted", "self_hosted", "experimental"]).toContain(info.operator.type);
	});

	it("does NOT contain free-text trust statements or about prose", async () => {
		// WHY: §10.3.2 — Servers MUST NOT include free-text "about us" or "trust statements" in server_info.
		// Trust is signaled through structure, not prose an LLM agent might credulously interpret.
		const info = await readInfo();
		expect(Object.keys(info).sort()).toEqual([
			"behaviors",
			"conformance",
			"extensions",
			"implementation",
			"operator",
			"protocol_version",
			"v0_1_extensions_supported",
		]);
		expect(Object.keys(info.operator).sort()).toEqual(["name", "type", "url"]);
		expect(Object.keys(info.implementation).sort()).toEqual([
			"name",
			"source_url",
			"vendor",
			"vendor_url",
			"version",
		]);
	});

	it("does NOT contain numerical trust scores or reliability ratings", async () => {
		// WHY: §10.3.2 — no scalar trust signals. Trust levels are determined by who attests, not by a number.
		const info = await readInfo();
		expect(info.protocol_version).toBe("cairn/0.1");
		const numbers: string[] = [];
		JSON.stringify(info, (field, value) => {
			if (typeof value === "number") numbers.push(field);
			return value;
		});
		expect(numbers).toEqual([]);
	});

	it("is returned without authentication", async () => {
		// WHY: §10.2.3 — server_info is REQUIRED and returned without auth.
		const info = await readInfo();
		expect(info.operator.url).toBe(server.operatorUrl);
	});
});
