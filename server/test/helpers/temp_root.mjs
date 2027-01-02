import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

export default function setup(project) {
	const root = mkdtempSync(resolve(tmpdir(), "assay-test-run-"));
	const names = ["TMPDIR", "TMP", "TEMP"];
	const original = names.map((name) => process.env[name]);
	for (const name of names) process.env[name] = root;
	project.provide("temporaryRoot", root);

	return () => {
		rmSync(root, { recursive: true, force: true });
		for (const [index, name] of names.entries()) {
			const value = original[index];
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	};
}
