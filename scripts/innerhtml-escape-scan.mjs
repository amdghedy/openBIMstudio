/**
 * Count the template-literal `innerHTML` assignments whose interpolations are
 * not wrapped in escapeHtml()/esc().
 *
 * This is a ratchet, not a proof: a function call in an interpolation may
 * already return escaped markup (renderList(), tabBtn()), so the scanner
 * counts the sites rather than judging them. The gate fails when a file's
 * count goes UP, and the baseline is lowered as sites are fixed.
 *
 * Run: node scripts/innerhtml-escape-scan.mjs [--json]
 */
import fs from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set(["node_modules", "dist", ".git"]);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".ts") && !e.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

/** The template literal that starts at `start` (just after the backtick). */
function templateAt(src, start) {
  let i = start, depth = 1, out = "";
  while (i < src.length && depth > 0) {
    const c = src[i];
    if (c === "\\") { out += src.slice(i, i + 2); i += 2; continue; }
    if (c === "`") depth--;
    if (depth > 0) out += c;
    i++;
  }
  return out;
}

/** Top-level `${...}` expressions of a template literal. */
export function interpolations(tpl) {
  const out = [];
  let depth = 0, cur = null;
  for (let i = 0; i < tpl.length; i++) {
    if (tpl[i] === "$" && tpl[i + 1] === "{") { if (depth === 0) cur = ""; depth++; i++; continue; }
    if (tpl[i] === "}" && depth > 0) { depth--; if (depth === 0 && cur !== null) { out.push(cur); cur = null; } continue; }
    if (depth > 0 && cur !== null) cur += tpl[i];
  }
  return out;
}

export function unescaped(expr) {
  return !/escapeHtml\s*\(|\besc\s*\(|textContent/.test(expr);
}

export function scan(root = "src") {
  const files = {};
  let assignments = 0, unescapedTotal = 0;
  for (const file of walk(root)) {
    const src = fs.readFileSync(file, "utf8");
    let count = 0;
    for (const m of src.matchAll(/innerHTML\s*=\s*`/g)) {
      assignments++;
      const tpl = templateAt(src, m.index + m[0].length);
      for (const e of interpolations(tpl)) if (unescaped(e)) count++;
    }
    if (count) { files[file] = count; unescapedTotal += count; }
  }
  return { assignments, unescapedTotal, files };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = scan();
  if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else console.log(`template innerHTML assignments: ${r.assignments}, unescaped interpolations: ${r.unescapedTotal} across ${Object.keys(r.files).length} files`);
}
