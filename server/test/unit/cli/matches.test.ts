import { join } from "node:path";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { type Config, loadConfig } from "../../../src/config.js";
import type { Claim, Visibility } from "../../../src/domain/types.js";
import type { MatchResult } from "../../../src/match/evaluate.js";
import { CLI_NOW, callCli, cliFiles } from "../../helpers/cli.js";
import { type TestServer, buildTestServer } from "../../helpers/server.js";

const { cleanup, dir, file } = cliFiles();
afterAll(cleanup);
const AT = new Date(CLI_NOW).toISOString();
const JOB = "Invented job marker: maintain a test service.";
const QUESTION = "Invented question marker: when do you start?";
const EARLIER =
	"1 public entries were written with the earlier text; read them with cairn match show";
const HIDDEN = /\b1\b.*\bhidden\b.*cairn match list/;
const RESULT: MatchResult = {
	title: "Test engineer",
	company: null,
	overall: 50,
	summary: "A test assessment.",
	categories: [],
	requirements: [],
};

let seq = 0;
let s: TestServer;
let config: Config;

beforeEach(async () => {
	const env = { DB_PATH: join(dir, `matches-${++seq}.db`), SUBJECT: "alice@example.com" };
	config = loadConfig(env);
	s = await buildTestServer({ env, subjectVerified: true, now: () => CLI_NOW });
});
afterEach(() => s.close());

function cli(...argv: string[]) {
	// Open the database separately while the server keeps its connection.
	return callCli(argv, { config });
}

function claim(claim_id: string, visibility: Visibility = "permissioned"): Claim {
	return s.claims.insert({
		claim_id,
		visibility,
		subject: s.subject,
		type: "narrative",
		value: { text: "Maintained a test service." },
		disclosure: "Has service maintenance experience.",
		attestation: { level: "self_attested" },
		created_at: AT,
		updated_at: AT,
	});
}

function submission(title: string, used?: Claim) {
	const match_id = s.matches.create(JOB, { kind: "text" });
	s.matches.finish(match_id, { ...RESULT, title }, used ? [[used.claim_id, used.visibility]] : []);
	s.matches.addExchange(match_id, QUESTION, "The test answer.", []);
	const public_id = s.matches.show(match_id)?.public_id;
	expect(public_id).toBeTruthy();
	return { match_id, public_id: public_id! };
}

async function highscores(): Promise<string[]> {
	const res = await s.rawFetch("/api/highscores");
	expect(res.status).toBe(200);
	return ((await res.json()) as { id: string }[]).map((row) => row.id);
}

function show(id: string) {
	const r = cli("match", "show", id);
	expect(r.code, r.stderr.join("\n")).toBe(0);
	expect(r.stderr).toEqual([]);
	return JSON.parse(r.stdout.join("\n"));
}

it("shows the job and conversation by either id before and after a used claim hides the entry", async () => {
	const used = claim("clm_used");
	const ids = submission("Engineer", used);
	const fields = {
		...ids,
		kind: "text",
		job_text: JOB,
		messages: [
			{ role: "user", content: QUESTION },
			{ role: "assistant", content: "The test answer." },
		],
	};
	expect(await highscores()).toEqual([ids.public_id]);
	for (const id of Object.values(ids)) {
		expect(show(id)).toMatchObject({ ...fields, state: "published" });
	}
	s.claims.delete(used.claim_id);
	expect(await highscores()).toEqual([]);
	for (const id of Object.values(ids)) {
		expect(show(id)).toMatchObject({ ...fields, state: "hidden" });
	}
});

it("shows a failed entry with its error escaped in JSON", () => {
	const id = s.matches.create(JOB, { kind: "text" });
	const error = "Test failure\nwith an escape \u001b";
	s.matches.fail(id, error);
	const r = cli("match", "show", id);
	expect(r.code).toBe(0);
	expect(r.stdout.join("\n")).not.toContain("\u001b");
	expect(JSON.parse(r.stdout.join("\n"))).toMatchObject({ error, status: "failed", state: null });
});

it("lists submission metadata without printing a raw escape character", () => {
	const title = "Engineer \u001b[31m";
	const ids = submission(title);
	const r = cli("match", "list");
	expect(r.code).toBe(0);
	expect(r.stderr).toEqual([]);
	expect(r.stdout).toHaveLength(1);
	expect(r.stdout[0]).not.toContain("\u001b");
	expect(JSON.parse(r.stdout[0]!)).toEqual({
		...ids,
		created_at: AT,
		status: "done",
		state: "published",
		title,
		company: null,
		score: 50,
		kind: "text",
		url: null,
		source_stored: true,
	});
	expect(s.adminAudit.list()).toEqual([]);
});

