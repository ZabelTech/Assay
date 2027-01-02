// The same seed gives the same inputs on every machine. SEED=<number> tries other inputs.
export const SEED = Number(process.env.SEED ?? 20261230);

export function generator(seed: number) {
	let a = seed >>> 0;
	const next = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const int = (n: number) => Math.floor(next() * n);
	const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)] as T;
	const text = (alphabet: readonly string[], max: number) =>
		Array.from({ length: int(max + 1) }, () => pick(alphabet)).join("");
	return { next, int, pick, text };
}

// Collects the inputs that break a rule and shows the first few together with the seed.
export function failures() {
	const list: string[] = [];
	return {
		add: (line: string) => list.push(line),
		shown: () => (list.length === 0 ? [] : [`seed ${SEED}`, ...new Set(list)].slice(0, 6)),
	};
}
