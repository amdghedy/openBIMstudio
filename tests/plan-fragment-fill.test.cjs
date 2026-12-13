/**
 * Imported-model cut fills — pure math from
 * src/modules/drawings/plan-fragment-fill.ts. Compile the module with tsc and
 * require it (house test pattern).
 *
 * The point of the module: an imported IFC wall used to reach the plan as a
 * wireframe of its own triangulation with a white interior. These tests pin the
 * three things that make the replacement trustworthy — a boxed wall fills as
 * one closed ring at the cut plane, a dirty triangulation reports an open chain
 * instead of filling a wrong shape, and a body wholly inside the band fills from
 * its own footprint.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "fragfill-"));
execSync(
  `npx tsc src/modules/drawings/plan-fragment-fill.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { stdio: "inherit" },
);
const m = require(path.join(out, "plan-fragment-fill.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

/** Axis-aligned box as 12 triangles, world [x,y,z] triples. */
function box(x0, z0, x1, z1, y0, y1) {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
    [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1],
  ];
  const quads = [
    [0, 1, 2, 3], // bottom
    [4, 5, 6, 7], // top
    [0, 1, 5, 4], // side -z
    [1, 2, 6, 5], // side +x
    [2, 3, 7, 6], // side +z
    [3, 0, 4, 7], // side -x
  ];
  const tris = [];
  for (const [a, b, c, d] of quads) {
    tris.push([...v[a], ...v[b], ...v[c]]);
    tris.push([...v[a], ...v[c], ...v[d]]);
  }
  return tris;
}

const OPTS = { cutY: 1.2, bandLow: -1.2, bandHigh: 2.4 };

// ── a wall box fills as one closed ring ──────────────────────────────────
t("a space is never a cut solid, a wall is", () => {
  assert.strictEqual(m.isNonConstructionCategory("IFCSPACE"), true, "a space");
  assert.strictEqual(m.isNonConstructionCategory(" ifcspace "), true, "case and padding");
  assert.strictEqual(m.isNonConstructionCategory("IFCOPENINGELEMENT"), true, "a void");
  assert.strictEqual(m.isNonConstructionCategory("IFCWALLSTANDARDCASE"), false, "a wall");
  assert.strictEqual(m.isNonConstructionCategory("IFCSLAB"), false, "a slab is construction, the cut plane decides");
  assert.strictEqual(m.isNonConstructionCategory(""), false, "an unknown category is not excluded");
});


t("a loop with a sliver edge still closes", () => {
  // A 4 mm thin body: its two end edges are shorter than the plan minimum. They
  // used to be dropped before the walk, which broke the ring and left the
  // element with a sparse fallback outline.
  const r = m.fragmentCutFills(box(0, 0, 0.004, 2, 0, 3), OPTS);
  assert.ok(r.slivers >= 2, `sliver edges kept for the walk, got ${r.slivers}`);
  assert.strictEqual(r.openChains, 0, `the ring closes, open chains ${r.openChains}`);
  assert.strictEqual(r.fills.length, 1, `one fill, got ${r.fills.length}`);
  assert.strictEqual(r.outline.length, 2, `the two long edges are the outline, got ${r.outline.length}`);
});

t("a 0.2 x 4 m wall cut at 1.2 m gives exactly one closed ring", () => {
  const r = m.fragmentCutFills(box(0, 0, 0.2, 4, 0, 3), OPTS);
  assert.strictEqual(r.fills.length, 1, `fills ${r.fills.length}`);
  assert.strictEqual(r.openChains, 0, `open chains ${r.openChains}`);
  const ring = r.fills[0];
  assert.strictEqual(ring.length, 4, `ring points ${ring.length}`);
  near(r.crossed, 8); // the four side faces, two triangles each
  assert.strictEqual(r.outline.length, 4, `outline ${r.outline.length}`);
});

t("the ring is the wall's footprint, not its silhouette", () => {
  const r = m.fragmentCutFills(box(0, 0, 0.2, 4, 0, 3), OPTS);
  let a = 0;
  const p = r.fills[0];
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    a += p[i][0] * q[1] - q[0] * p[i][1];
  }
  near(Math.abs(a) / 2, 0.2 * 4, 1e-5);
});

// ── the outline it returns is the fill boundary ──────────────────────────
t("outline segments are the ring's own edges", () => {
  const r = m.fragmentCutFills(box(0, 0, 0.2, 4, 0, 3), OPTS);
  const xs = r.outline.flatMap(([x1, , x2]) => [x1, x2]);
  const zs = r.outline.flatMap(([, z1, , z2]) => [z1, z2]);
  near(Math.min(...xs), 0);
  near(Math.max(...xs), 0.2);
  near(Math.min(...zs), 0);
  near(Math.max(...zs), 4);
});

