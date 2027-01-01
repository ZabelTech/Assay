// The server can move to a new address without breaking the links people hold: requests to a host
// name it had before get a permanent redirect to the same path at the operator's address.
// WHY 308 and not 301: a client repeats a 308 with the same method and body, so a POST to an old
// MCP address or the form of a mailed page does not turn into a GET.
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { describe, expect, it } from "vitest";
import { buildTestServer } from "../helpers/server.js";

const NEW = "https://new.example";
const OLD = ["old.example", "older.example"];

async function start(oldHosts: string[] = OLD, mcpPublic = true) {
	return buildTestServer({
		env: { OPERATOR_URL: NEW, OLD_HOSTS: oldHosts.join(","), MCP_PUBLIC: String(mcpPublic) },
	});
}

describe("requests to a host name the server had before", () => {
	it("go to the same path and query at the operator's address, for every method", async () => {
		const { app } = await start();
		for (const host of OLD) {
			for (const method of ["GET", "HEAD", "POST", "PUT", "DELETE"]) {
				for (const path of [
					"/",
					"/api/highscores?x=1&y=%2Fa%20b",
					"/mcp?t=abc",
					"/mcp/t/abc",
					"/none",
				]) {
					const res = await app.request(`https://${host}${path}`, { method });
					expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 308`);
					expect(res.headers.get("location")).toBe(`${NEW}${path}`);
				}
			}
		}
		const preflight = await app.request("https://old.example/mcp", {
			method: "OPTIONS",
			headers: { origin: NEW, "access-control-request-method": "POST" },
		});
		expect(preflight.status).toBe(308);
		expect(preflight.headers.get("location")).toBe(`${NEW}/mcp`);
	});

	it("are answered before a body or a credential is read, on a closed server too", async () => {
		const { app } = await start(OLD, false);
		let pulled = 0;
		const body = new ReadableStream(
			{
				pull(controller) {
					pulled += 1;
					controller.enqueue(new Uint8Array(1024));
					if (pulled > 64) controller.close();
				},
			},
			{ highWaterMark: 0 },
		);
		const res = await app.request("https://old.example/mcp", {
			method: "POST",
			headers: { authorization: "Bearer not-a-token" },
			body,
			duplex: "half",
		} as RequestInit);
		expect(res.status).toBe(308);
		expect(pulled).toBe(0);
	});

	it("still get the health check, because the platform asks it under any name", async () => {
		const { app } = await start();
		const res = await app.request("https://old.example/healthz");
		expect(res.status).toBe(200);
		expect(await res.text()).toMatch(/^ok/);
	});

	it("never leave the operator's address, whatever the request holds", async () => {
		// WHY: a redirect that a caller can steer lends the candidate's name to a phishing page.
		const { app } = await start();
		for (const path of [
			"//evil.example/x",
			"/\\evil.example/x",
			"/@evil.example",
			"/%2f%2fevil.example",
			"/x?next=https://evil.example",
		]) {
			const res = await app.request(`https://old.example${path}`, {
				headers: { "x-forwarded-host": "evil.example", forwarded: "host=evil.example" },
			});
			expect(res.status, path).toBe(308);
			expect(new URL(res.headers.get("location") ?? "").origin, path).toBe(NEW);
		}
	});

	it("are recognised by the Host header of a real connection, with a port and in any case", async () => {
		const { app } = await start();
		const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
		try {
			await new Promise<void>((done) => server.once("listening", () => done()));
			const port = (server.address() as AddressInfo).port;
			const ask = (host: string, path = "/a?b=c") =>
				new Promise<string>((done, fail) => {
					const socket = connect(port, "127.0.0.1", () =>
						socket.write(
							`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nX-Forwarded-Host: old.example\r\nConnection: close\r\n\r\n`,
						),
					);
					let text = "";
					socket.on("data", (chunk) => {
						text += chunk;
					});
					socket.on("end", () => done(text));
					socket.on("error", fail);
				});
			const moved = await ask("OLD.example:8080");
			expect(moved).toMatch(/^HTTP\/1\.1 308 /);
			expect(moved).toMatch(/\r\nlocation: https:\/\/new\.example\/a\?b=c\r\n/i);
			expect(await ask("old.example", "/a?")).toMatch(
				/\r\nlocation: https:\/\/new\.example\/a\?\r\n/i,
			);
			// A header that the caller can set does not decide.
			expect(await ask("new.example")).toMatch(/^HTTP\/1\.1 404 /);
		} finally {
			await new Promise((done) => server.close(done));
		}
	});
});

describe("requests to any other host name", () => {
	it("are served: the redirect leads to an address that redirects no further", async () => {
		const { app } = await start();
		for (const host of [
			"new.example",
			"sub.old.example",
			"old.example.evil.example",
			"localhost",
		]) {
			const res = await app.request(`https://${host}/`);
			expect(res.status, host).toBe(200);
		}
		for (const host of OLD) {
			const first = await app.request(`https://${host}/`);
			const second = await app.request(first.headers.get("location") ?? "");
			expect(second.status, host).toBe(200);
		}
	});

	it("are all served when no old name is set", async () => {
		const { app } = await start([]);
		expect((await app.request("https://old.example/")).status).toBe(200);
	});
});
