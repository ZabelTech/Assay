// What a start of the server process prints and how it exits.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const dir = mkdtempSync(join(tmpdir(), "assay-start-"));
const children: ChildProcess[] = [];

type Run = { code: number | null; lines: string[] };
function start(env: Record<string, string>): Promise<Run> {
	const child = spawn(process.execPath, ["--import", "tsx", "server/src/index.ts"], {
		cwd: ROOT,
		env: { PATH: process.env.PATH ?? "", SUBJECT: "alice@example.com", PORT: "0", ...env },
		stdio: ["ignore", "pipe", "pipe"],
	});
	children.push(child);
	let out = "";
	return new Promise((done) => {
		const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
		const seen = (d: Buffer) => {
			out += d;
			if (/listening on/.test(out)) child.kill("SIGTERM");
		};
		child.stdout!.on("data", seen);
		child.stderr!.on("data", seen);
		child.on("exit", (code) => {
			clearTimeout(timer);
			done({ code, lines: out.split("\n").filter(Boolean) });
		});
	});
}

let bad: Run;
let noFolder: Run;
let good: Run;
beforeAll(async () => {
	[bad, noFolder, good] = await Promise.all([
		start({ DB_PATH: join(dir, "a.db"), PORT: "abc", MCP_PUBLIC: "1" }),
		start({ DB_PATH: join(dir, "missing", "b.db") }),
		start({ DB_PATH: join(dir, "c.db") }),
	]);
}, 60_000);
afterAll(() => {
	for (const c of children) c.kill("SIGKILL");
	rmSync(dir, { recursive: true, force: true });
});

describe("start of the server process", () => {
	it("prints two bad settings as two lines and no stack", () => {
		expect(bad.code).toBe(1);
		expect(bad.lines.filter((l) => l.startsWith("Configuration error:"))).toHaveLength(2);
		expect(bad.lines.filter((l) => /^\s+at /.test(l))).toEqual([]);
	});
	it("names DB_PATH when the database cannot be opened", () => {
		expect(noFolder.code).toBe(1);
		expect(noFolder.lines.filter((l) => l.includes("DB_PATH"))).toHaveLength(1);
	});
	it("prints the report and listens", () => {
		expect(good.lines.some((l) => l.startsWith("Mail is off"))).toBe(true);
		expect(good.lines).toContain("MCP answers callers without a token");
		expect(good.lines.some((l) => /listening on/.test(l))).toBe(true);
	});
});
