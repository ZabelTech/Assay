import { createHash, randomUUID } from "node:crypto";
import {
	appendFileSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { EvalResult } from "./run.js";

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export function casesHash(): string {
	const hash = createHash("sha256");
	for (const name of ["cases.ts", "graders.ts", "profile.ts", "thresholds.ts"]) {
		hash.update(readFileSync(new URL(name, import.meta.url)));
	}
	return hash.digest("hex");
}

export type PaidRun = Pick<
	EvalResult,
	"model" | "effort" | "snapshot_sha256" | "cases_sha256" | "calls" | "totals" | "passed"
> & {
	date: string;
	error?: string;
};

export function appendPaidRun(path: string, row: PaidRun) {
	appendFileSync(path, `${JSON.stringify(row)}\n`);
}

export function readPaidRuns(path: string | URL): PaidRun[] {
	return readFileSync(path, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));
}

export function writeLatest(folder: string, result: EvalResult) {
	mkdirSync(folder, { recursive: true });
	const temp = join(folder, `.latest-${randomUUID()}.json`);
	try {
		// Biome keeps short arrays of strings/numbers on one line. The reported model ids are keyed
		// by id so this is also the exact format written on a paid run.
		writeFileSync(temp, `${JSON.stringify(result, null, "\t")}\n`);
		renameSync(temp, join(folder, "latest.json"));
	} finally {
		rmSync(temp, { force: true });
	}
}
