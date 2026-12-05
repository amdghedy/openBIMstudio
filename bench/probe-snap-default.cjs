/* The bench's snap-query metric (2000 default-mode findSnap passes with a live anchor
 * over the dense 20k fixture), isolated so a before/after can be run back to back. */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const root = process.cwd();
const out = fs.mkdtempSync(path.join(os.tmpdir(), "psd-"));
execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const V = require(find(out, "viewer-math.js"));
const dense = [];
for (let i = 0; i < 20000; i++) {
  const gx = (i % 141) * 4.2, gy = Math.floor(i / 141) * 4.2;
  if (i % 10 === 0) dense.push({ type: "LINE", layer: "W", start: { x: gx, y: gy }, end: { x: gx + 40, y: gy + 3 } });
  else if (i % 10 === 5) dense.push({ type: "LWPOLYLINE", layer: "P", closed: true, points: Array.from({ length: 40 }, (_, k) => ({ x: gx + Math.cos((k / 40) * Math.PI * 2) * 6, y: gy + Math.sin((k / 40) * Math.PI * 2) * 6 })) });
  else dense.push({ type: "LINE", layer: "0", start: { x: gx, y: gy }, end: { x: gx + 3.8, y: gy + 2.2 } });
}
const idx = V.buildIndex(dense, { minX: 0, minY: 0, maxX: 600, maxY: 600 });
const pass = (modes, count) => {
  const t0 = performance.now();
  for (let q = 0; q < count; q++) {
    const x = ((q * 37) % 580) + 10, z = ((q * 61) % 580) + 10;
    V.findSnap(idx, dense, x, z, 2, modes, undefined, { x: x + 3, y: z + 3 });
  }
  return +(performance.now() - t0).toFixed(1);
};
const r = { default: [], all: [] };
for (let i = 0; i < 3; i++) r.default.push(pass(V.DEFAULT_SNAP_MODES, 2000));
for (let i = 0; i < 3; i++) r.all.push(pass(V.ALL_SNAPS, 500));
console.log(JSON.stringify(r));