// ── a dirty triangulation must not be filled ─────────────────────────────
t("a missing triangle reports an open chain and fills nothing for it", () => {
  const tris = box(0, 0, 0.2, 4, 0, 3);
  tris.splice(4, 1); // drop one side triangle: the ring cannot close
  const r = m.fragmentCutFills(tris, OPTS);
  assert.ok(r.openChains >= 1, `open chains ${r.openChains}`);
  for (const f of r.fills) {
    let a = 0;
    for (let i = 0; i < f.length; i++) {
      const q = f[(i + 1) % f.length];
      a += f[i][0] * q[1] - q[0] * f[i][1];
    }
    assert.ok(Math.abs(a) / 2 < 0.81, "no fill may claim the wall's full area");
  }
});

// ── a body wholly inside the band is a projection, not a cut solid ───────
t("a slab wholly inside the band is not poche", () => {
  const r = m.fragmentCutFills(box(0, 0, 2, 2, 0, 0.2), OPTS);
  assert.strictEqual(r.crossed, 0, `crossed ${r.crossed}`);
  assert.strictEqual(r.fills.length, 0, `fills ${r.fills.length} (a floor slab used to fill the whole plate)`);
  assert.strictEqual(r.outline.length, 0, "no cut outline either");
  assert.ok(r.inside >= 1, `inside ${r.inside}`);
});

t("a whole floor plate inside the band fills nothing, however many slabs", () => {
  const plate = box(0, 0, 30, 20, 0, 0.2);
  const ceiling = box(0, 0, 30, 20, 2.3, 2.4);
  const r = m.fragmentCutFills(plate.concat(ceiling), OPTS);
  assert.strictEqual(r.fills.length, 0, `fills ${r.fills.length}`);
});

t("a wall the plane cuts still fills while a slab beside it does not", () => {
  const wall = box(0, 0, 0.2, 4, 0, 3);
  const slab = box(0, 0, 6, 4, 0, 0.2);
  const wallOnly = m.fragmentCutFills(wall, OPTS);
  const both = m.fragmentCutFills(wall.concat(slab), OPTS);
  assert.strictEqual(wallOnly.fills.length, 1, "the wall fills");
  assert.strictEqual(both.fills.length, 1, `the slab adds no fill, got ${both.fills.length}`);
  assert.strictEqual(both.inside, wallOnly.inside + 12, `the slab triangles are counted, got ${both.inside}`);
});

// ── nothing in the band contributes nothing ──────────────────────────────
t("geometry outside the band is ignored", () => {
  const r = m.fragmentCutFills(box(0, 0, 1, 1, 10, 12), OPTS);
  assert.strictEqual(r.fills.length, 0);
  assert.strictEqual(r.outline.length, 0);
  assert.strictEqual(r.crossed, 0);
});

t("an empty triangle list is not an error", () => {
  for (const bad of [null, undefined, [], [null], [[0, 0, 0]]]) {
    const r = m.fragmentCutFills(bad, OPTS);
    assert.strictEqual(r.fills.length, 0);
  }
});

// ── cost stays linear in triangles ───────────────────────────────────────
t("a 4000-triangle body stays well under a second", () => {
  const tris = [];
  for (let i = 0; i < 4000 / 12; i++) tris.push(...box(i * 0.5, 0, i * 0.5 + 0.2, 4, 0, 3));
  const t0 = Date.now();
  const r = m.fragmentCutFills(tris, OPTS);
  const ms = Date.now() - t0;
  assert.ok(r.fills.length > 0, "fills");
  assert.ok(ms < 1000, `took ${ms} ms`);
});

// ── triangle-set signature (the item-duplication guard) ──────────────────
t("the same triangle set always signs the same", () => {
  const tris = box(0, 0, 4, 0.2, 0, 3);
  assert.strictEqual(m.triSetSignature(tris), m.triSetSignature(tris.slice()));
});

t("two different elements with the same triangle count sign differently", () => {
  const a = box(0, 0, 4, 0.2, 0, 3);
  const b = box(10, 10, 14, 10.2, 0, 3);
  assert.strictEqual(a.length, b.length, "same count on purpose");
  assert.notStrictEqual(m.triSetSignature(a), m.triSetSignature(b));
});

