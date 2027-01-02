// The stop handler in this process. The process test proves that the entry file installs it; these
// cover the code that otherwise runs only in a child process, where the coverage gate cannot see it.
// No signal is sent or emitted: the test passes its own `on`, keeps the handler and calls it.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import type { MatchResult } from "../../src/match/evaluate.js";
import { installShutdown } from "../../src/shutdown.js";
import { openDatabase } from "../../src/storage/db.js";
import { MatchesRepo } from "../../src/storage/matches.repo.js";

function harness(running: () => number) {
	const calls: string[] = [];
	const handlers = new Map<string, () => void>();
	installShutdown({
		// The close callback fires at once: no connection is open.
		server: {
			close: (done?: (err?: Error) => void) => {
				calls.push("server.close");
				done?.();
				return undefined as never;
			},
			closeIdleConnections: () => {},
			closeAllConnections: () => {
				calls.push("closeAllConnections");
			},
		},
		running,
		failRunning: () => {
			calls.push("failRunning");
			return 0;
		},
		close: () => {
			calls.push("close");
		},
		graceMs: 60_000,
		log: () => {},
		exit: (code) => {
			calls.push(`exit ${code}`);
		},
		on: (signal, handler) => handlers.set(signal, handler),
	});
	return { calls, signal: (name: "SIGTERM" | "SIGINT") => handlers.get(name)?.() };
}

describe("stop handler", () => {
	it("marks, closes the database and only then exits with 0 when nothing is in flight", () => {
		// WHY: a write after the database is closed is lost, and so is one after the exit.
		const { calls, signal } = harness(() => 0);
		signal("SIGTERM");
		expect(calls).toEqual([
			"server.close",
			"closeAllConnections",
			"failRunning",
			"close",
			"exit 0",
		]);
	});

	it("exits with 1 on a second signal while it waits", async () => {
		// WHY: an operator who presses Ctrl-C twice wants out now, not after the grace period.
		let running = 1;
		const { calls, signal } = harness(() => running);
		signal("SIGINT");
		expect(calls).not.toContain("exit 0");
		signal("SIGINT");
		expect(calls.at(-1)).toBe("exit 1");
		// Let the waiting loop end, so that no timer outlives the test.
		running = 0;
		await vi.waitFor(() => expect(calls).toContain("exit 0"));
	});
});

describe("what the stop reads from the match table", () => {
	it("counts running assessments and says how many it marked", () => {
		// WHY: the stop waits while the count is above 0 and logs how many it cut off.
		const result: MatchResult = {
			title: "Engineer",
			company: null,
			overall: 50,
			summary: "invented",
			categories: [],
			requirements: [],
		};
		const db = openDatabase(":memory:");
		const repo = new MatchesRepo(db, {
			retentionDays: 90,
			maxDbBytes: 500 * 1024 ** 2,
			now: Date.now,
		});
		repo.create("job text one", { kind: "text" });
		repo.create("job text two", { kind: "text" });
		repo.finish(repo.create("job text three", { kind: "text" }), result, []);
		expect(repo.countRunning()).toBe(2);
		expect(repo.failInterrupted()).toBe(2);
		expect(repo.countRunning()).toBe(0);
		expect(repo.failInterrupted()).toBe(0);
		db.close();
	});
});

describe("fly.toml", () => {
	it("gives the machine at least 5 seconds more than the stop may take", () => {
		// WHY: a machine that is killed during the wait leaves assessments running and unmarked.
		const toml = readFileSync(new URL("../../../fly.toml", import.meta.url), "utf8");
		const kill = /^kill_timeout\s*=\s*"?(\d+)s?"?\s*$/m.exec(toml)?.[1];
		const grace = /^\s*SHUTDOWN_GRACE_SECONDS\s*=\s*"(\d+)"\s*$/m.exec(toml)?.[1];
		const seconds = grace ? Number(grace) : loadConfig({}).shutdownGraceMs / 1000;
		expect(kill, "fly.toml sets no kill_timeout in seconds").toBeDefined();
		expect(Number(kill)).toBeGreaterThanOrEqual(seconds + 5);
	});
});
