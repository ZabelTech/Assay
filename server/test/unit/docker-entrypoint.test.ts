// The image starts as root only to give /data to the user node, then becomes node.
// The script is run here with stand-ins for `id`, `find` and `setpriv` on PATH, so the order
// and the arguments are pinned without root and without docker. The container check proves the
// same on a real image, and there also that HOME is a directory the user can write.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../../../docker-entrypoint.sh", import.meta.url));
const FIX = "find /data ! -user node -exec chown -h node:node {} +";
const DROP = "setpriv --reuid=node --regid=node --init-groups";
const CLI = "node /app/server/dist/cli/index.js";

describe("docker-entrypoint.sh", () => {
	let dir: string;
	let log: string;

	// A stand-in appends one line with its name and arguments to the log file.
	function standIn(name: string, body: string) {
		const file = join(dir, name);
		writeFileSync(file, `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
		chmodSync(file, 0o755);
	}

	function run(uid: string, argv0: string, args: string[], find = "exit 0") {
		standIn("id", `echo ${uid}`);
		standIn("find", find);
		// Drops its own options, then runs the rest, as the real setpriv does.
		standIn("setpriv", 'while [ "${1#--}" != "$1" ]; do shift; done\nexec "$@"');
		standIn("target", `echo "HOME=$HOME" >> "${log}"`);
		standIn("node", "exit 0");
		let status = 0;
		try {
			execFileSync(argv0, args, {
				env: { PATH: `${dir}:/usr/bin:/bin`, HOME: "/root" },
				stdio: "pipe",
			});
		} catch (err) {
			status = (err as { status: number }).status;
		}
		return { status, lines: readFileSync(log, "utf8").trim().split("\n") };
	}

	function asCairn() {
		const link = join(dir, "cairn");
		symlinkSync(SCRIPT, link);
		return link;
	}

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "entrypoint-"));
		log = join(dir, "calls.log");
		writeFileSync(log, "");
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it("as root: gives /data to node first, then becomes node, then runs the command", () => {
		// WHY: a server that keeps running as root has write access to every private claim, and a
		// volume that stays root-owned stops the server from opening its database. `chown -h`
		// changes a link itself and never the file it points to.
		const { status, lines } = run("0", SCRIPT, ["target", "a", "b c"]);
		expect(status).toBe(0);
		expect(lines.slice(0, 4)).toEqual(["id -u", FIX, `${DROP} target a b c`, "target a b c"]);
		// HOME comes from the user database, so its value depends on the machine; it must not stay root's.
		expect(lines[4]).toMatch(/^HOME=(?!\/root$).+/);
		expect(lines).toHaveLength(5);
	});

	it("not as root: changes nothing and runs the command", () => {
		// WHY: `docker run --user node` and platforms that forbid root must still start.
		const { lines } = run("1000", SCRIPT, ["target", "x"]);
		expect(lines).toEqual(["id -u", "target x", "HOME=/root"]);
	});

	it("called as cairn by root: becomes node, runs the admin CLI, and changes no owner", () => {
		// WHY: `docker exec` and `fly ssh console` start as root while the server runs. The CLI must
		// not create root-owned files next to the database, and no change of owner may run then:
		// the server process owns /data and could swap a path for a link in between.
		const { lines } = run("0", asCairn(), ["backup", "/data/b.db"]);
		expect(lines).toEqual([
			"id -u",
			`${DROP} ${CLI} backup /data/b.db`,
			`${CLI} backup /data/b.db`,
		]);
	});

	it("called as cairn by node: runs the admin CLI", () => {
		// WHY: `docker run <image> cairn ...` reaches the link after the entry point has dropped root.
		const { lines } = run("1000", asCairn(), ["claim", "list"]);
		expect(lines).toEqual(["id -u", `${CLI} claim list`]);
	});

	it("stops when the ownership fix fails", () => {
		// WHY: fail loud. A server that starts on a volume it cannot write fails later and less clearly.
		const { status, lines } = run("0", SCRIPT, ["target"], "exit 1");
		expect(status).not.toBe(0);
		expect(lines).toEqual(["id -u", FIX]);
	});
});
