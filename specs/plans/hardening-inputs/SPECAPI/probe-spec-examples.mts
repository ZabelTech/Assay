// Run from the repository root with Node 22: npx tsx <this file>. Reads files only.
// The import paths are the ones of December 2026; adjust them if a module has moved.
import { join } from "node:path";
const ROOT = process.cwd();
// Probe: do the spec's own JSON examples pass the reference server's validators? Read-only.
import { readFileSync } from "node:fs";
const V = await import(join(ROOT, "server/src/domain/validators.ts"));
const { ERROR_CODES } = await import(join(ROOT, "server/src/mcp/errors.ts"));
const { readServerInfoResource } = await import(join(ROOT, "server/src/resources/server_info.ts"));

const spec = readFileSync(join(ROOT, "spec/cairn-v0.md"), "utf8");
const lines = spec.split("\n");
const blocks: { line: number; text: string }[] = [];
for (let i = 0; i < lines.length; i++) {
	if (lines[i] === "```json") {
		const start = i + 1;
		let j = start;
		while (lines[j] !== "```") j++;
		blocks.push({ line: start + 1, text: lines.slice(start, j).join("\n") });
		i = j;
	}
}
console.log("json blocks in spec:", blocks.length);
let parsed = 0, checked = 0;
for (const b of blocks) {
	let obj: any;
	const text = b.text.trim().startsWith('"') ? `{${b.text}}` : b.text;
	try { obj = JSON.parse(text); parsed++; } catch { console.log(`line ${b.line}: not parseable JSON (uses "..." placeholders)`); continue; }
	if (obj.type && obj.value && V.getValueValidator(obj.type)) {
		checked++;
		const r = V.getValueValidator(obj.type)!.safeParse(obj.value);
		console.log(`line ${b.line}: claim value type=${obj.type} ->`, r.success ? "accepted" : "REJECTED " + JSON.stringify(r.error.issues.map((x: any) => x.path.join(".") + ": " + x.message)));
	} else if (obj.attestation) {
		checked++;
		try { V.parseAttestation(obj.attestation); console.log(`line ${b.line}: attestation level=${obj.attestation.level} -> accepted`); }
		catch (e: any) { console.log(`line ${b.line}: attestation level=${obj.attestation.level} -> REJECTED ${String(e.message).slice(0, 300)}`); }
	} else if (obj.type && ["url", "document", "image", "screenshot"].includes(obj.type)) {
		checked++;
		try { V.parseEvidence(obj); console.log(`line ${b.line}: evidence type=${obj.type} -> accepted`); }
		catch (e: any) { console.log(`line ${b.line}: evidence type=${obj.type} -> REJECTED ${String(e.message).replace(/\s+/g, " ").slice(0, 300)}`); }
	} else if (obj.protocol_version) {
		checked++;
		const mine = JSON.parse(readServerInfoResource({ operatorUrl: "https://x.example", operatorType: "self_hosted" }).contents[0].text);
		const diff = (a: any, b: any, p = ""): string[] => Object.keys(a).flatMap((k) => !(k in b) ? [`${p}${k}`] : (a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) ? diff(a[k], b[k], `${p}${k}.`) : []));
		console.log(`line ${b.line}: server_info keys in spec example missing from server:`, diff(obj, mine), "| in server, not in spec:", diff(mine, obj));
	} else console.log(`line ${b.line}: parsed, no validator applies (keys: ${Object.keys(obj).slice(0, 6).join(",")})`);
}
console.log(`parsed ${parsed} of ${blocks.length}, checked ${checked}`);
// error table
const specCodes = Object.fromEntries([...spec.matchAll(/^\|`(-32\d{3})`\|`([a-z_]+)`/gm)].map((m) => [m[2], Number(m[1])]));
const extra = Object.entries(ERROR_CODES).filter(([s, c]) => specCodes[s] !== c);
console.log("error codes in spec table:", Object.keys(specCodes).length, "| in server:", Object.keys(ERROR_CODES).length, "| server codes not in the spec table:", extra);
