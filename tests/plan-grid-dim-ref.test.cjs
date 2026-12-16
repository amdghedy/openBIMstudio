/**
 * A dimension measured to a grid line has to keep measuring to that grid.
 *
 * The reference names the grid by id, so moving the grid moves the dimension,
 * renaming the grid changes nothing, and deleting the grid leaves the dimension
 * orphaned rather than printing a distance to where the grid used to be. The
 * grid store lives in the app, so the geometry module takes an injected lookup.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "griddim-"));
execSync(`npx tsc src/modules/views/plan-annotation-geometry.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "inherit" });
function findJs(dir, name) { const r = []; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) r.push(...findJs(p, name)); else if (e.name === name) r.push(p); } return r; }
const artifact = findJs(out, "plan-annotation-geometry.js")[0];
assert.ok(artifact, "plan-annotation-geometry.js not produced by tsc");
const m = require(artifact);
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

// The app's grid store, as the injected lookup sees it: id -> line, no label.
const grids = new Map([
  ["grid-1", { start: [4, -5], end: [4, 5] }],
  ["grid-2", { start: [7, -5], end: [7, 5] }],
]);
m.setPlanGridLookup((id) => grids.get(id) ?? null);

const toGrid = { kind: "grid-line", elementId: "grid-1", x: 4.2, z: 1 };
const toGrid2 = { kind: "grid-line", elementId: "grid-2", x: 7.1, z: 1 };
const WALL = { id: "wall-a", params: { start: [0, 0], end: [4, 0], thickness: 0.2 } };
const WALL_REF = { kind: "linear-side", elementId: "wall-a", t: 0.5, side: "left" };

t("a grid reference resolves onto the grid line, not the raw pick", () => {
  const p = m.resolvePlanRef(toGrid, [WALL]);
  assert.deepStrictEqual(p, { x: 4, z: 1 });
});

t("moving the grid moves the dimension with it", () => {
  grids.set("grid-1", { start: [6, -5], end: [6, 5] });
  const p = m.resolvePlanRef(toGrid, [WALL]);
  assert.deepStrictEqual(p, { x: 6, z: 1 });
  grids.set("grid-1", { start: [4, -5], end: [4, 5] });
});

t("renaming a grid cannot orphan the dimension: the reference is the id", () => {
  const before = m.resolvePlanRef(toGrid, [WALL]);
  const renamed = new Map([...grids]);   // same ids, new labels live elsewhere
  m.setPlanGridLookup((id) => renamed.get(id) ?? null);
  assert.deepStrictEqual(m.resolvePlanRef(toGrid, [WALL]), before);
  m.setPlanGridLookup((id) => grids.get(id) ?? null);
});

t("deleting the grid leaves the dimension orphaned, not a stale number", () => {
  grids.delete("grid-2");
  assert.strictEqual(m.resolvePlanRef(toGrid2, [WALL]), null);
  const dim = { id: "d2", style: "linear", offsetMm: 300, x1: 7, z1: 1, x2: 0, z2: 1, ref1: toGrid2, ref2: WALL_REF };
  assert.strictEqual(m.planDimOrphaned(dim, [WALL]), true);
  grids.set("grid-2", { start: [7, -5], end: [7, 5] });
});

t("grid to grid measures between the two grid lines", () => {
  const dim = { id: "d3", style: "linear", offsetMm: 300, x1: 4, z1: 1, x2: 7, z2: 1, ref1: toGrid, ref2: toGrid2 };
  const { p1, p2 } = m.planDimPoints(dim, [WALL]);
  assert.deepStrictEqual(p1, { x: 4, z: 1 });
  assert.deepStrictEqual(p2, { x: 7, z: 1 });
  assert.strictEqual(Math.hypot(p2.x - p1.x, p2.z - p1.z), 3);
});

t("a wall to grid dimension follows both the wall and the grid", () => {
  const dim = { id: "d4", style: "linear", offsetMm: 300, x1: 0, z1: 0, x2: 4, z2: 0, ref1: WALL_REF, ref2: toGrid };
  grids.set("grid-1", { start: [9, -5], end: [9, 5] });
  const { p2 } = m.planDimPoints(dim, [WALL]);
  assert.strictEqual(p2.x, 9);
  grids.set("grid-1", { start: [4, -5], end: [4, 5] });
});

console.log(`plan-grid-dim-ref: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
