/**
 * Per-file report for a Windows Metafile, using the bounded player.
 *
 * This is the decode-side instrument: given real .wmf bytes it says what the
 * player made of each one — whether it decoded, the bounds it will draw into,
 * how many paths / text runs / bitmaps came out, which records it could not
 * handle, and whether a cap stopped it. It never writes anything.
 *
 * Usage:
 *   node bench/probe-wmf.mjs <file.wmf> [more.wmf ...]
 *   node bench/probe-wmf.mjs --json <file.wmf>      # full primitives, large
 *
 * Output: one JSON object per file on stdout.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const full = process.argv.includes("--json");
const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!files.length) {
  console.error("usage: node bench/probe-wmf.mjs [--json] <file.wmf> [...]");
  process.exit(2);
}

const out = mkdtempSync(path.join(tmpdir(), "obs-wmf-probe-"));
writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
const tsc = spawnSync(
  "npx",
  ["tsc", "src/modules/drawings/wmf/wmf-decode.ts", "--outDir", out, "--module", "commonjs",
   "--target", "ES2022", "--moduleResolution", "node", "--lib", "ES2022,DOM", "--skipLibCheck", "--noCheck"],
  { cwd: root, stdio: "inherit", shell: true },
);
if (tsc.status !== 0) process.exit(1);
const require = createRequire(import.meta.url);
const { decodeWmf } = require(path.join(out, "wmf-decode.js"));

for (const file of files) {
  if (!existsSync(file)) {
    console.log(JSON.stringify({ file, error: "not found" }));
    continue;
  }
  const bytes = new Uint8Array(readFileSync(file));
  const r = decodeWmf(bytes);
  const byKind = {};
  for (const p of r.primitives) byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
  const unsupported = {};
  for (const p of r.primitives) if (p.kind === "unsupported") unsupported[p.name] = (unsupported[p.name] ?? 0) + 1;
  const texts = r.primitives.filter((p) => p.kind === "text");
  const report = {
    file: path.basename(file),
    bytes: bytes.length,
    ok: r.ok,
    reason: r.reason ?? null,
    placeable: r.placeable,
    bounds: r.bounds,
    window: r.window,
    primitives: byKind,
    stats: r.stats,
    limitsHit: r.limitsHit,
    unsupported,
    textRunCount: texts.length,
    textRuns: texts.slice(0, 12).map((t) => ({
      text: t.text, x: t.x, y: t.y, face: t.font?.face ?? null, charset: t.font?.charset ?? null,
      height: t.font?.height ?? null, escapement: t.escapement,
      align: t.align.horizontal + "/" + t.align.vertical,
      color: t.color,
    })),
  };
  if (full) {
    report.allPrimitives = r.primitives.map((p) => (p.kind === "bitmap"
      ? { ...p, bits: `${p.bits.byteLength} bytes` }
      : p.kind === "path" ? { ...p, points: p.points.length } : p));
  }
  console.log(JSON.stringify(report, null, 1));
}
