// The one reader of an admin request body, so that no handler reads a field of null.
import type { Context } from "hono";
import { CairnError } from "../domain/errors.js";

// No body counts as {}: several routes have a default for every field.
export async function readJsonObject(c: Context): Promise<Record<string, unknown>> {
	const text = await c.req.text();
	if (text === "") return {};
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		throw new CairnError("malformed_input", "the body is not JSON");
	}
	if (typeof body !== "object" || body === null || Array.isArray(body)) {
		throw new CairnError("malformed_input", "the body must be a JSON object");
	}
	return body as Record<string, unknown>;
}
