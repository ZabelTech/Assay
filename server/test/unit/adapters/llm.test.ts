// AnthropicLlm against a local stand-in for the Messages API: request shape and stop-reason handling.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { selectLlm } from "../../../src/adapters/llm.js";
import type { Config } from "../../../src/config.js";

// The stand-in never answers a "hang" and fails on a "fault", like the API on a bad day.
type Reply =
	| { text: string; stop_reason: string; usage?: Record<string, number> }
	| "hang"
	| "fault";
let replies: Reply[];
let requests: any[];
let lines: Record<string, unknown>[];

const api = http.createServer((req, res) => {
	let body = "";
	req.on("data", (d) => {
		body += d;
	});
	req.on("end", () => {
		requests.push(JSON.parse(body));
		const reply = replies.shift()!;
		if (reply === "hang") return;
		if (reply === "fault") return res.writeHead(500, { "retry-after-ms": "1" }).end();
		const { text, stop_reason, usage } = reply;
		res.writeHead(200, { "content-type": "application/json" });
		res.end(
			JSON.stringify({
				id: "msg_1",
				type: "message",
				role: "assistant",
				model: "model-a-20270101",
				content: text ? [{ type: "text", text }] : [],
				stop_reason,
				usage: usage ?? { input_tokens: 1, output_tokens: 1 },
			}),
		);
	});
});

