// Run from the repository root with Node 22: npx tsx <this file>. Reads files only.
// The import paths are the ones of December 2026; adjust them if a module has moved.
import { join } from "node:path";
const ROOT = process.cwd();
import { createHash } from "node:crypto";
const { canonicalizeForHash } = await import(join(ROOT, "server/src/verification/endorser.ts"));
// RFC 8785 serialisation written directly: keys sorted by UTF-16 code units, ES number/string forms.
function jcs(v: any): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(jcs).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jcs(v[k])).join(",") + "}";
}
const h = (s: string) => createHash("sha256").update(s).digest("hex");
for (const sample of [
  { endorser_name: "A", summary: "ü \u20ac \"q\"", relationship: "peer", n: 1e21, f: 0.1 },
  { "10": "x", "2": "y", a: 1 },
  { scores: { "2024": 1, "100": 2 } },
]) {
  console.log(JSON.stringify(sample), "| equal to RFC 8785:", canonicalizeForHash(sample) === h(jcs(sample)), "| rfc form:", jcs(sample));
}
