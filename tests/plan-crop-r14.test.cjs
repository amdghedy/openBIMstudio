/**
 * Crop / scope-box unit tests (R14 — Revit floor plan parity).
 * Pure geometry from src/modules/drawings/plan-crop.ts and the scope-box
 * registry from src/modules/scope-box/scope-box.ts: compile each module
 * with tsc and require it (house test pattern, as plan-openings-r7 and
 * plan-view-range-r10). Source pins at the bottom prove the plan
 * generator, both plan surfaces, the SVG renderer and the views panel
 * actually use the module.
 *
 * Frame used throughout: world XZ metres, crop rect x ∈ [0, 10], z ∈ [0, 10].
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "plan-crop-r14-"));
for (const src of ["src/modules/drawings/plan-crop.ts", "src/modules/scope-box/scope-box.ts"]) {
  execSync(
    `npx tsc ${src} --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
    { cwd: root, stdio: "inherit" },
  );
}
const m = require(findEmitted(out, "plan-crop.js"));
const sb = require(findEmitted(out, "scope-box.js"));

function findEmitted(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      try { return findEmitted(p, name); } catch { /* keep searching */ }
    } else if (e.name === name) {
      return p;
    }
  }
  throw new Error(`emitted ${name} not found under ${dir}`);
}

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

const rect = { minX: 0, minZ: 0, maxX: 10, maxZ: 10 };
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `expected ${a} ~ ${b}`);

// ── ViewDef.crop conversion ──────────────────────────────────────────────
t("viewDefCropToRect: {x, y, w, h} becomes an XZ rect", () => {
  assert.deepStrictEqual(m.viewDefCropToRect({ x: 1, y: 2, w: 8, h: 6 }), { minX: 1, minZ: 2, maxX: 9, maxZ: 8 });
  assert.strictEqual(m.viewDefCropToRect(null), null);
  assert.strictEqual(m.viewDefCropToRect(undefined), null);
  assert.strictEqual(m.viewDefCropToRect({ x: 0, y: 0, w: 0, h: 5 }), null);
  assert.strictEqual(m.viewDefCropToRect({ x: 0, y: 0, w: -3, h: 5 }), null);
  assert.strictEqual(m.viewDefCropToRect({ x: NaN, y: 0, w: 5, h: 5 }), null);
});

t("rectToViewDefCrop round-trips viewDefCropToRect", () => {
  assert.deepStrictEqual(m.rectToViewDefCrop(rect), { x: 0, y: 0, w: 10, h: 10 });
  assert.deepStrictEqual(m.viewDefCropToRect(m.rectToViewDefCrop({ minX: -4, minZ: 2, maxX: 3, maxZ: 9 })), { minX: -4, minZ: 2, maxX: 3, maxZ: 9 });
});

// ── Scope boxes ──────────────────────────────────────────────────────────
t("scopeBoxToCrop: footprint + Y band", () => {
  assert.deepStrictEqual(
    m.scopeBoxToCrop({ min: { x: 1, y: 0, z: 2 }, max: { x: 9, y: 4, z: 8 } }),
    { minX: 1, minZ: 2, maxX: 9, maxZ: 8, minY: 0, maxY: 4 },
  );
});

t("scopeBoxesForView: only boxes applied to the view", () => {
  sb.resetScopeBoxes();
  const a = sb.createScopeBox({ name: "A" });
  const b = sb.createScopeBox({ name: "B" });
  sb.applyToView(a.id, "plan-level-0");
  sb.applyToView(b.id, "plan-level-1");
  assert.deepStrictEqual(sb.scopeBoxesForView("plan-level-0").map((x) => x.id), [a.id]);
  assert.deepStrictEqual(sb.scopeBoxesForView("plan-level-1").map((x) => x.id), [b.id]);
  assert.deepStrictEqual(sb.scopeBoxesForView("plan-level-9"), []);
  sb.resetScopeBoxes();
});

// ── Intersection / resolution ────────────────────────────────────────────
t("intersectCrops: overlapping rects intersect on both axes", () => {
  const c = m.intersectCrops(
    { minX: 0, minZ: 0, maxX: 10, maxZ: 10 },
    { minX: 5, minZ: 4, maxX: 20, maxZ: 6 },
  );
  assert.deepStrictEqual(c, { minX: 5, minZ: 4, maxX: 10, maxZ: 6 });
});

