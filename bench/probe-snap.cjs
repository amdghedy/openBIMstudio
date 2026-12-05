/* Snapping cost probe (Phase 3 item 3). Compiles the live viewer-math.ts and measures
 * findSnap / pickEntity in the scenarios the 2D editor actually hits: a sparse site
 * grid, a dense mechanical cluster (hundreds of candidates inside the aperture), and
 * a block-heavy drawing where polylines dominate. Usage:
 *   node bench/probe-snap.cjs [--json out.json]
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "snapprobe-"));
execSync(
  `npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`,
  { stdio: "pipe", cwd: root },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
const M = require(find(out, "viewer-math.js"));

const rng = (s) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const now = () => Number(process.hrtime.bigint()) / 1e6;
function sample(reps, fn) { const t = []; for (let i = 0; i < reps; i++) { const s = now(); fn(i); t.push(now() - s); } return { n: reps, p50: +pct(t, 0.5).toFixed(4), p95: +pct(t, 0.95).toFixed(4), mean: +(t.reduce((a, b) => a + b, 0) / t.length).toFixed(4) }; }

const mix = (r, x, y) => {
  const k = r();
  if (k < 0.45) return { type: "LINE", layer: "L0", start: { x, y }, end: { x: x + r() * 20 - 10, y: y + r() * 20 - 10 } };
  if (k < 0.65) return { type: "CIRCLE", layer: "L0", center: { x, y }, radius: 0.5 + r() * 4 };
  if (k < 0.8) return { type: "ARC", layer: "L0", center: { x, y }, radius: 0.5 + r() * 4, startAngle: 0, endAngle: 90 + r() * 200 };
  if (k < 0.9) return { type: "LWPOLYLINE", layer: "L0", closed: false, points: [{ x, y }, { x: x + 5, y: y + 3 }, { x: x + 11, y: y - 2 }, { x: x + 17, y }] };
  return { type: "LWPOLYLINE", layer: "L0", closed: true, points: Array.from({ length: 40 }, (_, i) => ({ x: x + Math.cos((i / 40) * Math.PI * 2) * 6, y: y + Math.sin((i / 40) * Math.PI * 2) * 6 })) };
};

const scenarios = [
  { name: "sparse-site-20k", n: 20000, span: 10000 },
  { name: "dense-cluster-20k", n: 20000, span: 300 },
  { name: "dense-cluster-60k", n: 60000, span: 500 },
];

const MODES_DEFAULT = M.DEFAULT_SNAP_MODES;
const results = {};
for (const sc of scenarios) {
  const r = rng(4242);
  const ents = new Array(sc.n);
  for (let i = 0; i < sc.n; i++) ents[i] = mix(r, r() * sc.span, r() * sc.span);
  let b = null;
  for (const e of ents) b = M.unionBBox(b, M.entityBBox(e));
  const t0 = now(); const idx = M.buildIndex(ents, b); const buildMs = +(now() - t0).toFixed(1);
  const tol = Math.max(sc.span / 1000, 1);
  const pts = Array.from({ length: 400 }, () => ({ x: r() * sc.span, y: r() * sc.span }));
  const from = { x: sc.span * 0.5, y: sc.span * 0.5 };
  const row = { n: sc.n, span: sc.span, tol: +tol.toFixed(3), buildMs };
  row.queryIndex = sample(2000, (i) => M.queryIndex(idx, pts[i % 400].x, pts[i % 400].y, tol));
  row.snapDefault = sample(1000, (i) => M.findSnap(idx, ents, pts[i % 400].x, pts[i % 400].y, tol, MODES_DEFAULT));
  row.snapAll = sample(1000, (i) => M.findSnap(idx, ents, pts[i % 400].x, pts[i % 400].y, tol, M.ALL_SNAPS));
  row.snapAllFrom = sample(1000, (i) => M.findSnap(idx, ents, pts[i % 400].x, pts[i % 400].y, tol, M.ALL_SNAPS, undefined, from));
  row.pick = sample(2000, (i) => M.pickEntity(idx, ents, pts[i % 400].x, pts[i % 400].y, tol));
  row.candidatesInAperture = (() => { let s = 0; for (const p of pts.slice(0, 50)) s += M.queryIndex(idx, p.x, p.y, tol).length; return +(s / 50).toFixed(1); })();
  results[sc.name] = row;
  console.log(sc.name, JSON.stringify(row));
}
const jsonOut = process.argv.includes("--json") ? process.argv[process.argv.indexOf("--json") + 1] : null;
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2));
