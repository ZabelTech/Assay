// Fetches a URL a stranger typed into the open recruiter page. Only public addresses are reachable:
// the check runs inside the socket's own DNS lookup, so a name can't resolve to a public address for
// the check and to an internal one for the connection. Redirects are followed by hand for the same
// reason. Only the two web ports are reachable, so that a link can't knock on other services.
import { type LookupAddress, lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, type LookupFunction, isIP, isIPv4 } from "node:net";

export interface FetchedPage {
	body: Buffer;
	contentType: string;
}

export type PublicFetch = (url: string) => Promise<FetchedPage>;

export interface PublicFetchOptions {
	timeoutMs?: number; // for the whole fetch, redirects included
	ports?: number[];
	resolve?: typeof dnsLookup;
}

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 4;

const nonPublicV4 = new BlockList();
for (const [net, prefix] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 3],
] as const) {
	nonPublicV4.addSubnet(net, prefix, "ipv4");
}

// IPv6: only global unicast, minus the ranges inside it that embed or tunnel to other addresses.
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const nonPublicV6 = new BlockList();
nonPublicV6.addSubnet("2001::", 23, "ipv6");
nonPublicV6.addSubnet("2001:db8::", 32, "ipv6");
nonPublicV6.addSubnet("2002::", 16, "ipv6");

export function isPublicAddress(address: string): boolean {
	if (isIPv4(address)) return !nonPublicV4.check(address, "ipv4");
	return globalV6.check(address, "ipv6") && !nonPublicV6.check(address, "ipv6");
}

export function createPublicFetch(
	isAllowed: (address: string) => boolean = isPublicAddress,
	{ timeoutMs = 15_000, ports = [80, 443], resolve = dnsLookup }: PublicFetchOptions = {},
): PublicFetch {
	const lookup: LookupFunction = (hostname, options, callback) => {
		resolve(hostname, { ...options, all: true }, (err, found) => {
			const addresses = (found ?? []) as LookupAddress[];
			if (err) return callback(err, "", 4);
			const first = addresses[0];
			if (!first || !addresses.every((a) => isAllowed(a.address))) {
				return callback(new Error("address is not public"), "", 4);
			}
			if (options.all) return callback(null, addresses as never);
			callback(null, first.address, first.family);
		});
	};

	const once = (url: URL, signal: AbortSignal): Promise<FetchedPage | { redirect: string }> =>
		new Promise((resolve, reject) => {
			const host = url.hostname.replace(/^\[|\]$/g, "");
			// The lookup hook never runs for IP literals.
			if (isIP(host) && !isAllowed(host)) return reject(new Error("address is not public"));
			const request = (url.protocol === "https:" ? https : http).get(
				url,
				{
					// A new connection for every request: a kept one would skip the lookup and its check.
					agent: false,
					lookup,
					signal,
					headers: {
						"user-agent": "Mozilla/5.0 (compatible; AssayBot/0.1)",
						accept: "text/html,application/pdf;q=0.9,text/plain;q=0.8",
						"accept-encoding": "identity",
					},
				},
				(res) => {
					const status = res.statusCode ?? 0;
					if (status >= 300 && status < 400 && res.headers.location) {
						res.resume();
						return resolve({ redirect: res.headers.location });
					}
					if (status !== 200) {
						res.resume();
						return reject(new Error(`the site answered with status ${status}`));
					}
					const chunks: Buffer[] = [];
					let size = 0;
					res.on("data", (chunk: Buffer) => {
						size += chunk.length;
						if (size > MAX_BYTES) request.destroy(new Error("the page is too large"));
						else chunks.push(chunk);
					});
					res.on("end", () =>
						resolve({
							body: Buffer.concat(chunks),
							contentType: res.headers["content-type"] ?? "",
						}),
					);
					res.on("error", reject);
				},
			);
			request.on("error", reject);
		});

	return async (raw) => {
		let url = new URL(raw);
		const signal = AbortSignal.timeout(timeoutMs);
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			if (url.protocol !== "https:" && url.protocol !== "http:")
				throw new Error("only http(s) links work");
			const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
			if (!ports.includes(port)) throw new Error(`port ${port} is not allowed`);
			const result = await once(url, signal);
			if (!("redirect" in result)) return result;
			url = new URL(result.redirect, url);
		}
		throw new Error("too many redirects");
	};
}
