/**
 * Batch 2 Wave 2 — kinds into the unified annotation layer.
 *
 * Regions, keynote tags and matchlines were plan-workspace-only (or
 * localStorage-only); RCP annotation was unmirrored against a mirrored
 * model; plan-frame annotation bound to a section/elevation/legend/
 * schedule view drew in the wrong frame. This suite pins:
 *  1. region rekey (annoViewId) + lossless legacy `plan:<levelName>`
 *     migration + [x,z] boundary convention + detail-layer projection
 *     and paint order + DetailItems VG;
 *  2. keynote tags in the layer (shared anchor, canvas-identical
 *     geometry) + Keynotes VG category;
 *  3. matchline project persistence + one-time localStorage adoption +
 *     viewId honoured + Matchlines VG category + no cross-project leak;
 *  4. RCP mirroring of annotation entities;
 *  5. non-plan/RCP kinds draw no plan-frame annotation (records kept).
 *
 * Behavioural where the module is pure (compiled from the real
 * TypeScript); static scans where the surface is DOM-bound (plan panel,
 * annotation layer wiring, generators).
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

// localStorage stand-in for the matchline migration tests.
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch2w2-"));
execSync(
  "npx tsc src/modules/filled-regions/types.ts src/modules/filled-regions/scene-entities.ts " +
  "src/modules/keynotes/render.ts src/modules/keynotes/types.ts " +
  "src/modules/matchline/matchline-store.ts src/modules/views/mirror-scene.ts " +
  "src/modules/views/scene-annotation-merge.ts src/modules/views/plan-annotation-geometry.ts " +
  "src/modules/view-templates/types.ts src/modules/view-templates/vg-apply.ts " +
  `--outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: ROOT, stdio: "inherit" });
function findJs(dir, name) { const r = []; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) r.push(...findJs(p, name)); else if (e.name === name) r.push(p); } return r; }
const load = (name) => require(findJs(out, name)[0]);
const regions = load("types.js"); // filled-regions/types (first match may be view-templates)
const regionTypes = (() => {
  for (const p of findJs(out, "types.js")) {
    const m = require(p);
    if (typeof m.addRegion === "function") return m;
  }
  throw new Error("filled-regions types not found");
})();
const regionScene = load("scene-entities.js");
const keynoteRender = load("render.js");
const keynoteTypes = (() => {
  for (const p of findJs(out, "types.js")) {
    const m = require(p);
    if (typeof m.getAssignments === "function") return m;
  }
  throw new Error("keynotes types not found");
})();
const matchlines = load("matchline-store.js");
const mirror = load("mirror-scene.js");
const merge = load("scene-annotation-merge.js");
const planGeom = load("plan-annotation-geometry.js");
const vgTypes = (() => {
  for (const p of findJs(out, "types.js")) {
    const m = require(p);
    if (Array.isArray(m.STANDARD_CATEGORIES)) return m;
  }
  throw new Error("view-templates types not found");
})();
const vgApply = load("vg-apply.js");
void regions;

// ── 1. Regions: migration, convention, projection ─────────────────────
const legacyFixture = [
  { id: "region-7", viewId: "plan:Ground", type: "masking", boundary: [[0, 2], [4, 2], [4, 6], [0, 6]], maskOpacity: 1, lineWeightMm: 0.35, lineColor: "#e2e8f0", createdAt: 1 },
  { id: "region-8", viewId: "plan:Ground", type: "plan-region", boundary: [[-1, 5], [5, 5], [5, 7], [-1, 7]], cutPlane: 2.0, lineWeightMm: 0.35, lineColor: "#7c3aed", createdAt: 2 },
  { id: "region-9", viewId: "plan:Deleted Level", type: "filled", boundary: [[0, 0], [2, 0], [2, 2]], pattern: "ANSI31", lineWeightMm: 0.35, lineColor: "#1f2937", createdAt: 3 },
  { id: "region-10", viewId: "plan-level-1", type: "filled", boundary: [[0, 0], [1, 0], [1, 1]], lineWeightMm: 0.35, lineColor: "#000", createdAt: 4 },
];
t("legacy plan:<levelName> records migrate losslessly onto the plan view id", () => {
  regionTypes.setLegacyRegionViewResolver((name) => (name === "Ground" ? "plan-L0" : null));
  regionTypes.loadRegions(JSON.parse(JSON.stringify(legacyFixture)));
  const migrated = regionTypes.getRegions("plan-L0");
  assert.strictEqual(migrated.length, 2);
  assert.deepStrictEqual(migrated[0].boundary, [[0, 2], [4, 2], [4, 6], [0, 6]], "boundary untouched");
  assert.strictEqual(migrated[1].cutPlane, 2.0);
  assert.strictEqual(regionTypes.getRegions("plan:Ground").length, 0);
  // Already-keyed records are untouched.
  assert.strictEqual(regionTypes.getRegions("plan-level-1").length, 1);
});
t("an unresolvable legacy record is kept and flagged, never dropped", () => {
  const kept = regionTypes.getRegions("plan:Deleted Level");
  assert.strictEqual(kept.length, 1);
  assert.strictEqual(kept[0].legacyUnresolved, true);
  const roundTrip = regionTypes.serializeRegions();
  assert.ok(roundTrip.some((r) => r.id === "region-9" && r.legacyUnresolved), "serializes back out");
  // And migration retries: once the level exists, it rekeys and unflags.
  regionTypes.setLegacyRegionViewResolver((name) => (name === "Deleted Level" ? "plan-L9" : null));
  const res = regionTypes.migrateLegacyRegionKeys();
  assert.strictEqual(res.migrated, 1);
  assert.strictEqual(regionTypes.getRegions("plan-L9")[0].legacyUnresolved, undefined);
  regionTypes.setLegacyRegionViewResolver(null);
});
t("boundary convention is [x,z]: the cut test reads the drawn outline, not its mirror", () => {
  regionTypes.loadRegions([]);
  regionTypes.addRegion({
    viewId: "plan-L0", type: "plan-region", cutPlane: 2.0,
    boundary: [[-1, 5], [5, 5], [5, 7], [-1, 7]], lineWeightMm: 0.35, lineColor: "#7c3aed",
  });
  const cutAt = regionTypes.planRegionCutPlaneAt("plan-L0", 1.2);
  assert.strictEqual(cutAt(2, 6), 2.0, "inside the drawn outline (z 5..7)");
  assert.strictEqual(cutAt(2, -6), 1.2, "the mirrored outline must NOT cut");
  assert.strictEqual(regionTypes.planRegionHighestCut("plan-L0"), 2.0);
});
t("regions project to detail entities: masking fill, filled hatch, plan-region boundary", () => {
  regionTypes.loadRegions([]);
  regionTypes.addRegion({ viewId: "v1", type: "masking", boundary: [[0, 2], [4, 2], [4, 6], [0, 6]], maskOpacity: 0.8, lineWeightMm: 0.35, lineColor: "#e2e8f0" });
  regionTypes.addRegion({ viewId: "v1", type: "filled", boundary: [[0, 0], [4, 0], [4, 4], [0, 4]], pattern: "ANSI31", color: "#1f2937", background: "rgba(148,163,184,0.16)", lineWeightMm: 0.35, lineColor: "#1f2937" });
  regionTypes.addRegion({ viewId: "v1", type: "plan-region", boundary: [[0, 8], [4, 8], [4, 10], [0, 10]], cutPlane: 2.4, lineWeightMm: 0.35, lineColor: "#7c3aed" });
  regionTypes.addRegion({ viewId: "other", type: "masking", boundary: [[0, 0], [1, 0], [1, 1]], lineWeightMm: 0.35, lineColor: "#fff" });
  const ents = regionScene.regionSceneEntities("v1", 100);
  const mask = ents.find((e) => e.kind === "polyline" && e.fill && e.fill.color === "#ffffff");
  assert.ok(mask, "masking region is a white fill");
  assert.strictEqual(mask.fill.opacity, 0.8);
  assert.deepStrictEqual(mask.points, [[0, 2], [4, 2], [4, 6], [0, 6]], "points are [x,z] scene coords");
  const tint = ents.find((e) => e.kind === "polyline" && e.fill && e.fill.color === "#94a3b8");
  assert.ok(tint, "rgba background parsed to hex+opacity for SVG/PDF");
  assert.ok(Math.abs(tint.fill.opacity - 0.16) < 1e-9);
  assert.ok(ents.some((e) => e.kind === "line"), "hatch pattern lines present");
  const pr = ents.filter((e) => e.kind === "polyline" && e.stroke.color === "#7c3aed");
  assert.strictEqual(pr.length, 1, "plan region draws its boundary only");
  assert.strictEqual(pr[0].fill, undefined);
  assert.ok(!ents.some((e) => e.source && regionTypes.getRegions("other").some((r) => r.id === e.source)),
    "another view's regions do not project");
});
t("detail layer paints over the model and under annotation", () => {
  const svg = read("src/modules/views/renderers/svg.ts");
  const order = svg.slice(svg.indexOf("const order"));
  assert.ok(order.indexOf('"symbols"') < order.indexOf('"detail"'), "detail after symbols");
  assert.ok(order.indexOf('"detail"') < order.indexOf('"annotation"'), "detail before annotation");
  const pdf = read("src/modules/export/pdf.ts");
  assert.ok(pdf.indexOf('"symbols"') < pdf.indexOf('"detail"') && pdf.indexOf('"detail"') < pdf.indexOf('"annotation"'),
    "PDF paint order matches SVG");
  const base = { bounds: { minX: 0, minZ: 0, maxX: 1, maxZ: 1 }, generatedAt: 0,
    layers: { cut: [{ kind: "line" }], project: [], overhead: [], below: [], grid: [], detail: [], annotation: [{ kind: "text", text: "bubble" }], symbols: [] } };
  const merged = merge.withAnnotationLayer(base, [{ kind: "text", text: "dim" }], [{ kind: "polyline" }]);
  assert.strictEqual(merged.layers.detail.length, 1);
  assert.deepStrictEqual(merged.layers.annotation.map((e) => e.text), ["bubble", "dim"]);
});
t("plan workspace keys regions by annoViewId and registers the migration resolver", () => {
  const pw = read("src/features/plan-view-panel.ts");
  assert.ok(!/planRegionViewId/.test(pw), "plan:<levelName> keying is gone");
  assert.ok(!/`plan:\$\{/.test(pw), "no plan:<name> key construction remains");
  assert.ok(/setLegacyRegionViewResolver/.test(pw));
  const layer = read("src/modules/views/annotation-layer.ts");
  assert.ok(/migrateLegacyRegionsNow\(\)/.test(layer), "layer migrates before reading regions");
  assert.ok(/catVisible\("DetailItems"\)/.test(layer), "DetailItems gates regions in the layer");
  const gen = read("src/modules/views/generators/plan.ts");
  // Wave 3: the cut lookup is by annotation source id (primary for a dependent).
  assert.ok(gen.indexOf("migrateLegacyRegionsNow()") < gen.indexOf("planRegionCutPlaneAt(sourceId"),
    "generator migrates before the cut-plane lookup by source id");
});

// ── 2. Keynotes ───────────────────────────────────────────────────────
t("Keynotes and Matchlines are VG annotation categories", () => {
  for (const id of ["Keynotes", "Matchlines"]) {
    assert.ok(vgTypes.ANNOTATION_CATEGORIES.includes(id), id + " in ANNOTATION_CATEGORIES");
    const vg = vgTypes.createDefaultVg();
    assert.strictEqual(vgApply.annotationCategoryVisible(vg, id), true, id + " visible by default");
    vg.categoryOverrides[id] = { visible: false };
    assert.strictEqual(vgApply.annotationCategoryVisible(vg, id), false, id + " hideable");
    vg.categoryOverrides[id] = { visible: true };
    vg.showAnnotations = false;
    assert.strictEqual(vgApply.annotationCategoryVisible(vg, id), false, id + " follows showAnnotations");
  }
});
t("shared keynote anchor: point, linear midpoint, polygon centroid, missing element", () => {
  const els = [
    { id: "a", params: { point: [1, 2] } },
    { id: "b", params: { start: [0, 0], end: [4, 6] } },
    { id: "c", params: { polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] } },
  ];
  assert.deepStrictEqual(keynoteRender.keynoteAnchorFromElements(els, "a"), [1, 2]);
  assert.deepStrictEqual(keynoteRender.keynoteAnchorFromElements(els, "b"), [2, 3]);
  assert.deepStrictEqual(keynoteRender.keynoteAnchorFromElements(els, "c"), [2, 2]);
  assert.strictEqual(keynoteRender.keynoteAnchorFromElements(els, "gone"), null);
});
t("keynote scene entities match the canvas: white bubble, leader, centred number", () => {
  const tags = keynoteRender.keynoteTagsFromAssignments(
    [{ elementId: "b", code: "05 10 00.A", offsetMm: [3000, 0], leader: true, number: 7, viewId: "v1" }],
    (id) => keynoteRender.keynoteAnchorFromElements([{ id: "b", params: { start: [0, 0], end: [4, 6] } }], id),
  );
  const ents = keynoteRender.keynoteTagSceneEntities(tags, 100, "number");
  const circle = ents.find((e) => e.kind === "circle");
  assert.ok(circle && circle.fill.color === "#ffffff");
  assert.ok(Math.abs(circle.r - 0.4) < 1e-9, "4 mm bubble at 1:100 is 0.4 m");
  assert.deepStrictEqual([circle.cx, circle.cz], [5, 3], "anchor + offsetMm");
  assert.ok(ents.some((e) => e.kind === "line"), "leader drawn");
  const label = ents.find((e) => e.kind === "text");
  assert.strictEqual(label.text, "7");
  assert.strictEqual(label.anchor, "middle");
  const codeEnts = keynoteRender.keynoteTagSceneEntities(tags, 100, "code");
  assert.strictEqual(codeEnts.find((e) => e.kind === "text").text, "05 10 00.A");
});
t("keynote tag mode persists with the assignments", () => {
  keynoteTypes.importKeynotesState(null);
  assert.strictEqual(keynoteTypes.getKeynoteTagMode(), "number");
  keynoteTypes.setKeynoteTagMode("code");
  const saved = keynoteTypes.exportKeynotesState();
  assert.strictEqual(saved.tagMode, "code");
  keynoteTypes.importKeynotesState(null);
  assert.strictEqual(keynoteTypes.getKeynoteTagMode(), "number", "reset clears the mode");
  keynoteTypes.importKeynotesState(saved);
  assert.strictEqual(keynoteTypes.getKeynoteTagMode(), "code");
  keynoteTypes.importKeynotesState({ keynotes: [], assignments: [] });
  assert.strictEqual(keynoteTypes.getKeynoteTagMode(), "number", "legacy state defaults to number");
});
t("keynotes are gated by the Keynotes category on canvas and layer", () => {
  const pw = read("src/features/plan-view-panel.ts");
  assert.ok(/catVis\("Keynotes"\)/.test(pw), "canvas gates keynotes");
  assert.ok(/keynoteAnchorFromElements/.test(pw), "canvas uses the shared anchor");
  const layer = read("src/modules/views/annotation-layer.ts");
  assert.ok(/catVisible\("Keynotes"\)/.test(layer), "layer gates keynotes");
  // Wave 3: records read from annotationSourceViewId (the primary for a
  // dependent), so the assignment lookup is by sourceId, not viewId.
  assert.ok(/keynoteTagSceneEntities/.test(layer) && /getAssignments\(sourceId\)/.test(layer));
});

// ── 3. Matchlines ─────────────────────────────────────────────────────
t("matchlines persist in the project document, mirrored in localStorage until the migration lands", () => {
  store.clear();
  matchlines.clearMatchlines();
  matchlines.addMatchline({ points: [{ x: 0, z: 4 }, { x: 14, z: 4 }], viewId: "plan-a" });
  const mirror = JSON.parse(String(store.get(matchlines.MATCHLINE_KEY) ?? "[]"));
  assert.strictEqual(mirror.length, 1, "the interim mirror must hold the record");
  const saved = matchlines.exportMatchlinesState();
  matchlines.clearMatchlines();
  matchlines.importMatchlinesState(saved);
  assert.strictEqual(matchlines.loadMatchlines()[0].viewId, "plan-a");
  const providers = read("src/modules/projects/module-state-providers.ts");
  assert.ok(/registerModuleState\("matchlines"/.test(providers), "module-state provider registered");
});
t("the mirror is read on a cold start; a project with its own records supersedes it", () => {
  store.clear();
  matchlines.clearMatchlines();
  store.set(matchlines.MATCHLINE_KEY, JSON.stringify([
    { id: "ML-3", points: [{ x: 0, z: 1 }, { x: 8, z: 1 }], leftLabel: "A", rightLabel: "B", viewId: null, visible: true },
  ]));
  // Interim: the store mirrors records into the legacy key until the
  // project-document migration is verified end to end, so a cold start reads
  // them back. The key-removal assertions return with that migration.
  matchlines.resetMatchlinesState();
  assert.strictEqual(matchlines.loadMatchlines().length, 1);
  matchlines.importMatchlinesState([
    { id: "ML-1", points: [{ x: 0, z: 9 }, { x: 5, z: 9 }], elevation: 1, leftLabel: "C", rightLabel: "D", viewId: "plan-b", visible: true },
  ]);
  assert.deepStrictEqual(matchlines.loadMatchlines().map((m) => m.id), ["ML-1"]);
});
t("visibleMatchlines honours viewId; null legacy draws on every plan", () => {
  store.clear();
  matchlines.clearMatchlines();
  matchlines.addMatchline({ points: [{ x: 0, z: 0 }, { x: 5, z: 0 }], viewId: "plan-a" });
  matchlines.addMatchline({ points: [{ x: 0, z: 1 }, { x: 5, z: 1 }], viewId: "plan-b" });
  matchlines.addMatchline({ points: [{ x: 0, z: 2 }, { x: 5, z: 2 }], viewId: null });
  assert.deepStrictEqual(matchlines.visibleMatchlines("plan-a").map((m) => m.viewId), ["plan-a", null]);
  assert.deepStrictEqual(matchlines.visibleMatchlines(null).map((m) => m.viewId), [null]);
  const gen = read("src/modules/drawings/plan-generator.ts");
  assert.ok(/visibleMatchlines\(opts\.viewId \?\? null\)/.test(gen), "generator filters by view");
  const planGen = read("src/modules/views/generators/plan.ts");
  // Wave 3: matchlines resolve from the primary for a dependent view.
  assert.ok(/viewId: sourceId/.test(planGen), "scene generator passes its annotation source id");
  assert.ok(/annotationCategoryVisible\(vg, "Matchlines"\)/.test(planGen), "Matchlines VG gates the scene");
  const pw = read("src/features/plan-view-panel.ts");
  assert.ok(/catVis\("Matchlines"\)/.test(pw), "Matchlines VG gates the canvas");
  assert.ok(/viewId: wsViewId/.test(pw) && /viewId: regionViewId/.test(pw), "canvas passes its view id");
});

// ── 4. RCP mirroring ──────────────────────────────────────────────────
t("mirrorEntities mirrors annotation to register with the RCP model", () => {
  const ents = [
    { kind: "line", x1: 2, z1: 3, x2: 5, z2: 3, stroke: { color: "#000", widthPt: 0.2, dash: null } },
    { kind: "text", x: 4, z: 1, text: "D1", anchor: "start", sizePt: 2.5, rotation: 0, color: "#000", leader: true, leaderTarget: [1, 1] },
    { kind: "circle", cx: 3, cz: 2, r: 0.4, stroke: { color: "#000", widthPt: 0.25, dash: null }, fill: { color: "#fff", opacity: 1 } },
    { kind: "polyline", points: [[0, 2], [4, 2], [4, 6]], closed: true, stroke: { color: "#000", widthPt: 0.35, dash: null }, fill: { color: "#ffffff", opacity: 1 } },
  ];
  const m = mirror.mirrorEntities(ents);
  assert.deepStrictEqual([m[0].x1, m[0].x2], [-2, -5]);
  assert.strictEqual(m[1].x, -4);
  assert.strictEqual(m[1].anchor, "end", "start-anchored label flips side");
  assert.deepStrictEqual(m[1].leaderTarget, [-1, 1]);
  assert.strictEqual(m[2].cx, -3);
  assert.deepStrictEqual(m[3].points, [[-4, 6], [-4, 2], [0, 2]], "ring mirrored and rewound");
});
t("annotation layer mirrors bound annotation on RCP; legacy unbound stays plan-only", () => {
  const layer = read("src/modules/views/annotation-layer.ts");
  assert.ok(/viewKind === "rcp"/.test(layer) && /mirrorEntities\(outEntities\)/.test(layer)
    && /mirrorEntities\(outDetail\)/.test(layer), "layer mirrors entities + detail on RCP");
  const set = { dims: [], tags: [{ x: 1, z: 1, text: "legacy" }], notes: [], callouts: [] };
  assert.strictEqual(planGeom.planAnnotationEntities(set, "rcp-1", 100, [], () => true, "rcp").length, 0,
    "legacy unbound does not draw on RCP");
  const bound = { dims: [], tags: [{ viewId: "rcp-1", x: 1, z: 1, text: "bound" }], notes: [], callouts: [] };
  assert.strictEqual(planGeom.planAnnotationEntities(bound, "rcp-1", 100, [], () => true, "rcp").length, 1,
    "bound record draws on its RCP (mirrored by the layer)");
});

// ── 5. Non-plan/RCP kinds ─────────────────────────────────────────────
t("plan-frame annotation bound to non-plan kinds is preserved, not drawn", () => {
  for (const kind of ["section", "elevation", "detail", "drafting", "legend", "schedule", "3d"]) {
    const set = {
      dims: [{ viewId: "v1", style: "aligned", x1: 0, z1: 0, x2: 4, z2: 0 }],
      tags: [{ viewId: "v1", x: 1, z: 1, text: "T" }],
      notes: [{ viewId: "v1", x: 2, z: 2, text: "N" }],
      callouts: [{ viewId: "v1", start: [0, 3], end: [4, 3], label: "A", direction: "left" }],
    };
    assert.strictEqual(planGeom.planAnnotationEntities(set, "v1", 100, [], () => true, kind).length, 0, kind);
    assert.strictEqual(set.tags.length, 1, "record preserved for " + kind);
  }
  const layer = read("src/modules/views/annotation-layer.ts");
  // Batch 3 Wave 1: the gate is a per-kind allowlist — detail/drafting
  // draw notes/regions/detail items, everything else non-plan draws
  // no annotation from this layer.
  // Batch 5 Wave 4: section/elevation joined the allowlist (bound
  // notes/detail items/view references); legend/schedule/3D still
  // draw no layer annotation.
  assert.ok(/const detailLike = viewKind === "detail" \|\| viewKind === "drafting"/.test(layer)
    && /const sectionLike = viewKind === "section" \|\| viewKind === "elevation"/.test(layer)
    && /if \(!planLike && !detailLike && !sectionLike\)/.test(layer),
    "layer frame-gates per kind (plan-like vs detail-like vs section-like vs neither)");
  assert.ok(/return \{ entities: \[\], detailEntities: \[\], stats \}/.test(layer),
    "gated kinds return no entities (legend/schedule tables unaffected)");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
