// §10.2.2 — schema resource. Schema version + JSON-LD context.
import { readFileSync } from "node:fs";

// schemas/ lies at the repo root and is copied into the image. `src/resources` and `dist/resources`
// are equally deep, so one path fits tests and build. Read at module load without a fallback: a
// missing or broken file stops the start instead of serving an empty context.
const context: unknown = JSON.parse(
	readFileSync(new URL("../../../schemas/cairn-v0.context.json", import.meta.url), "utf8"),
);

export function readSchemaResource() {
	const payload = {
		schema_version: "cairn/0.1",
		context,
	};
	return {
		contents: [
			{
				uri: "cairn://schema",
				mimeType: "application/json",
				text: JSON.stringify(payload),
			},
		],
	};
}