t("a moved vertex changes the signature", () => {
  const a = box(0, 0, 4, 0.2, 0, 3);
  const b = a.map((t) => t.slice());
  b[0][0] = b[0][0] + 0.05;
  assert.notStrictEqual(m.triSetSignature(a), m.triSetSignature(b));
});

t("an empty set signs, it does not throw", () => {
  assert.strictEqual(m.triSetSignature(null), "0:1:0");
  assert.strictEqual(m.triSetSignature([]), "0:1:0");
});

// The bug this guard exists for, end to end on the pure module: a merged mesh
// with no per-element ranges hands the whole mesh back for every item id. 126
// items x the same triangles used to mean 126 copies of every fill.
t("126 items returning the same mesh emit one set of fills, not 126", () => {
  const mesh = [...box(0, 0, 4, 0.2, 0, 3), ...box(4, 0, 4.2, 3, 0, 3)];
  const once = m.fragmentCutFills(mesh, OPTS);
  assert.ok(once.fills.length > 0, "one pass fills");
  const seen = new Set();
  const fills = [];
  let skipped = 0;
  for (let item = 0; item < 126; item++) {
    const sig = m.triSetSignature(mesh);
    if (seen.has(sig)) { skipped++; continue; }
    seen.add(sig);
    fills.push(...m.fragmentCutFills(mesh, OPTS).fills);
  }
  assert.strictEqual(skipped, 125, "125 of 126 items skipped");
  assert.strictEqual(fills.length, once.fills.length, "fills equal a single pass");
});

t("projectedBoundaryEdges: a quad keeps its outline and drops the diagonal", () => {
  // One wall face, two triangles, the diagonal being the edge they share.
  const a = [0, 0, 0], b = [4, 0, 0], c = [4, 0, 2], d = [0, 0, 2];
  const tris = [[...a, ...b, ...c], [...a, ...c, ...d]];
  const { boundary, interior } = m.projectedBoundaryEdges(tris);
  assert.strictEqual(interior, 1, "the shared diagonal is counted as interior");
  assert.strictEqual(boundary.length, 4, "the four outline edges remain");
  const ends = boundary.map((e) => [Math.round(e.x1 * 1000), Math.round(e.z1 * 1000), Math.round(e.x2 * 1000), Math.round(e.z2 * 1000)].sort((x, y) => x - y).join(","));
  assert.ok(!ends.includes("0,0,2000,4000"), "the diagonal is not stroked");
});

t("projectedBoundaryEdges: a vertical face draws one line, not its vertical edges", () => {
  // A wall face standing up: 4 m long, 2.1 m high, at z = 0. Its two vertical
  // edges project onto a point, and its top and bottom edges project onto the
  // same line, so the face is one line in the drawing.
  const tris = [
    [0, 0, 0, 4, 0, 0, 4, 2.1, 0],
    [0, 0, 0, 4, 2.1, 0, 0, 2.1, 0],
  ];
  const r = m.projectedBoundaryEdges(tris);
  assert.strictEqual(r.interior, 1, "the diagonal is interior in 3D");
  assert.strictEqual(r.boundary.length, 1, `one line, got ${r.boundary.length}`);
  const bottom = r.boundary.some((e) => Math.abs(e.z1) < 1e-9 && Math.abs(e.z2) < 1e-9 && Math.abs(Math.abs(e.x2 - e.x1) - 4) < 1e-9);
  assert.ok(bottom, "the 4 m edge is still a line in the drawing");
  assert.strictEqual(r.degenerate, 2, `two vertical edges dropped, got ${r.degenerate}`);
  assert.strictEqual(r.duplicate, 1, `the top edge collapses onto the bottom one, got ${r.duplicate}`);
  for (const e of r.boundary) assert.ok(Math.hypot(e.x2 - e.x1, e.z2 - e.z1) >= 0.005, "no zero-length segment is drawn");
});

t("projectedBoundaryEdges: two stacked faces draw their shared line once", () => {
  // The bottom and the top face of one wall face, both spanning the same 4 m
  // line in plan: the drawing gets one line, and the counter says why.
  const tris = [
    [0, 0, 0, 4, 0, 0, 4, 0, 0.2],
    [0, 0, 0, 4, 0, 0.2, 0, 0, 0.2],
    [0, 3, 0, 4, 3, 0, 4, 3, 0.2],
    [0, 3, 0, 4, 3, 0.2, 0, 3, 0.2],
  ];
  const r = m.projectedBoundaryEdges(tris);
  const lines = r.boundary.filter((e) => Math.abs(e.z1) < 1e-9 && Math.abs(e.z2) < 1e-9);
  assert.strictEqual(lines.length, 1, `one 4 m line, got ${lines.length}`);
  assert.strictEqual(r.duplicate, 4, `every edge of the upper face is a copy, got ${r.duplicate}`);
  for (const e of r.boundary) assert.ok(Math.hypot(e.x2 - e.x1, e.z2 - e.z1) >= 0.005, "no zero-length segment");
});