t("intersectCrops: Y bands intersect; a side without a band does not constrain Y", () => {
  const both = m.intersectCrops(
    { minX: 0, minZ: 0, maxX: 10, maxZ: 10, minY: 0, maxY: 6 },
    { minX: 0, minZ: 0, maxX: 10, maxZ: 10, minY: 2, maxY: 4 },
  );
  assert.strictEqual(both.minY, 2);
  assert.strictEqual(both.maxY, 4);
  const one = m.intersectCrops(
    { minX: 0, minZ: 0, maxX: 10, maxZ: 10 },
    { minX: 0, minZ: 0, maxX: 10, maxZ: 10, minY: 1, maxY: 3 },
  );
  assert.strictEqual(one.minY, 1);
  assert.strictEqual(one.maxY, 3);
});

t("intersectCrops: disjoint rects give an inverted rect (culls everything, not 'no crop')", () => {
  const c = m.intersectCrops(
    { minX: 0, minZ: 0, maxX: 2, maxZ: 2 },
    { minX: 5, minZ: 5, maxX: 8, maxZ: 8 },
  );
  assert.ok(c.minX > c.maxX && c.minZ > c.maxZ);
  assert.strictEqual(m.pointInCrop(1, 1, c), false);
});

t("resolvePlanCrop: view crop only, scope box only, both, neither", () => {
  assert.deepStrictEqual(
    m.resolvePlanCrop({ viewCrop: { x: 1, y: 2, w: 8, h: 6 } }),
    { minX: 1, minZ: 2, maxX: 9, maxZ: 8 },
  );
  assert.deepStrictEqual(
    m.resolvePlanCrop({ scopeBoxes: [{ min: { x: 1, y: 0, z: 2 }, max: { x: 9, y: 4, z: 8 } }] }),
    { minX: 1, minZ: 2, maxX: 9, maxZ: 8, minY: 0, maxY: 4 },
  );
  const both = m.resolvePlanCrop({
    viewCrop: { x: 0, y: 0, w: 10, h: 10 },
    scopeBoxes: [{ min: { x: 5, y: 1, z: 5 }, max: { x: 20, y: 3, z: 20 } }],
  });
  assert.deepStrictEqual(both, { minX: 5, minZ: 5, maxX: 10, maxZ: 10, minY: 1, maxY: 3 });
  assert.strictEqual(m.resolvePlanCrop({}), null);
  assert.strictEqual(m.resolvePlanCrop({ viewCrop: null, scopeBoxes: [] }), null);
});

// ── Segment clipping ─────────────────────────────────────────────────────
t("clipSegmentToCrop: inside unchanged, crossing clipped to the boundary, outside dropped", () => {
  assert.deepStrictEqual(m.clipSegmentToCrop(2, 2, 8, 8, rect), [2, 2, 8, 8]);
  assert.deepStrictEqual(m.clipSegmentToCrop(-5, 5, 15, 5, rect), [0, 5, 10, 5]);
  assert.deepStrictEqual(m.clipSegmentToCrop(5, -5, 5, 15, rect), [5, 0, 5, 10]);
  assert.strictEqual(m.clipSegmentToCrop(-5, -5, -1, -1, rect), null);
  assert.strictEqual(m.clipSegmentToCrop(11, 5, 20, 5, rect), null);
});

t("clipSegmentToCrop: a wall crossing the boundary draws up to it (not dropped whole)", () => {
  const clipped = m.clipSegmentToCrop(8, 5, 14, 5, rect);
  assert.deepStrictEqual(clipped, [8, 5, 10, 5]);
});

// ── Polygon clipping ─────────────────────────────────────────────────────
t("clipPolygonToCrop: inside kept, partial clipped, outside dropped", () => {
  assert.deepStrictEqual(
    m.clipPolygonToCrop([[2, 2], [8, 2], [8, 8], [2, 8]], rect),
    [[2, 2], [8, 2], [8, 8], [2, 8]],
  );
  const clipped = m.clipPolygonToCrop([[5, 5], [15, 5], [15, 15], [5, 15]], rect);
  assert.ok(clipped.length >= 3);
  for (const [x, z] of clipped) {
    assert.ok(x >= 0 && x <= 10 && z >= 0 && z <= 10, `clipped point ${x},${z} outside rect`);
  }
  assert.deepStrictEqual(m.clipPolygonToCrop([[20, 20], [30, 20], [30, 30], [20, 30]], rect), []);
});

// ── Points / arcs ────────────────────────────────────────────────────────
t("pointInCrop / bboxIntersectsCrop: edges count as inside", () => {
  assert.strictEqual(m.pointInCrop(0, 0, rect), true);
  assert.strictEqual(m.pointInCrop(10, 10, rect), true);
  assert.strictEqual(m.pointInCrop(10.001, 5, rect), false);
  assert.strictEqual(m.bboxIntersectsCrop(-1, -1, 0, 0, rect), true);
  assert.strictEqual(m.bboxIntersectsCrop(11, 11, 20, 20, rect), false);
});

