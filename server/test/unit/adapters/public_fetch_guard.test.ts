// The address check of the link fetcher. WHY: a stranger chooses the link. One internal answer among
// public ones or one forgotten range is a way into the private network.
import type { lookup } from "node:dns";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPublicFetch, isPublicAddress } from "../../../src/adapters/public_fetch.js";

describe("public fetch guard", () => {
	let port: number;
	const server = http.createServer((_req, res) => {
		res.writeHead(200, { "content-type": "text/html" }).end("hello");
	});
	beforeAll(async () => {
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
		port = (server.address() as AddressInfo).port;
	});
	afterAll(() => new Promise((r) => server.close(r)));

	// Stands in for the system resolver: one name, several answers. The tests ask for `localhost`, so
	// that a fetcher which ignores this stand-in still sends no lookup off the machine.
	const answers = (...addresses: string[]) =>
		((
			_hostname: string,
			_options: unknown,
			callback: (err: null, found: { address: string; family: number }[]) => void,
		) =>
			callback(
				null,
				addresses.map((address) => ({ address, family: 4 })),
			)) as unknown as typeof lookup;
	const loopbackOnly = (address: string) => address === "127.0.0.1";

	it("refuses a name when any one of its addresses is not allowed, whatever the order", async () => {
		for (const found of [
			["127.0.0.1", "10.0.0.1"],
			["10.0.0.1", "127.0.0.1"],
		]) {
			const fetchPage = createPublicFetch(loopbackOnly, {
				ports: [port],
				resolve: answers(...found),
			});
			await expect(fetchPage(`http://localhost:${port}/`), found.join()).rejects.toThrow(
				"not public",
			);
		}
		const allowed = createPublicFetch(loopbackOnly, {
			ports: [port],
			resolve: answers("127.0.0.1", "127.0.0.1"),
		});
		expect((await allowed(`http://localhost:${port}/`)).body.toString()).toBe("hello");
	});

	it("treats tunnel and documentation ranges inside global IPv6 as not public", () => {
		for (const ip of ["2001:0::1", "2001:db8::1", "2002:7f00:1::", "2001:1ff:ffff::1"])
			expect(isPublicAddress(ip), ip).toBe(false);
		for (const ip of ["2001:4860:4860::8888", "2606:4700::1111"])
			expect(isPublicAddress(ip), ip).toBe(true);
	});
});
