import { expect, it, vi } from "vitest";
import { composeApp } from "../../../src/compose.js";
import { loadConfig } from "../../../src/config.js";

it("deletes ended mail links while the server is idle and keeps newer requests", async () => {
	const day = 86_400_000;
	const start = Date.parse("2027-01-01T00:00:00Z");
	let now = start;
	const server = composeApp(
		loadConfig({
			DB_PATH: ":memory:",
			SUBJECT: "fixture@example.com",
			OPERATOR_URL: "https://test.invalid",
		}),
		{ now: () => now, dailyIntervalMs: 20, log: () => {} },
	);
	try {
		const { subjects } = server;
		const old = subjects.createEndorsementChallenge(
			{ endorser_email: "first@example.com", value: {} },
			now,
		);
		now = start + 25 * day;
		subjects.createChallenge(subjects.currentSubject(), now);
		now = start + 50 * day;
		const recent = subjects.createEndorsementChallenge(
			{ endorser_email: "second@example.com", value: {} },
			now,
		);
		const subjectRows = () =>
			server.db.prepare("SELECT count(*) AS n FROM subject_challenges").get();
		const solicitations = () =>
			subjects.listEndorsementSolicitations().map((row) => row.solicitation_id);
		expect(subjectRows()).toEqual({ n: 1 });
		expect(solicitations()).toEqual([old.solicitation_id, recent.solicitation_id]);

		// Advance with no HTTP request, newly issued link, or process restart to trigger cleanup.
		now = start + 61 * day;
		await vi.waitFor(() => {
			expect(subjectRows()).toEqual({ n: 0 });
			expect(solicitations()).toEqual([recent.solicitation_id]);
		});
	} finally {
		server.close();
	}
});
