// The address limits and bans are keyed on.
import { isIPv4, isIPv6 } from "node:net";
import type { Context } from "hono";

export function clientIp(c: Context, trustedHeader: string | undefined): string {
	const fromHeader = trustedHeader ? c.req.header(trustedHeader) : undefined;
	const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
		?.incoming;
	return normalizeIp(fromHeader ?? incoming?.socket?.remoteAddress ?? "unknown");
}

// IPv6 customers get at least a /64 each, so a single address is no useful identity: key on the /64.
export function normalizeIp(raw: string): string {
	const ip = raw.trim().toLowerCase();
	const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1];
	if (mapped) return mapped;
	if (isIPv4(ip) || !isIPv6(ip)) return ip;
	const [head = "", tail] = ip.split("::");
	const left = head.split(":").filter(Boolean);
	const right = (tail ?? "").split(":").filter(Boolean);
	const groups = [
		...left,
		...Array(Math.max(0, 8 - left.length - right.length)).fill("0"),
		...right,
	];
	return `${groups
		.slice(0, 4)
		.map((g) => Number.parseInt(g, 16).toString(16))
		.join(":")}::/64`;
}
