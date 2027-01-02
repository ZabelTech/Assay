// The claims table itself refuses a claim the code does not know.
//
// WHY: ClaimsRepo.insert checks every claim, but a script, a second program or a later statement can
// write the table without it. Readers filter on the column and answer from the JSON body. A row whose
// column says "public" and whose body says "private" would hand a private claim to a stranger.
import type { Database as DB } from "better-sqlite3";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/storage/db.js";
import { STEPS, migrate } from "../../../src/storage/migrations/index.js";
import {
	applyThrough,
	databaseBefore,
	queryPlan,
	removeTempDatabases,
	schemaOf,
	tableRows,
	tempDatabasePath,
} from "../../helpers/schema.js";

const STEP = "admin-claims-table-rules";
const COLUMNS = ["claim_id", "subject", "type", "visibility", "created_at", "updated_at"] as const;
type Row = Record<(typeof COLUMNS)[number], string>;

const row: Row = {
	claim_id: "clm_a",
	subject: "alice@example.com",
	type: "narrative",
	visibility: "public",
	created_at: "2026-01-01T00:00:00.000Z",
	updated_at: "2026-01-02T00:00:00.000Z",
};
const bodyOf = (r: Row, extra: Record<string, unknown> = {}) => ({
	...r,
	value: { text: "canary-5512" },
	attestation: { level: "self_attested" },
	...extra,
});
const write = (db: DB, r: Row, body: unknown, verb = "INSERT") =>
	db
		.prepare(`${verb} INTO claims (${COLUMNS.join(", ")}, body) VALUES (?, ?, ?, ?, ?, ?, ?)`)
		.run(...COLUMNS.map((c) => r[c]), typeof body === "string" ? body : JSON.stringify(body));

// Each entry breaks one rule and no other.
const typo = { ...row, visibility: "Private" };
const refused: Record<string, [Row, unknown]> = {
	"a visibility outside the four levels": [typo, bodyOf(typo)],
	"the attestation level derived": [row, bodyOf(row, { attestation: { level: "derived" } })],
	"an attestation level nobody knows": [row, bodyOf(row, { attestation: { level: "signed" } })],
	"a body without an attestation": [row, bodyOf(row, { attestation: undefined })],
	"a body that is not JSON": [row, "{"],
	...Object.fromEntries(
		COLUMNS.flatMap((c) => [
			[
				`a ${c} that differs between column and body`,
				[row, bodyOf(row, { [c]: c === "visibility" ? "private" : "other" })],
			],
			[`a body without ${c}`, [row, bodyOf(row, { [c]: undefined })]],
		]),
	),
};

afterEach(removeTempDatabases);

describe("a new database", () => {
	for (const [name, [r, body]] of Object.entries(refused)) {
		it(`refuses ${name}, also in INSERT OR REPLACE`, () => {
			const db = openDatabase(":memory:");
			write(db, row, bodyOf(row));
			const before = tableRows(db).claims;
			expect(() => write(db, r, body, "INSERT OR REPLACE")).toThrow(
				/CHECK constraint failed|malformed JSON/,
			);
			expect(tableRows(db).claims).toEqual(before);
			db.close();
		});
	}

	it("refuses an UPDATE of the column alone", () => {
		const db = openDatabase(":memory:");
		write(db, { ...row, visibility: "private" }, bodyOf({ ...row, visibility: "private" }));
		expect(() => db.prepare("UPDATE claims SET visibility = 'public'").run()).toThrow(
			/CHECK constraint failed/,
		);
		db.close();
	});

	it("stores every level the code knows", () => {
		const db = openDatabase(":memory:");
		for (const visibility of ["public", "permissioned", "confidential", "private"])
			for (const level of ["self_attested", "email_attested"]) {
				const r = { ...row, claim_id: `clm_${visibility}_${level}`, visibility };
				write(db, r, bodyOf(r, { attestation: { level } }));
			}
		expect(tableRows(db).claims).toHaveLength(8);
		db.close();
	});
});

describe(`step ${STEP}`, () => {
	it("keeps every row byte for byte and in its order, and both indexes", () => {
		const db = databaseBefore(STEP);
		// Written out of key order, with an offset and an unusual key order: the step copies, it does not tidy.
		const b = { ...row, claim_id: "clm_b", created_at: "2026-01-01T02:00:00+02:00" };
		write(db, b, `{"value": {"z":1,"a":2}, ${JSON.stringify(bodyOf(b)).slice(1)}`);
		write(db, row, bodyOf(row));
		const rows = tableRows(db).claims;
		const indexes = [...schemaOf(db)].filter(([name]) => name.startsWith("idx_claims"));
		applyThrough(db, STEP);
		expect(tableRows(db).claims).toEqual(rows);
		expect([...schemaOf(db)].filter(([name]) => name.startsWith("idx_claims")).sort()).toEqual(
			indexes.sort(),
		);
		expect(indexes).toHaveLength(2);
		expect(queryPlan(db, "SELECT body FROM claims ORDER BY created_at, claim_id").join()).toMatch(
			/idx_claims_created/,
		);
		db.close();
	});

	for (const [name, [r, body]] of Object.entries(refused)) {
		it(`changes nothing and names the claim when one row has ${name}`, () => {
			const db = databaseBefore(STEP);
			write(db, { ...row, claim_id: "clm_fine" }, bodyOf({ ...row, claim_id: "clm_fine" }));
			write(db, r, body);
			const [rows, schema] = [tableRows(db), schemaOf(db)];
			let message = "";
			try {
				applyThrough(db, STEP);
			} catch (err) {
				message = (err as Error).message;
			}
			expect(message).toMatch(/clm_a \(/);
			expect(message).not.toContain("clm_fine");
			expect(message).not.toContain("canary-5512");
			expect(tableRows(db)).toEqual(rows);
			expect(schemaOf(db)).toEqual(schema);
			db.close();
		});
	}

	it("names a claim whose id holds a line break in one line", () => {
		// WHY: the message goes to a log. An id could otherwise write a log line of its own.
		const db = databaseBefore(STEP);
		const r = { ...typo, claim_id: "clm_a\nclm_b" };
		write(db, r, bodyOf(r));
		expect(() => applyThrough(db, STEP)).toThrow(
			/^1 stored claims .*: clm_a clm_b \(visibility\)\..*$/,
		);
		db.close();
	});

	it("names every claim that breaks a rule, and the start is refused", () => {
		const path = tempDatabasePath();
		const old = new Database(path);
		migrate(
			old,
			STEPS.slice(
				0,
				STEPS.findIndex((s) => s.name === STEP),
			),
			() => {},
		);
		for (const claim_id of ["clm_1", "clm_2", "clm_3"])
			write(old, { ...typo, claim_id }, bodyOf({ ...typo, claim_id }));
		old.close();
		expect(() => openDatabase(path, () => {})).toThrow(/^3 stored claims .*clm_1 .*clm_2 .*clm_3 /);
		const after = new Database(path, { readonly: true });
		expect((after.prepare("SELECT count(*) AS n FROM claims").get() as { n: number }).n).toBe(3);
		after.close();
	});
});
