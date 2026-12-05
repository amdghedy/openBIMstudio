/* Two-level CAD spatial index (viewer-math.ts) — correctness against a brute-force oracle.
 *
 * Phase 3 item 3 made the broad phase two-level: entities too large for the fine grid now
 * live on a grid 8x coarser, and only drawing-scale boundaries stay in a flat list. The
 * point of the change is cost, so what has to be proved is that the candidate SET did not
 * change: every query must return exactly the entities whose bounding box is inside the
 * aperture, no more and no fewer, whichever level they were filed on.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "idxlevels-"));
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck${flag}`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const M = require(find(out, "viewer-math.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
let seed = 11; const r = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const bounds = { minX: 0, minY: 0, maxX: 1000, maxY: 1000 };
const isInfinite = (e) => e.type === "RAY" || e.type === "XLINE";

// A drawing with all three levels present: short lines (fine), full-width walls
// (coarse), one boundary polyline spanning the whole frame (huge), and a RAY.
function fixture() {
  const ents = [];
  for (let i = 0; i < 300; i++) {
    const x = r() * 980, y = r() * 980;
    ents.push({ type: "LINE", layer: "0", start: { x, y }, end: { x: x + r() * 6, y: y + r() * 6 } });
  }
  for (let i = 0; i < 40; i++) {
    const y = 10 + i * 24;
    ents.push({ type: "LINE", layer: "W", start: { x: 0, y }, end: { x: 1000, y: y + r() * 4 } });
  }
  ents.push({ type: "LWPOLYLINE", layer: "B", closed: true, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }] });
  ents.push({ type: "RAY", layer: "R", start: { x: 500, y: 500 }, direction: { x: 1, y: 0 } });
  return ents;
}

const brutePoint = (ents, x, y, radius) => ents.reduce((acc, e, i) => {
  if (isInfinite(e)) { acc.push(i); return acc; }
  const b = M.entityBBox(e);
  if (x >= b.minX - radius && x <= b.maxX + radius && y >= b.minY - radius && y <= b.maxY + radius) acc.push(i);
  return acc;
}, []);
const bruteBox = (ents, box) => ents.reduce((acc, e, i) => {
  if (isInfinite(e)) { acc.push(i); return acc; }
  const b = M.entityBBox(e);
  if (!(b.maxX < box.minX || b.minX > box.maxX || b.maxY < box.minY || b.minY > box.maxY)) acc.push(i);
  return acc;
}, []);
const asc = (a) => a.slice().sort((x, y) => x - y);

t("the fixture exercises every level: fine cells, coarse cells, the huge list and the infinite list", () => {
  const ents = fixture(); const idx = M.buildIndex(ents, bounds);
  assert.ok(idx.cells.size > 0, "no fine cells");
  assert.ok(idx.bigCells.size > 0, "no coarse cells");
  assert.ok(idx.huge.length >= 1, "the frame-sized boundary polyline should be on the huge list");
  assert.ok(idx.infinite.length === 1, "the RAY should be on the infinite list");
});

t("queryIndex equals a brute-force bbox scan over 400 random apertures", () => {
  const ents = fixture(); const idx = M.buildIndex(ents, bounds);
  for (let k = 0; k < 400; k++) {
    const x = r() * 1000, y = r() * 1000, rad = 1 + r() * 40;
    assert.deepStrictEqual(asc(M.queryIndex(idx, x, y, rad)), brutePoint(ents, x, y, rad), `aperture ${x},${y} r${rad}`);
  }
});

t("queryIndexBox equals a brute-force bbox scan over 200 random windows", () => {
  const ents = fixture(); const idx = M.buildIndex(ents, bounds);
  for (let k = 0; k < 200; k++) {
    const x = r() * 900, y = r() * 900;
    const box = { minX: x, minY: y, maxX: x + 1 + r() * 90, maxY: y + 1 + r() * 90 };
    assert.deepStrictEqual(M.queryIndexBox(idx, ents, box), bruteBox(ents, box), `window ${JSON.stringify(box)}`);
  }
});

t("a drawing-scale boundary is found from the far corner it does not touch", () => {
  const ents = fixture(); const idx = M.buildIndex(ents, bounds);
  // The boundary polyline is on the huge list, so it must be a candidate everywhere.
  const ids = M.queryIndex(idx, 500, 500, 1);
  assert.ok(ids.includes(ents.length - 2), "the boundary polyline must be a candidate in the middle of the frame");
});

t("indexAppend files a new long wall on the coarse level and keeps queries exact", () => {
  const ents = fixture(); const idx = M.buildIndex(ents, bounds);
  const from = ents.length;
  ents.push({ type: "LINE", layer: "W", start: { x: 0, y: 997 }, end: { x: 999, y: 999 } });
  assert.strictEqual(M.indexAppend(idx, ents, from), true);
  const onCoarse = [...idx.bigCells.values()].some((a) => a.includes(from));
  assert.ok(onCoarse, "a full-width wall belongs on the coarse level, not cell by cell");
  const ref = M.buildIndex(ents, bounds);
  for (let k = 0; k < 200; k++) {
    const x = r() * 1000, y = r() * 1000, rad = 1 + r() * 30;
    assert.deepStrictEqual(asc(M.queryIndex(idx, x, y, rad)), asc(M.queryIndex(ref, x, y, rad)), `append vs rebuild at ${x},${y}`);
    assert.deepStrictEqual(asc(M.queryIndex(idx, x, y, rad)), brutePoint(ents, x, y, rad));
  }
});

console.log(`\ncad-spatial-index-levels: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