t("arcIntersectsCrop: swing inside kept, swing far outside culled", () => {
  assert.strictEqual(m.arcIntersectsCrop(5, 5, 1, rect), true);
  assert.strictEqual(m.arcIntersectsCrop(9.5, 5, 1, rect), true);
  assert.strictEqual(m.arcIntersectsCrop(20, 20, 1, rect), false);
});

// ── Whole-geometry application ───────────────────────────────────────────
const segs = () => ([
  { x1: 2, z1: 5, x2: 8, z2: 5, kind: "cut" },
  { x1: 8, z1: 5, x2: 14, z2: 5, kind: "cut" },
  { x1: 20, z1: 20, x2: 30, z2: 20, kind: "cut" },
]);
const arcs = () => ([
  { cx: 5, cz: 5, r: 1, start: 0, end: 1.57, kind: "door-swing" },
  { cx: 20, cz: 20, r: 1, start: 0, end: 1.57, kind: "door-swing" },
]);
const texts = () => ([
  { x: 5, z: 5, text: "inside", kind: "level" },
  { x: 20, z: 20, text: "outside", kind: "level" },
  { x: 12, z: 5, text: "G1", kind: "grid", anchor: "middle", size: 0.6 },
]);
const fills = () => ([
  { points: [[2, 2], [8, 2], [8, 8], [2, 8]], color: "#6b7280" },
  { points: [[20, 20], [30, 20], [30, 30], [20, 30]], color: "#6b7280" },
]);

t("applyCropToPlanGeometry: crossing wall clipped, outside wall dropped, swing kept/cut", () => {
  const out = m.applyCropToPlanGeometry({ segments: segs(), arcs: arcs(), texts: texts(), fills: fills() }, rect);
  assert.strictEqual(out.segments.length, 2);
  assert.deepStrictEqual([out.segments[0].x1, out.segments[0].x2], [2, 8]);
  assert.deepStrictEqual([out.segments[1].x1, out.segments[1].x2], [8, 10]);
  assert.strictEqual(out.arcs.length, 1);
  assert.strictEqual(out.arcs[0].cx, 5);
});

t("applyCropToPlanGeometry: outside texts culled, grid bubble clamps onto the boundary", () => {
  const out = m.applyCropToPlanGeometry({ segments: [], arcs: [], texts: texts(), fills: [] }, rect);
  assert.strictEqual(out.texts.length, 2);
  const grid = out.texts.find((x) => x.kind === "grid");
  assert.ok(grid, "grid bubble survives");
  assert.strictEqual(grid.x, 10);
  assert.strictEqual(grid.z, 5);
  assert.ok(!out.texts.some((x) => x.text === "outside"), "outside level text culled");
});

t("applyCropToPlanGeometry: fills clipped to the rect, outside fills dropped", () => {
  const out = m.applyCropToPlanGeometry({ segments: [], arcs: [], texts: [], fills: fills() }, rect);
  assert.strictEqual(out.fills.length, 1);
  assert.deepStrictEqual(out.fills[0].points, [[2, 2], [8, 2], [8, 8], [2, 8]]);
  const partial = m.applyCropToPlanGeometry({
    segments: [], arcs: [], texts: [],
    fills: [{ points: [[5, 5], [15, 5], [15, 15], [5, 15]], color: "#6b7280" }],
  }, rect);
  assert.strictEqual(partial.fills.length, 1);
  for (const [x, z] of partial.fills[0].points) {
    assert.ok(x >= 0 && x <= 10 && z >= 0 && z <= 10, `clipped fill point ${x},${z} outside rect`);
  }
});

t("applyCropToPlanGeometry: slivers left by the clip are dropped (5 mm floor)", () => {
  const out = m.applyCropToPlanGeometry({
    segments: [{ x1: 9.999, z1: 5, x2: 10.004, z2: 5, kind: "cut" }],
    arcs: [], texts: [], fills: [],
  }, rect);
  assert.strictEqual(out.segments.length, 0);
});

// ── Source pins: the wiring that makes the crop real ─────────────────────
const src = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

t("pin: plan generator applies the crop before computing bounds", () => {
  const g = src("src/modules/drawings/plan-generator.ts");
  assert.ok(g.includes("applyCropToPlanGeometry"), "generator imports the crop filter");
  assert.ok(g.includes("opts.crop"), "generator reads the crop option");
  assert.ok(g.includes("opts.crop?.minY"), "generator intersects the scope-box Y band");
});

