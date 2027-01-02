// A decision that is not written down is argued again, or reversed without anyone noticing.
// This check keeps the records in docs/decisions/ complete in form: every record says what was
// decided, why, what was not chosen and what follows, and the index lists every record. Decisions
// that do not shape the system stand as rows of one record; each row needs its reason too.
// It reads files only.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const DIR = join(ROOT, "docs/decisions");
const SECTIONS = ["Context", "Decision", "Options not taken", "Consequences"];
// WHY: a walk over zero files would pass. The first set holds 12 decisions with a record of their
// own and 31 decisions as rows of one table record.
const MIN_RECORDS = 13;
const MIN_ROWS = 31;
const TABLE_HEAD = "| Subject | Rule | Reason | Option not taken |";
// WHY: a heading with nothing under it records nothing.
const MIN_SECTION_CHARS = 40;

function recordFiles(): string[] {
	if (!existsSync(DIR)) return [];
	return readdirSync(DIR)
		.filter((name) => /^\d{4}-[a-z0-9-]+\.md$/.test(name))
		.sort();
}

describe("decision records", () => {
	it("has a complete record for every decision", () => {
		const files = recordFiles();
		expect(files.length, "records in docs/decisions").toBeGreaterThanOrEqual(MIN_RECORDS);
		const numbers = files.map((name) => name.slice(0, 4));
		// WHY: a gap or a number used twice means that a record was lost or that a citation is ambiguous.
		const expected = files.map((_, i) => String(i + 1).padStart(4, "0"));
		expect(numbers, "record numbers run from 0001 without a gap").toEqual(expected);
		const problems: string[] = [];
		for (const name of files) {
			const text = readFileSync(join(DIR, name), "utf8");
			const number = name.slice(0, 4);
			if (!new RegExp(`^# ${number}\\. \\S`).test(text))
				problems.push(`${name}: first line is not "# ${number}. <title>"`);
			if (!/^- Date: \d{4}-\d{2}-\d{2}$/m.test(text))
				problems.push(`${name}: no "- Date: YYYY-MM-DD" line`);
			const status = /^- Status: (Accepted|Proposed|Replaced by (\d{4}))$/m.exec(text);
			if (!status) problems.push(`${name}: status is not Accepted, Proposed or "Replaced by NNNN"`);
			else if (status[2] && !numbers.includes(status[2]))
				problems.push(`${name}: replaced by a record that does not exist`);
			const headings = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
			if (headings.join("|") !== SECTIONS.join("|"))
				problems.push(`${name}: sections are ${headings.join(", ")}`);
			for (const section of SECTIONS) {
				const body = text.split(`## ${section}\n`)[1]?.split(/^## /m)[0] ?? "";
				if (body.replace(/\s+/g, " ").trim().length < MIN_SECTION_CHARS)
					problems.push(`${name}: "${section}" says nothing`);
			}
			// WHY: a record outlives the files it speaks of, so it links other records only. Every other
			// path stands in code marks, and removing a file cannot break a record.
			for (const link of text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
				const target = link[1] ?? "";
				if (/^[a-z]+:/.test(target)) continue;
				const path = resolve(DIR, target);
				if (dirname(path) !== DIR || !existsSync(path))
					problems.push(`${name}: link to ${target} is no link to a record`);
			}
			if (/\/tmp\/|\/home\//.test(text)) problems.push(`${name}: names a path on one machine`);
		}
		expect(problems).toEqual([]);
	});

	it("gives every decision in a table its rule, its reason and the option not taken", () => {
		const problems: string[] = [];
		const subjects: string[] = [];
		for (const name of recordFiles()) {
			const table = readFileSync(join(DIR, name), "utf8").split(`${TABLE_HEAD}\n`)[1];
			// The rows end at the first line that is no row; the first one is the separator.
			const lines = table?.split("\n") ?? [];
			const end = lines.findIndex((line) => !line.startsWith("|"));
			for (const line of lines.slice(1, end < 0 ? undefined : end)) {
				const [subject = "", ...rest] = line
					.split(/(?<!\\)\|/)
					.slice(1, -1)
					.map((cell) => cell.trim());
				subjects.push(subject);
				if (!subject || rest.length !== 3 || rest.some((cell) => cell.length < 15))
					problems.push(`${name}: row "${subject}" lacks a rule, a reason or an option`);
			}
		}
		expect(problems).toEqual([]);
		// WHY: a later record names the row it replaces by its subject.
		expect(new Set(subjects).size, "each subject once").toBe(subjects.length);
		expect(subjects.length, "decisions in tables").toBeGreaterThanOrEqual(MIN_ROWS);
	});

	it("lists every record in the index, and nothing else", () => {
		const files = recordFiles();
		const index = existsSync(join(DIR, "README.md"))
			? readFileSync(join(DIR, "README.md"), "utf8")
			: "";
		const listed = [...index.matchAll(/\]\((\d{4}-[a-z0-9-]+\.md)\)/g)].map((m) => m[1]).sort();
		expect(listed).toEqual(files);
	});
});
