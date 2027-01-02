// Every build report uses the same package version and build commit.
import { createRequire } from "node:module";

// The repository package is in the same relative location from server/src and server/dist.
const pkg = createRequire(import.meta.url)("../../package.json") as { version: string };

export function serverVersion(buildCommit: string | undefined): string {
	return `${pkg.version}+${buildCommit ? buildCommit.slice(0, 12) : "unknown"}`;
}
