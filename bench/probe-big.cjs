const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const root = process.cwd();
const out = fs.mkdtempSync(path.join(os.tmpdir(), "pbig-"));
execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const M = require(find(out, "viewer-math.js"));
const rng = (s) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const now = () => Number(process.hrtime.bigint()) / 1e6;
const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
function build(kind, n, span) {
  const r = rng(4242); const ents = [];
  for (let i = 0; i < n; i++) {
    const x = r() * span, y = r() * span, k = r();
    if (kind === "small") {
      if (k < 0.5) ents.push({ type: "LINE", layer: "L0", start: { x, y }, end: { x: x + r() * 0.6, y: y + r() * 0.6 } });
      else if (k < 0.8) ents.push({ type: "CIRCLE", layer: "L0", center: { x, y }, radius: 0.2 + r() * 0.4 });
      else ents.push({ type: "LWPOLYLINE", layer: "L0", closed: false, points: [{ x, y }, { x: x + 0.5, y: y + 0.3 }] });
    } else {
      if (k < 0.5) ents.push({ type: "LINE", layer: "L0", start: { x, y }, end: { x: x + r() * 20 - 10, y: y + r() * 20 - 10 } });
      else ents.push({ type: "LWPOLYLINE", layer: "L0", closed: true, points: Array.from({ length: 40 }, (_, i2) => ({ x: x + Math.cos((i2 / 40) * Math.PI * 2) * 6, y: y + Math.sin((i2 / 40) * Math.PI * 2) * 6 })) });
    }
  }
  let b = null; for (const e of ents) b = M.unionBBox(b, M.entityBBox(e));
  return { ents, idx: M.buildIndex(ents, b), b, span };
}
for (const [kind, n, span] of [["small", 20000, 300], ["big", 20000, 300], ["big", 60000, 500]]) {
  const { ents, idx, span: sp } = build(kind, n, span);
  const tol = Math.max(sp / 1000, 1);
  const r = rng(9); const pts = Array.from({ length: 300 }, () => ({ x: r() * sp, y: r() * sp }));
  const t = []; for (let i = 0; i < 1000; i++) { const p = pts[i % 300]; const s = now(); M.queryIndex(idx, p.x, p.y, tol); t.push(now() - s); }
  console.log(kind, n, "coarse=" + idx.bigCells.size + " huge=" + idx.huge.length, "cells=" + idx.cells.size, "query p50=" + pct(t, 0.5).toFixed(4), "p95=" + pct(t, 0.95).toFixed(4));
}