t("projectedBoundaryEdges: the accept filter decides which triangles count", () => {
  const tris = [
    [0, 0, 0, 4, 0, 0, 4, 0, 2],
    [0, 0, 0, 4, 0, 2, 0, 0, 2],
    [0, 9, 0, 4, 9, 0, 4, 9, 2], // far above the band
  ];
  const all = m.projectedBoundaryEdges(tris);
  const filtered = m.projectedBoundaryEdges(tris, (t) => t[1] < 5);
  // Seven edges across the four triangles, but two of the far triangle's lie on
  // the quad's own lines, so the drawing gets five.
  assert.strictEqual(all.boundary.length, 5, `five lines, got ${all.boundary.length}`);
  assert.strictEqual(all.duplicate, 2, `two collapsed onto a neighbour, got ${all.duplicate}`);
  assert.strictEqual(filtered.boundary.length, 4, "the two in-band triangles share an edge");
  assert.strictEqual(filtered.interior, 1, "and it is dropped as interior");
});

t("dropSegmentsInsideFills: an edge through a fill goes, a boundary edge stays", () => {
  const fill = { points: [[0, 0], [4, 0], [4, 2], [0, 2]] };
  const segs = [
    { x1: 0, z1: 0, x2: 4, z2: 0, kind: "cut" },   // boundary edge
    { x1: 0, z1: 1, x2: 4, z2: 1, kind: "cut" },   // runs through the fill
    { x1: 0, z1: 9, x2: 4, z2: 9, kind: "cut" },   // outside it
    { x1: 0, z1: 1, x2: 4, z2: 1, kind: "grid" },  // another layer, untouched
  ];
  const { kept, dropped } = m.dropSegmentsInsideFills(segs, [fill], "cut");
  assert.strictEqual(dropped, 1, "one covered edge dropped");
  assert.strictEqual(kept.length, 3, "the rest survive");
  assert.ok(kept.some((s) => s.z1 === 0), "the fill's own boundary is still drawn");
  assert.ok(kept.some((s) => s.kind === "grid" && s.z1 === 1), "only the cut layer is filtered");
});

t("dropSegmentsInsideFills: nothing to do without fills", () => {
  const segs = [{ x1: 0, z1: 1, x2: 4, z2: 1, kind: "cut" }];
  const r = m.dropSegmentsInsideFills(segs, [], "cut");
  assert.strictEqual(r.dropped, 0);
  assert.strictEqual(r.kept.length, 1);
});

t("joinOutlineSegments: two collinear pieces become one stroke", () => {
  const segs = [
    { x1: 0, z1: 0, x2: 4, z2: 0, kind: "cut" },
    { x1: 4, z1: 0, x2: 9.5, z2: 0, kind: "cut" },
  ];
  const r = m.joinOutlineSegments(segs, "cut");
  assert.strictEqual(r.joined, 1, "the second piece is absorbed");
  assert.strictEqual(r.segments.length, 1, "one stroke remains");
  const s0 = r.segments[0];
  assert.ok(Math.abs(Math.abs(s0.x2 - s0.x1) - 9.5) < 1e-9, "and it spans both pieces");
});

t("joinOutlineSegments: a corner stays a corner", () => {
  const segs = [
    { x1: 0, z1: 0, x2: 4, z2: 0, kind: "cut" },
    { x1: 4, z1: 0, x2: 4, z2: 3, kind: "cut" },
  ];
  const r = m.joinOutlineSegments(segs, "cut");
  assert.strictEqual(r.joined, 0, "perpendicular pieces are not merged");
  assert.strictEqual(r.segments.length, 2);
});

t("joinOutlineSegments: other layers are untouched", () => {
  const segs = [
    { x1: 0, z1: 0, x2: 4, z2: 0, kind: "cut" },
    { x1: 4, z1: 0, x2: 9, z2: 0, kind: "grid" },
  ];
  const r = m.joinOutlineSegments(segs, "cut");
  assert.strictEqual(r.joined, 0);
  assert.strictEqual(r.segments.length, 2);
});

console.log(`\nplan-fragment-fill: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
