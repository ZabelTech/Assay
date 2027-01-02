import type { Hono } from "hono";
import type { LogLine } from "../app.js";
import type { IpGuardRepo } from "../storage/ip_guard.repo.js";
import type { MatchesRepo } from "../storage/matches.repo.js";

const tokens = (value: unknown) => (typeof value === "number" ? value : 0);

export function createCounters(startedAt: number) {
	const requests = { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0 };
	const model = {
		calls: 0,
		failed: 0,
		input_tokens: 0,
		output_tokens: 0,
		cache_read_tokens: 0,
		cache_write_tokens: 0,
	};
	let faults = 0;

	return {
		count(line: LogLine) {
			if (line.event === "request" && typeof line.status === "number") {
				const statusClass = `${Math.floor(line.status / 100)}xx`;
				if (Object.hasOwn(requests, statusClass)) requests[statusClass as keyof typeof requests]++;
			}
			if (
				line.event === "fault" ||
				line.event === "match bookkeeping failed" ||
				line.event === "daily job failed"
			) {
				faults++;
			}
			if (line.event !== "model_request") return;
			model.calls++;
			if (line.error !== undefined) {
				model.failed++;
				return;
			}
			model.input_tokens += tokens(line.input_tokens);
			model.output_tokens += tokens(line.output_tokens);
			model.cache_read_tokens += tokens(line.cache_read_tokens);
			model.cache_write_tokens += tokens(line.cache_write_tokens);
		},
		snapshot(now: number) {
			return {
				uptime_seconds: Math.max(0, Math.floor((now - startedAt) / 1_000)),
				since_start: { requests: { ...requests }, faults, model: { ...model } },
			};
		},
	};
}

export interface AdminStatsDeps {
	counters: ReturnType<typeof createCounters>;
	ipGuard: IpGuardRepo;
	matches: MatchesRepo;
	now: () => number;
	version: string;
}

export function mountAdminStatsRoute(app: Hono, deps: AdminStatsDeps): void {
	app.get("/admin/api/stats", (c) => {
		const now = deps.now();
		return c.json({
			version: deps.version,
			...deps.counters.snapshot(now),
			last_24_hours: {
				...deps.ipGuard.usageLast24Hours(now),
				answers: {
					used: deps.ipGuard.totalToday("answer", now),
					limit: deps.ipGuard.answerLimit(),
				},
			},
			submissions: deps.matches.submissionCounts(),
			database: deps.matches.databaseUsage(),
		});
	});
}