it("leaves a running submission running when listing and lets the operator remove it", () => {
	const id = s.matches.create(JOB, { kind: "url", url: "https://example.org/job" });
	const r = cli("match", "list");
	expect(r.code).toBe(0);
	expect(JSON.parse(r.stdout[0]!)).toMatchObject({ match_id: id, status: "running", state: null });
	expect(s.matches.get(id)?.status).toBe("running");
	expect(cli("match", "remove", id)).toEqual({ code: 0, stdout: [`removed ${id}`], stderr: [] });
	expect(s.matches.show(id)).toBeUndefined();
});

it.each(["match_id", "public_id"] as const)(
	"removes only the addressed submission and closes both links when called by %s",
	async (key) => {
		const first = submission("First job");
		const second = submission("Second job");
		expect(await highscores()).toEqual([second.public_id, first.public_id]);

		expect(cli("match", "remove", first[key])).toEqual({
			code: 0,
			stdout: [`removed ${first[key]}`],
			stderr: [],
		});
		expect(await highscores()).toEqual([second.public_id]);
		expect((await s.rawFetch(`/api/highscores/${first.public_id}`)).status).toBe(404);
		expect((await s.rawFetch(`/api/match/${first.match_id}`)).status).toBe(404);
		expect(s.matches.show(second.match_id)).toMatchObject(second);
		expect(s.adminAudit.list()).toEqual([]);
	},
);

it.each(["show", "remove"])(
	"reports an unknown submission on match %s without claiming success",
	(verb) => {
		expect(cli("match", verb, "nosuchid")).toEqual({
			code: 1,
			stdout: [],
			stderr: ["match nosuchid not found"],
		});
	},
);

it.each(["update", "remove", "import"])(
	"reports exactly one newly hidden entry after claim %s, despite an existing hidden entry",
	async (verb) => {
		const old = claim("clm_old");
		submission("Already hidden", old);
		s.claims.delete(old.claim_id);
		const used = claim("clm_used");
		const { public_id } = submission("About to hide", used);
		expect(await highscores()).toEqual([public_id]);

		const args = {
			update: [used.claim_id, file({ visibility: "private" })],
			remove: [used.claim_id],
			import: [file([{ ...used, visibility: "private" }])],
		}[verb]!;
		const r = cli("claim", verb, ...args);
		expect(r.code).toBe(0);
		expect(r.stderr).toHaveLength(1);
		expect(r.stderr[0]).toMatch(HIDDEN);
		expect(await highscores()).toEqual([]);
		if (verb === "import") {
			expect(cli("claim", verb, ...args)).toMatchObject({ code: 0, stderr: [] });
		}
		expect(
			cli(
				"claim",
				"add",
				file({
					type: "narrative",
					value: { text: "An unrelated detail." },
					visibility: "public",
				}),
			),
		).toMatchObject({ code: 0, stderr: [] });
		expect(s.adminAudit.list()).toEqual([]);
	},
);

it("counts new hidden IDs when one import also restores another submission", async () => {
	const nowHidden = claim("clm_hides");
	const thenHidden = claim("clm_restores");
	const first = submission("Will be hidden", nowHidden);
	const second = submission("Will be restored", thenHidden);
	s.claims.insert({ ...thenHidden, visibility: "private" });
	expect(await highscores()).toEqual([first.public_id]);

	const r = cli("claim", "import", file([{ ...nowHidden, visibility: "private" }, thenHidden]));
	expect(r.code).toBe(0);
	expect(r.stderr).toHaveLength(1);
	expect(r.stderr[0]).toMatch(HIDDEN);
	expect(await highscores()).toEqual([second.public_id]);
});

it.each([
	["value", { value: { text: "Updated service experience." } }],
	["evidence", { evidence: [{ type: "url", url: "https://example.org/source" }] }],
	["wording", { disclosure: "Has operated other systems." }],
	["wording removal", { disclosure: null }],
])(
	"reports the public entry that used the earlier %s without taking it down",
	async (_label, patch) => {
		const used = claim("clm_used");
		const { public_id } = submission("Available after update", used);
		submission("Unrelated entry");
		const before = await highscores();
		expect(before).toContain(public_id);

		const r = cli("claim", "update", used.claim_id, file(patch));
		expect(r.code).toBe(0);
		expect(r.stderr).toEqual([EARLIER]);
		expect(await highscores()).toEqual(before);
	},
);

it("prints no earlier-text notice for an unused claim, a no-op or a visibility-only edit", () => {
	const used = claim("clm_used");
	const unused = claim("clm_unused");
	submission("An existing assessment", used);
	for (const [id, patch] of [
		[unused.claim_id, { value: { text: "An unrelated update." } }],
		[used.claim_id, { value: used.value }],
		[used.claim_id, { visibility: "public" }],
	] as const) {
		expect(cli("claim", "update", id, file(patch))).toMatchObject({ code: 0, stderr: [] });
	}
});
