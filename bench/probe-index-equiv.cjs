/* Dump query results for a fixed fixture so two builds can be compared byte for byte. */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const root = process.cwd();
const out = fs.mkdtempSync(path.join(os.tmpdir(), "idxeq-"));
execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const M = require(find(out, "viewer-math.js"));
let seed = 11; const r = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const ents = [];
for (let i = 0; i < 300; i++) { const x = r() * 980, y = r() * 980; ents.push({ type: "LINE", layer: "0", start: { x, y }, end: { x: x + r() * 6, y: y + r() * 6 } }); }
for (let i = 0; i < 40; i++) { const y = 10 + i * 24; ents.push({ type: "LINE", layer: "W", start: { x: 0, y }, end: { x: 1000, y: y + r() * 4 } }); }
ents.push({ type: "LWPOLYLINE", layer: "B", closed: true, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }] });
ents.push({ type: "RAY", layer: "R", start: { x: 500, y: 500 }, direction: { x: 1, y: 0 } });
const idx = M.buildIndex(ents, { minX: 0, minY: 0, maxX: 1000, maxY: 1000 });
const out2 = { point: [], box: [], snap: [] };
for (let k = 0; k < 400; k++) {
  const x = r() * 1000, y = r() * 1000, rad = 1 + r() * 40;
  out2.point.push(M.queryIndex(idx, x, y, rad).slice().sort((a, b) => a - b));
}
for (let k = 0; k < 200; k++) {
  const x = r() * 900, y = r() * 900, box = { minX: x, minY: y, maxX: x + 1 + r() * 90, maxY: y + 1 + r() * 90 };
  out2.box.push(M.queryIndexBox(idx, ents, box));
}
const modes = M.ALL_SNAPS;
for (let k = 0; k < 400; k++) {
  const x = r() * 1000, y = r() * 1000;
  const from = k % 2 ? { x: r() * 1000, y: r() * 1000 } : undefined;
  const s = M.findSnap(idx, ents, x, y, 3, modes, undefined, from);
  out2.snap.push(s ? [s.kind, +s.x.toFixed(9), +s.y.toFixed(9)] : null);
}
// extension beyond the endpoint: is it reachable today?
const line = [{ type: "LINE", layer: "0", start: { x: 0, y: 0 }, end: { x: 100, y: 0 } }];
const lix = M.buildIndex(line, { minX: -10, minY: -10, maxX: 210, maxY: 10 });
out2.extensionBeyondEndpoint = M.findSnap(lix, line, 130, 0.5, 2, ["extension"]);
out2.extensionNearEndpoint = M.findSnap(lix, line, 101.5, 0.5, 2, ["extension"]);
const target = process.argv[2];
fs.writeFileSync(target, JSON.stringify(out2));
console.log("wrote", target, "points", out2.point.length, "boxes", out2.box.length, "snaps", out2.snap.length);
