// Limits and bans are keyed on the caller's address. Without a proxy header it comes from the
// socket, through a binding that the HTTP adapter owns. In-process tests never have a socket,
// so only a real listener can show that the binding is still there after an adapter upgrade.
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { clientIp } from "../../src/mcp/client_ip.js";

describe("client address on a real listener", () => {
	let stop: (() => Promise<void>) | undefined;
	afterEach(async () => {
		await stop?.();
		stop = undefined;
	});

	async function listen(trustedHeader?: string): Promise<string> {
		const app = new Hono();
		app.get("/address", (c) => c.text(clientIp(c, trustedHeader)));
		const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
		await new Promise((resolve) => server.once("listening", resolve));
		stop = () => new Promise((resolve) => server.close(() => resolve()));
		return `http://127.0.0.1:${(server.address() as AddressInfo).port}/address`;
	}

	it("is the socket address when no proxy header is trusted", async () => {
		const res = await fetch(await listen());
		expect(await res.text()).toBe("127.0.0.1");
	});

	it("ignores a forwarding header that the operator did not name", async () => {
		// WHY: a caller could otherwise choose its own limit key.
		const res = await fetch(await listen(), { headers: { "x-forwarded-for": "198.51.100.7" } });
		expect(await res.text()).toBe("127.0.0.1");
	});

	it("is the named proxy header when the operator trusts one", async () => {
		const res = await fetch(await listen("fly-client-ip"), {
			headers: { "fly-client-ip": "198.51.100.7" },
		});
		expect(await res.text()).toBe("198.51.100.7");
	});
});
