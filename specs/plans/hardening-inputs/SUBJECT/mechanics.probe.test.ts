// Planning probe (not a control): shows that the storage and HTTP mechanics the briefs for SUBJECT
// and ENDORSE rely on work on today's schema and with the installed hono and better-sqlite3.
// Run inside a copy of the tree: npx vitest run --root server test/probe/mechanics.probe.test.ts
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { describe, expect, it } from "vitest";
import { ClaimsRepo } from "../../src/storage/claims.repo.js";
import { openDatabase } from "../../src/storage/db.js";
import { SubjectRepo } from "../../src/storage/subject.repo.js";

const DAY = 86_400_000;

describe("storage mechanics", () => {
	it("age limit inside the single UPDATE ... RETURNING, on the ISO text column", () => {
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		const { challenge } = subjects.createChallenge("alice@example.test", "click_through_link");
		const consume = (c: string, now: number) =>
			db
				.prepare(
					`UPDATE subject_challenges SET consumed = 1
					 WHERE challenge = ? AND consumed = 0 AND created_at > ?
					 RETURNING email, method`,
				)
				.get(c, new Date(now - DAY).toISOString());
		// 25 hours later: refused, and the row stays open (the refusal consumed nothing).
		expect(consume(challenge, Date.now() + 25 * 3_600_000)).toBeUndefined();
		expect(db.prepare(`SELECT consumed FROM subject_challenges WHERE challenge = ?`).get(challenge)).toEqual({ consumed: 0 });
		// 23 hours later: accepted once, then never again.
		expect(consume(challenge, Date.now() + 23 * 3_600_000)).toEqual({ email: "alice@example.test", method: "click_through_link" });
		expect(consume(challenge, Date.now() + 23 * 3_600_000)).toBeUndefined();
	});

	it("a newer challenge closes the older one with one UPDATE before the INSERT", () => {
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		const first = subjects.createChallenge("alice@example.test", "click_through_link").challenge;
		db.prepare(`UPDATE subject_challenges SET consumed = 1 WHERE consumed = 0`).run();
		const second = subjects.createChallenge("alice@example.test", "click_through_link").challenge;
		expect(subjects.consumeChallenge({ challenge: first })).toBeUndefined();
		expect(subjects.consumeChallenge({ challenge: second })?.email).toBe("alice@example.test");
	});

	it("a throw inside one transaction leaves the challenge open, also with the nested transaction of the claim rewrite", () => {
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		const claims = new ClaimsRepo(db);
		subjects.seedSubject("alice@example.test");
		subjects.markVerified("alice@example.test", { challenge_method: "click_through_link" });
		claims.insert({
			claim_id: "clm_1",
			subject: "alice@example.test",
			type: "skill",
			value: { name: "x" },
			attestation: { level: "self_attested" },
			visibility: "public",
			created_at: "2026-01-01T00:00:00.000Z",
			updated_at: "2026-01-01T00:00:00.000Z",
		} as never);
		const { challenge } = subjects.createChallenge("alice@new.test", "click_through_link");
		const complete = db.transaction((fail: boolean) => {
			const consumed = subjects.consumeChallenge({ challenge });
			if (!consumed) return false;
			subjects.markVerified(consumed.email, { challenge_method: consumed.method });
			claims.rewriteSelfAttestedSubject("alice@example.test", consumed.email);
			if (fail) throw new Error("planted failure in the last step");
			subjects.setCurrentSubject(consumed.email);
			return true;
		});
		expect(() => complete(true)).toThrow("planted failure");
		expect(db.prepare(`SELECT consumed FROM subject_challenges WHERE challenge = ?`).get(challenge)).toEqual({ consumed: 0 });
		expect(subjects.isVerified("alice@new.test")).toBe(false);
		expect(subjects.getCurrentSubject()).toBe("alice@example.test");
		expect(claims.get("clm_1")?.subject).toBe("alice@example.test");
		// The same link completes afterwards.
		expect(complete(false)).toBe(true);
		expect(subjects.getCurrentSubject()).toBe("alice@new.test");
		expect(claims.get("clm_1")?.subject).toBe("alice@new.test");
	});

	it("re-solicit can replace the challenge of a pending solicitation in place (primary key update)", () => {
		const db = openDatabase(":memory:");
		const subjects = new SubjectRepo(db);
		const { challenge, solicitation_id } = subjects.createEndorsementChallenge({
			endorser_email: "bob@acme.test",
			value: { endorser_name: "Bob", summary: "s" },
		});
		const info = db
			.prepare(`UPDATE endorsement_challenges SET challenge = ?, created_at = ? WHERE solicitation_id = ? AND consumed = 0`)
			.run("new-challenge-value", new Date().toISOString(), solicitation_id);
		expect(info.changes).toBe(1);
		expect(subjects.consumeEndorsementChallenge(challenge)).toBeUndefined();
		expect(subjects.consumeEndorsementChallenge("new-challenge-value")?.endorser_email).toBe("bob@acme.test");
		expect(subjects.listEndorsementSolicitations().length).toBe(1);
	});
});

describe("http mechanics", () => {
	const build = () => {
		const app = new Hono();
		let gets = 0;
		let posts = 0;
		app.get("/verify/subject", (c) => {
			gets++;
			return c.html("<p>page</p>");
		});
		app.post("/verify/subject", bodyLimit({ maxSize: 10_000 }), async (c) => {
			const form = await c.req.parseBody();
			posts++;
			return c.json({ challenge: form.challenge });
		});
		return { app, counts: () => ({ gets, posts }) };
	};

	it("HEAD runs the GET handler, so a GET handler that writes would write on HEAD", async () => {
		const { app, counts } = build();
		const res = await app.fetch(new Request("https://test.invalid/verify/subject?challenge=abc", { method: "HEAD" }));
		expect(res.status).toBe(200);
		expect(counts().gets).toBe(1);
	});

	it("a form POST to the full mailed address is parsed, and an oversized body is refused", async () => {
		const { app, counts } = build();
		const ok = await app.fetch(
			new Request("https://test.invalid/verify/subject", {
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://test.invalid" },
				body: new URLSearchParams({ challenge: "abc" }).toString(),
			}),
		);
		expect(await ok.json()).toEqual({ challenge: "abc" });
		const big = await app.fetch(
			new Request("https://test.invalid/verify/subject", {
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded" },
				body: `challenge=${"a".repeat(20_000)}`,
			}),
		);
		expect(big.status).toBe(413);
		expect(counts().posts).toBe(1);
	});
});
