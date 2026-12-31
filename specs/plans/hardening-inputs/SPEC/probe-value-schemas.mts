// Run from the repository root with Node 22: npx tsx <this file>. Reads files only.
// The import paths are the ones of December 2026; adjust them if a module has moved.
import { join } from "node:path";
const ROOT = process.cwd();
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
const { getValueValidator } = await import(join(ROOT, "server/src/domain/validators.ts"));
const spec = readFileSync(join(ROOT, "spec/cairn-v0.md"), "utf8");
const body = spec.slice(spec.indexOf("### 6.2 "), spec.indexOf("### 6.3 "));
const types = [...body.matchAll(/^#### `([a-z_]+)`$/gm)].map((m) => m[1]!);
console.log("types", types.length, types.join(","));
let n = 0;
for (const m of body.matchAll(/```json\n([\s\S]*?)\n```/g)) {
  n++;
  let ex: any;
  try { ex = JSON.parse(m[1]!); } catch (e) { console.log("block", n, "does not parse:", String(e).slice(0, 80)); continue; }
  const v = getValueValidator(ex.type);
  const r = v?.safeParse(ex.value);
  console.log(ex.type, "accepted:", r?.success, "| every key survives:", r?.success ? isDeepStrictEqual(r.data, ex.value) : "-", r?.success && !isDeepStrictEqual(r.data, ex.value) ? JSON.stringify({ in: ex.value, out: r.data }).slice(0, 600) : "");
}
// vacuity: wrong field names still accepted?
console.log("publication with unknown field names accepted:", getValueValidator("publication")!.safeParse({ title: "x", conference: "y", link: "z", published: "2020" }).success);
console.log("preference {} accepted:", getValueValidator("preference")!.safeParse({}).success);
console.log("credential w/ wrong optional names:", getValueValidator("credential")!.safeParse({ name: "x", issuer: "y", date: "2020", valid_to: null }).success);
