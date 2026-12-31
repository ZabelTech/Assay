// Shifts the clock of a Node process forward by FUTURE_DAYS days. Without the variable it does nothing.
// Loaded two ways: as a vitest setup file for the test workers, and through NODE_OPTIONS for the
// child processes that tests start, so that parent and child agree on the date.
// Not shifted: performance.now(), timers, the file system, and programs that are not Node.
// Date() called without `new` throws under the shift. No file under server/ does that today.
const days = Number(process.env.FUTURE_DAYS ?? "0");
if (!Number.isFinite(days) || days < 0)
	throw new Error(`FUTURE_DAYS must be a number of days, got "${process.env.FUTURE_DAYS}"`);
if (days > 0 && !globalThis.Date.__futureDays) {
	const offset = days * 86_400_000;
	const Real = globalThis.Date;
	class Future extends Real {
		constructor(...args) {
			if (args.length === 0) super(Real.now() + offset);
			else super(...args);
		}
		static now() {
			return Real.now() + offset;
		}
	}
	Future.__futureDays = days;
	globalThis.Date = Future;
	// A file URL holds no blank, so the option survives a checkout path with blanks in it.
	const flag = `--import=${import.meta.url}`;
	if (!(process.env.NODE_OPTIONS ?? "").includes(flag))
		process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} ${flag}`.trim();
}
