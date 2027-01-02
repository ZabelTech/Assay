// Simulate future calendar dates without changing timers or the monotonic clock.
const days = Number(process.env.FUTURE_DAYS ?? 0);
if (!Number.isFinite(days) || days < 0) {
	throw new Error("FUTURE_DAYS must be a finite, nonnegative number");
}

const installed = Symbol.for("assay.test.future-clock");
if (days > 0 && !globalThis[installed]) {
	const realDate = Date;
	const now = () => realDate.now() + days * 86_400_000;
	globalThis.Date = new Proxy(realDate, {
		apply: () => new realDate(now()).toString(),
		construct: (target, args, newTarget) =>
			Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget),
		get: (target, key, receiver) => (key === "now" ? now : Reflect.get(target, key, receiver)),
	});
	globalThis[installed] = true;

	// Children that inherit the test environment must see the same date. A file URL encodes spaces.
	const option = `--import=${import.meta.url}`;
	const options = process.env.NODE_OPTIONS ?? "";
	if (!options.includes(option)) process.env.NODE_OPTIONS = `${options} ${option}`.trim();
}