beforeAll(async () => {
	await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
	// The model client reads this name by itself.
	vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(api.address() as AddressInfo).port}`);
});
afterAll(async () => {
	vi.unstubAllEnvs();
	api.closeAllConnections();
	await new Promise((r) => api.close(r));
});
beforeEach(() => {
	requests = [];
	lines = [];
});

const runtime = { log: (line: Record<string, unknown>) => lines.push(line), now: Date.now };
const llm = (settings: Partial<Config["llm"]> = {}) =>
	selectLlm({ apiKey: "test", model: "model-a", ...settings }, runtime)!;
const ask = { system: "s", user: "u", schema: z.object({ n: z.number() }) };

describe("AnthropicLlm", () => {
	it("is off without key or model, and takes model and effort from the settings", async () => {
		expect(selectLlm({ model: "model-a" }, runtime)).toBeUndefined();
		expect(selectLlm({ apiKey: "test" }, runtime)).toBeUndefined();
		replies = [
			{ text: '{"n":1}', stop_reason: "end_turn" },
			{ text: '{"n":1}', stop_reason: "end_turn" },
		];
		await llm({ model: "model-b" }).json(ask);
		await llm({ effort: "low" }).json(ask);
		expect(requests[0].model).toBe("model-b");
		// WHY: some models reject the parameter, so it must be absent unless configured.
		expect(requests[0].output_config).not.toHaveProperty("effort");
		expect(requests[1].output_config.effort).toBe("low");
		expect(requests[1].output_config.format.type).toBe("json_schema");
	});

	it("resends once when the output did not match the schema", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		replies = [
			{ text: '{"n":', stop_reason: "schema_enforcement_failed" },
			{ text: '{"n":2}', stop_reason: "end_turn" },
		];
		expect(await llm().json(ask)).toEqual({ n: 2 });
		// WHY: a resend doubles the price of the step, so the operator has to see how often it happens.
		expect(warn).toHaveBeenCalledOnce();
		warn.mockRestore();
	});

	it("fails instead of passing on refused, broken or cut-off output", async () => {
		replies = [{ text: "", stop_reason: "refusal" }];
		await expect(llm().json(ask)).rejects.toThrow("declined");
		replies = Array(2).fill({ text: '{"n":"two"}', stop_reason: "end_turn" });
		await expect(llm().json(ask)).rejects.toThrow("no usable JSON");
		replies = [{ text: "half an ans", stop_reason: "max_tokens" }];
		await expect(
			llm().text({ system: "s", messages: [{ role: "user", content: "q" }] }),
		).rejects.toThrow("no complete answer");
	});

	it("sends a cut-off answer once only", async () => {
		// WHY: the same request would be cut off at the same place, for the full price again.
		replies = Array(2).fill({ text: '{"n":', stop_reason: "max_tokens" });
		await expect(llm().json(ask)).rejects.toThrow("cut off");
		expect(requests).toHaveLength(1);
	});

	it.each(["json", "text"] as const)("gives up a %s request when its signal ends", async (kind) => {
		// WHY: the deadline of an assessment is only as good as the request that obeys it.
		replies = ["hang", "hang", "hang"];
		const deadline = new AbortController();
		const { signal } = deadline;
		const call = (
			kind === "json"
				? llm().json({ ...ask, signal })
				: llm().text({ system: "s", messages: [{ role: "user", content: "q" }], signal })
		).then(
			() => "answered",
			() => "gave up",
		);
		// A deadline that ends before the request has arrived would show nothing.
		await vi.waitFor(() => expect(requests).toHaveLength(1), 5_000);
		deadline.abort();
		const outcome = await Promise.race([
			call,
			// Only ends a broken run.
			new Promise((r) => setTimeout(r, 2_000, "still waiting").unref()),
		]);
		expect(outcome).toBe("gave up");
		expect(requests).toHaveLength(1);
		expect(lines).toMatchObject([{ model: "model-a", error: "APIUserAbortError" }]);
	});

	it("tries a failing service three times in all", async () => {
		// WHY: the documented number of model requests a day counts three attempts for each.
		replies = Array(5).fill("fault");
		await expect(llm().json(ask)).rejects.toThrow("500");
		expect(requests).toHaveLength(3);
		expect(lines).toMatchObject([{ model: "model-a", error: "InternalServerError" }]);
	});

	it("logs one line per request with its tokens and none of its texts", async () => {
		// WHY: the bill is made of these tokens, also those of an answer that could not be used. The
		// texts hold a stranger's job description and the candidate's confidential entries.
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const usage = (n: number) => ({
			input_tokens: n + 1,
			output_tokens: n + 2,
			cache_read_input_tokens: n + 3,
			cache_creation_input_tokens: n + 4,
		});
		replies = [
			{ text: '{"n":"SECRET ANSWER"}', stop_reason: "end_turn", usage: usage(10) },
			{ text: '{"n":2}', stop_reason: "end_turn", usage: usage(20) },
			{ text: "SECRET ANSWER", stop_reason: "end_turn", usage: usage(30) },
		];
		const secret = { system: "SECRET SYSTEM", ref: "0123abcd" };
		await llm().json({ ...ask, ...secret, user: "SECRET USER", step: "judge" });
		await llm().text({
			...secret,
			messages: [{ role: "user", content: "SECRET USER" }],
			step: "chat",
		});
		const line = (step: string, n: number) => ({
			event: "model_request",
			ref: "0123abcd",
			step,
			model: "model-a-20270101",
			duration_ms: expect.any(Number),
			stop_reason: "end_turn",
			input_tokens: n + 1,
			output_tokens: n + 2,
			cache_read_tokens: n + 3,
			cache_write_tokens: n + 4,
		});
		expect(lines).toEqual([line("judge", 10), line("judge", 20), line("chat", 30)]);
		expect(JSON.stringify([lines, warn.mock.calls])).not.toContain("SECRET");
		warn.mockRestore();
	});

	it("bounds every answer and lets the service keep the system prompt", async () => {
		// WHY: the system prompt holds the whole profile. Kept, it costs a tenth in the next request.
		replies = [
			{ text: '{"n":1}', stop_reason: "end_turn" },
			{ text: "An answer.", stop_reason: "end_turn" },
		];
		await llm().json(ask);
		await llm().text({ system: "s", messages: [{ role: "user", content: "q" }] });
		for (const request of requests) {
			expect(request.max_tokens).toBe(16_000);
			expect(request.system).toEqual([
				{ type: "text", text: "s", cache_control: { type: "ephemeral" } },
			]);
		}
		expect(requests).toHaveLength(2);
	});
});
