// AnthropicLlm against a local stand-in for the Messages API: request shape and stop-reason handling.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod/v4";
import { selectLlm } from "../../../src/adapters/llm.js";

type Reply = { text: string; stop_reason: string };
let replies: Reply[];
let requests: any[];

const api = http.createServer((req, res) => {
	let body = "";
	req.on("data", (d) => {
		body += d;
	});
	req.on("end", () => {
		requests.push(JSON.parse(body));
		const { text, stop_reason } = replies.shift()!;
		res.writeHead(200, { "content-type": "application/json" });
		res.end(
			JSON.stringify({
				id: "msg_1",
				type: "message",
				role: "assistant",
				model: "m",
				content: text ? [{ type: "text", text }] : [],
				stop_reason,
				usage: { input_tokens: 1, output_tokens: 1 },
			}),
		);
	});
});

const previous = process.env.ANTHROPIC_BASE_URL;
beforeAll(async () => {
	await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
	process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
afterAll(async () => {
	if (previous === undefined) Reflect.deleteProperty(process.env, "ANTHROPIC_BASE_URL");
	else process.env.ANTHROPIC_BASE_URL = previous;
	await new Promise((r) => api.close(r));
});
beforeEach(() => {
	requests = [];
});

const llm = (env = {}) => selectLlm({ ANTHROPIC_API_KEY: "test", LLM_MODEL: "model-a", ...env })!;
const ask = { system: "s", user: "u", schema: z.object({ n: z.number() }) };

describe("AnthropicLlm", () => {
	it("is off without key or model, and takes model and effort from the environment", async () => {
		expect(selectLlm({ LLM_MODEL: "model-a" })).toBeUndefined();
		expect(selectLlm({ ANTHROPIC_API_KEY: "test" })).toBeUndefined();
		replies = [
			{ text: '{"n":1}', stop_reason: "end_turn" },
			{ text: '{"n":1}', stop_reason: "end_turn" },
		];
		await llm({ LLM_MODEL: "model-b" }).json(ask);
		await llm({ LLM_EFFORT: "low" }).json(ask);
		expect(requests[0].model).toBe("model-b");
		// WHY: some models reject the parameter, so it must be absent unless configured.
		expect(requests[0].output_config).not.toHaveProperty("effort");
		expect(requests[1].output_config.effort).toBe("low");
		expect(requests[1].output_config.format.type).toBe("json_schema");
	});

	it("resends once when the output did not match the schema", async () => {
		replies = [
			{ text: '{"n":', stop_reason: "schema_enforcement_failed" },
			{ text: '{"n":2}', stop_reason: "end_turn" },
		];
		expect(await llm().json(ask)).toEqual({ n: 2 });
	});

	it("fails instead of passing on refused, broken or cut-off output", async () => {
		replies = [{ text: "", stop_reason: "refusal" }];
		await expect(llm().json(ask)).rejects.toThrow("declined");
		replies = [
			{ text: '{"n":', stop_reason: "max_tokens" },
			{ text: '{"n":', stop_reason: "max_tokens" },
		];
		await expect(llm().json(ask)).rejects.toThrow("no usable JSON");
		replies = [{ text: "half an ans", stop_reason: "max_tokens" }];
		await expect(
			llm().text({ system: "s", messages: [{ role: "user", content: "q" }] }),
		).rejects.toThrow("no complete answer");
	});
});
