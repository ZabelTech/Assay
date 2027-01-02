// Simulate future calendar dates without changing timers or the monotonic clock.
const days = Number(process.env.FUTURE_DAYS ?? 0);
if (!Number.isFinite(days) || days < 0) {
	throw new Error("FUTURE_DAYS must be a finite, nonnegative number");
}

const installed = Symbol.for("assay.test.future-clock");
if (days > 0 && !globalThis[installed]) {
	const RealDate = Date;
	const now = () => RealDate.now() + days * 86_400_000;
	class FutureDate extends RealDate {
		constructor(...args) {
			super(...(args.length === 0 ? [now()] : args));
		}
		static now() {
			return now();
		}
	}
	globalThis.Date = new Proxy(FutureDate, {
		apply: () => new RealDate(now()).toString(),
	});
	globalThis[installed] = true;

	// Children that inherit the test environment must see the same date. A file URL encodes spaces.
	const option = `--import=${import.meta.url}`;
	const options = process.env.NODE_OPTIONS ?? "";
	if (!options.includes(option)) process.env.NODE_OPTIONS = `${options} ${option}`.trim();
}
