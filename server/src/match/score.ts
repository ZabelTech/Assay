// Verdicts → numbers. Deterministic on purpose: the model judges single requirements, code adds up.
export const CATEGORIES = {
	skills: "Technical skills",
	experience: "Experience & seniority",
	leadership: "Leadership & collaboration",
	domain: "Domain knowledge",
	conditions: "Working conditions",
} as const;

export type Category = keyof typeof CATEGORIES;
export type Verdict = "met" | "partial" | "no_evidence" | "conflict";

export interface JudgedRequirement {
	id: string;
	text: string;
	category: Category;
	priority: "must" | "nice";
	verdict: Verdict;
	claim_ids: string[];
}

const POINTS: Record<Verdict, number> = { met: 1, partial: 0.5, no_evidence: 0, conflict: 0 };
const WEIGHT = { must: 2, nice: 1 };

// 0–100, or null when there is nothing to score.
export function scoreOf(requirements: JudgedRequirement[]): number | null {
	const total = requirements.reduce((sum, r) => sum + WEIGHT[r.priority], 0);
	if (total === 0) return null;
	const earned = requirements.reduce((sum, r) => sum + WEIGHT[r.priority] * POINTS[r.verdict], 0);
	return Math.round((earned / total) * 100);
}
