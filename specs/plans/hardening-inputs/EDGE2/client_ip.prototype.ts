// The address limits and bans are keyed on.
import { isIPv4, isIPv6 } from "node:net";
import type { Context } from "hono";

export function clientIp(c: Context, trustedHeader: string | undefined): string {
	const fromHeader = trustedHeader ? c.req.header(trustedHeader) : undefined;
	const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
	return normalizeIp(fromHeader ?? incoming?.socket?.remoteAddress ?? "unknown");
}

// IPv6 customers get at least a /64 each, so a single address is no useful identity: key on the /64.
export function normalizeIp(raw: string): string {
	const ip = raw.trim().toLowerCase();
	if (isIPv4(ip) || !isIPv6(ip)) return ip;
	// A dotted tail is the last two groups written another way.
	const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
	const hex = dotted
		? `${dotted[1]}${((Number(dotted[2]) << 8) | Number(dotted[3])).toString(16)}:${((Number(dotted[4]) << 8) | Number(dotted[5])).toString(16)}`
		: ip;
	const [head = "", tail] = hex.split("::");
	const left = head.split(":").filter(Boolean);
	const right = (tail ?? "").split(":").filter(Boolean);
	const groups = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right].map((g) =>
		Number.parseInt(g, 16),
	);
	// An IPv4 address that arrived in IPv6 clothing is the same client as the plain one.
	if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
		const [hi = 0, lo = 0] = groups.slice(6);
		return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
	}
	return `${groups
		.slice(0, 4)
		.map((g) => g.toString(16))
		.join(":")}::/64`;
}
