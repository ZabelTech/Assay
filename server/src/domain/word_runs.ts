// Every run of `n` consecutive words inside any single string of `value`.
export function wordRuns(value: unknown, n: number): Set<string> {
	if (typeof value === "string") {
		const words = value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
		const runs = new Set<string>();
		for (let i = 0; i + n <= words.length; i++) runs.add(words.slice(i, i + n).join(" "));
		return runs;
	}
	if (value === null || typeof value !== "object") return new Set();
	return new Set(Object.values(value).flatMap((v) => [...wordRuns(v, n)]));
}

// Words that say nothing about a career, so a match on them means nothing.
export const FUNCTION_WORDS = new Set(
	"a an and any are as at be by can did do does for from has have he her him his how i in is it me my of on or our she that the their them they this to was we what when where which who with you your".split(
		" ",
	),
);