t("pin: canonical plan generator reads ViewDef.crop + scope boxes", () => {
  const g = src("src/modules/views/generators/plan.ts");
  assert.ok(g.includes("resolvePlanCrop"), "canonical path resolves the effective crop");
  assert.ok(g.includes("def.crop"), "canonical path reads the stored crop");
  assert.ok(g.includes("scopeBoxesForView(def.id)"), "canonical path applies scope boxes for the view");
});

t("pin: panel resolves the live crop id per level and never uses the hard-coded id", () => {
  const p = src("src/features/plan-view-panel.ts");
  assert.ok(p.includes("currentPlanCropViewId()"), "panel resolves the crop view id per level");
  assert.ok(!p.includes("PLAN_CROP_ID"), "hard-coded plan-view-1 id is gone from the panel");
  assert.ok(p.includes("syncCropFromViewDef()"), "panel adopts the stored crop on level switch");
  assert.ok(p.includes("persistCropToViewDef"), "panel persists live crop changes to the store");
  assert.ok(p.includes("data-obs-annotation"), "panel draws annotation in its own group");
  assert.ok(p.includes("obs-plan-anno-crop-clip"), "panel has a second clipPath for annotation");
  assert.ok(p.includes("getAnnotationCropRect"), "panel reads the annotation crop boundary");
});

t("pin: merged plan extras are cropped to the same crop as the base plan", () => {
  const p = src("src/features/plan-view-panel.ts");
  const body = p.match(/function withPlanExtras\(plan: PlanView[\s\S]*?\n\}/);
  assert.ok(body, "withPlanExtras not found");
  assert.ok(body[0].includes("crop?: PlanCrop | null"), "withPlanExtras takes no crop");
  assert.ok(body[0].includes("applyCropToPlanGeometry"), "merged extras are not cropped");
  assert.ok(body[0].includes("bounds: { minX, minZ, maxX, maxZ }"), "cropped extras do not recompute the bounds");
  // Both merge sites: the regenerate path passes the selected level's elevation
  // and the soft refresh passes the bound view's level elevation, which is the
  // same number for a floor plan and the view's own level for a ceiling plan.
  const calls = p.match(/withPlanExtras\(plan, (?:selected\.elevation|viewLevelElevation|levelElevation), effectiveCrop\)/g) ?? [];
  assert.strictEqual(calls.length, 2, `both merge sites must pass the effective crop (found ${calls.length})`);
});

t("pin: crop region module owns the annotation boundary", () => {
  const c = src("src/features/crop-region.ts");
  assert.ok(c.includes("getAnnotationCropRect"), "annotation rect resolver exists");
  assert.ok(c.includes("setAnnotationCrop"), "annotation rect setter exists");
  assert.ok(c.includes("annotationCrop?:"), "region stores the explicit annotation boundary");
});

t("pin: ViewDef stores the crop and the annotation crop", () => {
  const v = src("src/modules/views/types.ts");
  assert.ok(v.includes("annotationCrop?:"), "ViewDef has the annotationCrop field");
  assert.ok(v.includes("crop: { x: number; y: number; w: number; h: number } | null"), "ViewDef keeps the crop field");
});

t("pin: SVG renderer clips the annotation layer only", () => {
  const s = src("src/modules/views/renderers/svg.ts");
  assert.ok(s.includes("annotationCrop?:"), "renderer accepts an annotation crop");
  assert.ok(s.includes("obs-anno-crop-clip"), "renderer defines the annotation clipPath");
  assert.ok(s.includes("\"annotation\""), "renderer renders the annotation layer");
});

t("pin: views panel passes the stored annotation crop to the renderer", () => {
  const v = src("src/features/views-panel.ts");
  assert.ok(v.includes("annotationCrop: view.annotationCrop"), "views panel reads the stored annotation crop");
});

t("pin: scope-box registry answers 'applied to this view'", () => {
  const s = src("src/modules/scope-box/scope-box.ts");
  assert.ok(s.includes("scopeBoxesForView"), "scopeBoxesForView exists");
});

t("pin: plan-view-controls keeps the never-active fallback (not a live id)", () => {
  const c = src("src/modules/views/plan-view-controls.ts");
  assert.ok(c.includes('PLAN_CROP_FALLBACK_VIEW_ID = "plan-view-1"'), "fallback constant preserved");
});

console.log(`\nplan-crop-r14: ${pass} passed, ${fail} failed`);
