import { randomBytes } from "node:crypto";
import type { Database } from "better-sqlite3";
import type { Hono } from "hono";
import { CairnError } from "../domain/errors.js";
import type { Claim, Visibility } from "../domain/types.js";
import type { ClaimsRepo } from "../storage/claims.repo.js";
import type { SubjectRepo } from "../storage/subject.repo.js";
import { readJsonObject } from "./body.js";

export interface AdminClaimDeps {
	db: Database;
	claims: ClaimsRepo;
	subjects: SubjectRepo;
}

export function mountAdminClaimRoutes(app: Hono, deps: AdminClaimDeps): void {
	app.post("/admin/api/claims", async (c) => {
		const body = await readJsonObject(c);
		rejectUnknownFields(body, ["type", "value", "visibility", "disclosure"]);
		const type = body.type;
		const value = body.value;
		if (typeof type !== "string") throw new CairnError("malformed_input", "type required");
		if (!value || typeof value !== "object") {
			throw new CairnError("malformed_input", "value required");
		}
		if (type.startsWith("x:")) {
			// #7: custom claim types (§6.3) are out of scope for the v0 admin API.
			throw new CairnError("malformed_input", "custom claim types (§6.3) are out of scope for v0");
		}
		const visibility = Object.hasOwn(body, "visibility")
			? (body.visibility as Visibility)
			: defaultVisibility(type);
		const now = new Date().toISOString();
		const claim = deps.db
			.transaction(() => {
				const created = deps.claims.insert({
					claim_id: `clm_${randomBytes(8).toString("hex")}`,
					subject: deps.subjects.currentSubject(),
					type,
					value: value as Claim["value"],
					attestation: { level: "self_attested" },
					visibility,
					disclosure: body.disclosure as string | undefined,
					created_at: now,
					updated_at: now,
				});
				c.var.audit({
					action: "claim.create",
					target: created.claim_id,
					details: { type: created.type, visibility: created.visibility },
				});
				return created;
			})
			.immediate();
		return c.json({ claim }, 201);
	});

	app.get("/admin/api/claims", (c) => {
		const type = c.req.query("type") ?? undefined;
		const rawLimit = c.req.query("limit");
		const limit = rawLimit === undefined ? undefined : Number(rawLimit);
		const cursor = c.req.query("cursor") ?? undefined;
		const claims = deps.claims.list({ type, limit, cursor });
		return c.json({ claims });
	});

	app.get("/admin/api/claims/:claim_id", (c) => {
		const claim = deps.claims.get(c.req.param("claim_id"));
		if (!claim) throw new CairnError("claim_not_found", "claim not found");
		return c.json({ claim });
	});

	app.put("/admin/api/claims/:claim_id", async (c) => {
		const id = c.req.param("claim_id");
		if (!deps.claims.get(id)) throw new CairnError("claim_not_found", "claim not found");

		const body = await readJsonObject(c);
		if (Object.keys(body).length === 0) throw new CairnError("malformed_input", "missing body");
		rejectUnknownFields(body, ["value", "visibility", "disclosure"]);

		const valueTouched = Object.hasOwn(body, "value");
		const updated = deps.db
			.transaction(() => {
				const changed = deps.claims.update(id, (existing) => {
					const next: Claim = { ...existing, updated_at: new Date().toISOString() };
					if (valueTouched) next.value = body.value as Claim["value"];
					if (Object.hasOwn(body, "visibility")) next.visibility = body.visibility as Visibility;
					if (Object.hasOwn(body, "disclosure")) {
						next.disclosure = (body.disclosure as string | null) ?? undefined;
					}
					return next;
				});
				if (!changed) throw new CairnError("claim_not_found", "claim not found");
				c.var.audit({
					action: "claim.update",
					target: changed.claim_id,
					details: {
						type: changed.type,
						visibility: changed.visibility,
						value_changed: valueTouched,
					},
				});
				return changed;
			})
			.immediate();
		return c.json({ claim: updated });
	});

	app.delete("/admin/api/claims/:claim_id", (c) => {
		const id = c.req.param("claim_id");
		deps.db
			.transaction(() => {
				if (!deps.claims.delete(id)) throw new CairnError("claim_not_found", "claim not found");
				c.var.audit({ action: "claim.delete", target: id });
			})
			.immediate();
		return c.body(null, 204);
	});
}

function rejectUnknownFields(body: Record<string, unknown>, allowed: string[]): void {
	const unknown = Object.keys(body).filter((field) => !allowed.includes(field));
	if (unknown.length)
		throw new CairnError("malformed_input", `unknown field: ${unknown.join(", ")}`);
}

function defaultVisibility(type: string): Visibility {
	// #7: `compensation` defaults to `private`; everything else to `permissioned`.
	return type === "compensation" ? "private" : "permissioned";
}
