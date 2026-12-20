/**
 * Batch 5 Wave 4 — repeating detail, break lines, symbols (north
 * arrow), view references, drafting dimensions, per-marker /
 * per-dependent hiding, sheet-bound revision clouds + delta corner,
 * section/elevation annotation authoring.
 *
 * Behavioural where modules are pure (detail-items geometry,
 * view-reference labels, cloud delta/sheet draw list, revision
 * model bindings, hidden-state helpers, plan projection filtering —
 * compiled from the real TypeScript); static scans where the
 * surface is DOM-bound (Views panel, Plan Workspace, sheets panel,
 * revision settings, ribbon, SVG/PDF composers).
 *
 * Pins: repeating fill/exact counts and spacing; break zigzag/S
 * paper amplitude; north needle follows true north; view-reference
 * placed/unplaced/deleted labels; drafting dimension measures frame
 * distance; delta corners in both axis conventions; sheet clouds
 * list/assign/unassigned honesty; hidden markers/annotation filter
 * the sheet projection; every surface wires the same record store.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

// Revision model persists to localStorage; stub before requiring it.
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch5w4-"));
execSync(
  `npx tsc src/modules/views/detail-items.ts src/modules/views/annotation-visibility.ts src/modules/views/plan-annotation-geometry.ts src/modules/revisions/model.ts src/modules/revisions/cloud-renderer.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: ROOT, stdio: "inherit" },
);
function findJs(dir, name) {
  const r = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) r.push(...findJs(p, name));
    else if (e.name === name) r.push(p);
  }
  return r;
}
const di = require(findJs(out, "detail-items.js")[0]);
const vis = require(findJs(out, "annotation-visibility.js")[0]);
const geom = require(findJs(out, "plan-annotation-geometry.js")[0]);
const revModel = require(findJs(out, "model.js").find((p) => p.includes("revisions")));
const cloudR = require(findJs(out, "cloud-renderer.js")[0]);
const viewStore = require(findJs(out, "store.js").find((p) => p.includes("views")));

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const texts = (ents) => ents.filter((e) => e.kind === "text").map((e) => e.text);
const base = { viewId: "v1", createdAt: 0 };

// ── Repeating detail ──────────────────────────────────────────────────
const rep = (patch = {}) => ({
  ...base, id: "r1", kind: "repeating", componentId: "anchor-bolt-16",
  start: [0, 0], end: [1, 0], spacingMm: 250, rotation: 0, scale: 1, ...patch,
});
t("repeating fill count: 1 m at 250 mm spacing = 5 copies inclusive", () => {
  assert.strictEqual(di.repeatingDetailCount(rep()), 5);
  assert.strictEqual(di.repeatingDetailCount(rep({ end: [0.9, 0] })), 4);
});
t("repeating exact count wins over fill and clamps", () => {
  assert.strictEqual(di.repeatingDetailCount(rep({ count: 3 })), 3);
  assert.strictEqual(di.repeatingDetailCount(rep({ count: 9999 })), 500);
});
t("repeating copies step along the run direction", () => {
  const ents = di.detailItemEntities(rep({ end: [0, 1], count: 3 }), 50, {});
  assert.ok(ents.length >= 3, "entities drawn");
  const zs = ents.flatMap((e) => e.kind === "line" ? [e.z1, e.z2]
    : e.kind === "polyline" ? e.points.map((p) => p[1]) : []);
  assert.ok(Math.max(...zs) > 0.45, "third copy near z=0.5, got " + Math.max(...zs));
});
t("repeating with a missing component draws an honest marker per copy", () => {
  const ents = di.detailItemEntities(
    rep({ componentId: "gone-comp", count: 2 }), 50, {});
  assert.ok(texts(ents).some((x) => x.includes("gone-comp")), texts(ents).join("|"));
});
t("detail item categories: view references own VG, rest DetailItems", () => {
  assert.strictEqual(di.detailItemCategory(rep()), "DetailItems");
  assert.strictEqual(di.detailItemCategory(
    { ...base, id: "x", kind: "view-reference", at: [0, 0], targetViewId: "v2" }),
    "ViewReferences");
});

// ── Break line ────────────────────────────────────────────────────────
const brk = (patch = {}) => ({
  ...base, id: "b1", kind: "break-line", start: [0, 0], end: [2, 0],
  style: "zigzag", sizeMm: 3, ...patch,
});
t("zigzag break jogs both sides of the run at paper amplitude", () => {
  const [pl] = di.detailItemEntities(brk(), 50, {});
  assert.strictEqual(pl.kind, "polyline");
  assert.strictEqual(pl.subcategory, "BreakLine");
  const amp = 3 * 50 / 1000; // paperToWorld: mm * scale / 1000
  const zs = pl.points.map((p) => p[1]);
  assert.ok(near(Math.max(...zs), amp, 1e-9), `max ${Math.max(...zs)} vs ${amp}`);
  assert.ok(near(Math.min(...zs), -amp, 1e-9));
  assert.deepStrictEqual(pl.points[0], [0, 0]);
  assert.deepStrictEqual(pl.points[pl.points.length - 1], [2, 0]);
});
t("S break samples a sine and scales with view scale", () => {
  const [pl] = di.detailItemEntities(brk({ style: "s" }), 100, {});
  assert.ok(pl.points.length > 10, "sampled curve");
  const amp = 3 * 100 / 1000;
  assert.ok(near(Math.max(...pl.points.map((p) => p[1])), amp, amp * 0.05));
});

// ── North arrow ───────────────────────────────────────────────────────
const north = (patch = {}) => ({
  ...base, id: "n1", kind: "north-arrow", at: [1, 1], sizeMm: 16, ...patch,
});
t("north arrow at angle 0 points +z with an N label", () => {
  const ents = di.detailItemEntities(north(), 50, { trueNorthAngle: 0 });
  const circle = ents.find((e) => e.kind === "circle");
  assert.ok(circle && near(circle.r, 16 / 2 * 50 / 1000, 1e-9), "paper diameter");
  const label = ents.find((e) => e.kind === "text");
  assert.strictEqual(label.text, "N");
  assert.ok(label.z > 1 && near(label.x, 1, 1e-9), "N above centre");
});
t("north arrow rotates with true north (90 deg points +x)", () => {
  const ents = di.detailItemEntities(north(), 50, { trueNorthAngle: 90 });
  const label = ents.find((e) => e.kind === "text");
  assert.ok(label.x > 1 && near(label.z, 1, 1e-6),
    `N at ${label.x},${label.z}`);
});

// ── View reference ────────────────────────────────────────────────────
t("view reference label: placed reads detail / sheet", () => {
  const label = di.resolveViewReferenceLabel(
    "v2",
    [{ number: "A-101", viewports: [{ viewId: "v2", detailNumber: 3 }] }],
    () => "Section A",
  );
  assert.deepStrictEqual(label,
    { name: "Section A", crossRef: "3 / A-101", deleted: false });
});
t("view reference label: unplaced and deleted are honest", () => {
  assert.strictEqual(
    di.resolveViewReferenceLabel("v2", [], () => "Plan").crossRef,
    "not on sheet");
  const gone = di.resolveViewReferenceLabel("v2", [], () => null);
  assert.strictEqual(gone.name, "view deleted");
  assert.strictEqual(gone.deleted, true);
});
t("deleted view reference bubble is dashed amber", () => {
  const item = { ...base, id: "vr1", kind: "view-reference", at: [0, 0], targetViewId: "gone" };
  const ents = di.detailItemEntities(item, 50, {
    viewReferenceLabel: (id) => di.resolveViewReferenceLabel(id, [], () => null),
  });
  const circle = ents.find((e) => e.kind === "circle");
  assert.ok(circle.stroke.dash, "dashed");
  assert.ok(texts(ents).includes("view deleted"));
});

// ── Drafting dimension ────────────────────────────────────────────────
t("drafting dimension text: mm under 2 m, metres above", () => {
  assert.strictEqual(di.draftingDimensionText(0.21), "210 mm");
  assert.strictEqual(di.draftingDimensionText(2.5), "2.500 m");
});
t("drafting dimension measures frame distance, offset in paper mm", () => {
  const item = {
    ...base, id: "dd1", kind: "drafting-dimension",
    start: [0, 0], end: [0.21, 0], offsetMm: 8,
  };
  const ents = di.detailItemEntities(item, 20, {});
  assert.ok(texts(ents).includes("210 mm"), texts(ents).join("|"));
  const dimLine = ents.filter((e) => e.kind === "line")
    .find((e) => near(e.z1, e.z2) && e.z1 > 0.1);
  assert.ok(dimLine, "offset line present");
  assert.ok(near(dimLine.z1, 8 * 20 / 1000, 1e-9),
    `offset ${dimLine.z1} = 8 paper mm at 1:20`);
});

// ── Move every kind ───────────────────────────────────────────────────
t("moveDetailItem translates every kind", () => {
  di.clearAllDetailItems();
  const items = [
    { ...base, id: "m-line", kind: "line", points: [[0, 0], [1, 0]], style: di.DEFAULT_DETAIL_LINE_STYLE },
    { ...base, id: "m-comp", kind: "component", componentId: "anchor-bolt-16", at: [0, 0], rotation: 0, scale: 1 },
    rep({ id: "m-rep" }),
    brk({ id: "m-brk" }),
    north({ id: "m-north", at: [0, 0] }),
    { ...base, id: "m-vr", kind: "view-reference", at: [0, 0], targetViewId: "v2" },
    { ...base, id: "m-dd", kind: "drafting-dimension", start: [0, 0], end: [1, 0], offsetMm: 8 },
  ];
  for (const item of items) {
    di.addDetailItem(item);
    assert.ok(di.moveDetailItem("v1", item.id, 2, 3), item.kind);
  }
  const moved = Object.fromEntries(di.getDetailItems("v1").map((i) => [i.id, i]));
  assert.deepStrictEqual(moved["m-line"].points, [[2, 3], [3, 3]]);
  assert.deepStrictEqual(moved["m-comp"].at, [2, 3]);
  assert.deepStrictEqual(moved["m-rep"].start, [2, 3]);
  assert.deepStrictEqual(moved["m-brk"].end, [4, 3]);
  assert.deepStrictEqual(moved["m-north"].at, [2, 3]);
  assert.deepStrictEqual(moved["m-vr"].at, [2, 3]);
  assert.deepStrictEqual(moved["m-dd"].end, [3, 3]);
});

// ── Per-view hiding ───────────────────────────────────────────────────
t("marker keys are stable per marker kind", () => {
  assert.strictEqual(
    vis.sectionMarkerKey({ linkedViewId: "s1", start: [0, 0], end: [1, 0] }),
    "section-view:s1");
  assert.strictEqual(vis.elevationMarkerKey("e1"), "elevation:e1");
  assert.strictEqual(vis.calloutMarkerKey("c1"), "callout:c1");
});
t("hidden helpers read the displayed view's lists", () => {
  const view = { hiddenMarkers: ["elevation:e1"], hiddenAnnotationIds: ["d1"] };
  assert.ok(vis.isMarkerHidden(view, "elevation:e1"));
  assert.ok(vis.isAnnotationHidden(view, "d1"));
  assert.strictEqual(vis.hiddenCount(view), 2);
  assert.strictEqual(vis.hiddenCount(null), 0);
});
t("hide/unhide write the view, dependent diverges from primary", () => {
  const primary = viewStore.createView({ kind: "plan", name: "W4 Primary" });
  const dependent = viewStore.createView({
    kind: "plan", name: "W4 Dependent", dependentOf: primary.id,
  });
  assert.ok(vis.hideAnnotationInView(dependent.id, "note-1"));
  assert.ok(vis.hideMarkerInView(dependent.id, "elevation:e1"));
  assert.strictEqual(vis.hiddenCount(viewStore.getView(dependent.id)), 2);
  assert.strictEqual(vis.hiddenCount(viewStore.getView(primary.id)), 0,
    "primary untouched — per-dependent hide");
  assert.strictEqual(vis.unhideAllInView(dependent.id), 2);
  assert.strictEqual(vis.hiddenCount(viewStore.getView(dependent.id)), 0);
});
t("plan projection filters hidden dims/tags/notes/markers", () => {
  const set = {
    dims: [{
      id: "dim-1", viewId: "plan-1", style: "aligned",
      a: { x: 0, z: 0 }, b: { x: 2, z: 0 },
    }],
    tags: [{ id: "tag-1", viewId: "plan-1", x: 0, z: 1, text: "T1", mode: "custom" }],
    notes: [{ id: "note-1", viewId: "plan-1", x: 0, z: 2, text: "Hello" }],
    callouts: [{
      id: "co-1", viewId: "plan-1", start: [0, 0], end: [3, 0],
      label: "A", direction: "right", linkedViewId: "sec-1",
    }],
  };
  const project = (hiddenKeys) => geom.planAnnotationEntities(
    set, "plan-1", 100, [], () => true, "plan", () => null, null,
    { hiddenKeys },
  );
  const all = project(new Set());
  assert.ok(all.length > 0, "baseline draws");
  const hidden = project(new Set([
    "dim-1", "tag-1", "note-1", "section-view:sec-1",
  ]));
  assert.strictEqual(hidden.length, 0,
    "all hidden, got " + JSON.stringify(hidden.map((e) => e.kind)));
});

// ── Revision clouds: delta corners + sheet binding ────────────────────
const rect = [[0, 0], [10, 0], [10, 5], [0, 5]];
t("delta tag defaults NE and honours every corner (z-up frame)", () => {
  const ne = cloudR.revisionDeltaTag(rect, 1);
  assert.ok(ne.center[0] > 10 && ne.center[1] > 5, JSON.stringify(ne.center));
  const sw = cloudR.revisionDeltaTag(rect, 1, "sw");
  assert.ok(sw.center[0] < 0 && sw.center[1] < 0, JSON.stringify(sw.center));
  const nw = cloudR.revisionDeltaTag(rect, 1, "nw");
  assert.ok(nw.center[0] < 0 && nw.center[1] > 5);
  const se = cloudR.revisionDeltaTag(rect, 1, "se");
  assert.ok(se.center[0] > 10 && se.center[1] < 0);
});
t("delta corners flip correctly in sheet y-down frame", () => {
  const ne = cloudR.revisionDeltaTag(rect, 7, "ne", null, true);
  assert.ok(ne.center[0] > 10 && ne.center[1] < 0,
    "NE on a sheet is right and up (smaller y): " + JSON.stringify(ne.center));
  const sw = cloudR.revisionDeltaTag(rect, 7, "sw", null, true);
  assert.ok(sw.center[0] < 0 && sw.center[1] > 5);
});
t("delta offset shifts the tag", () => {
  const a = cloudR.revisionDeltaTag(rect, 1, "ne");
  const b = cloudR.revisionDeltaTag(rect, 1, "ne", [2, 3]);
  assert.ok(near(b.center[0] - a.center[0], 2) && near(b.center[1] - a.center[1], 3));
});
t("sheet cloud draw list: scallops, delta, sequence; unknown rev skipped", () => {
  const clouds = [
    { id: "c1", revisionId: "r1", points: rect, viewId: null, sheetId: "s1" },
    { id: "c2", revisionId: "gone", points: rect, viewId: null, sheetId: "s1" },
  ];
  const drawn = cloudR.sheetCloudDrawList(clouds, new Map([["r1", 2]]));
  assert.strictEqual(drawn.length, 1);
  assert.strictEqual(drawn[0].sequence, 2);
  assert.ok(drawn[0].polyline.length > rect.length, "scalloped");
  assert.strictEqual(drawn[0].triangle.length, 3);
});
t("cloud bindings: sheet list, unassigned list, assign XOR", () => {
  const rev = revModel.addRevisionRecord({ description: "W4" });
  const sheetCloud = revModel.addRevisionCloudDef({
    revisionId: rev.id, points: rect, viewId: null, sheetId: "sheet-1",
  });
  const legacy = revModel.addRevisionCloudDef({
    revisionId: rev.id, points: rect, viewId: null, sheetId: null,
  });
  assert.ok(revModel.listCloudsForSheet("sheet-1")
    .some((c) => c.id === sheetCloud.id));
  assert.ok(revModel.listUnassignedClouds().some((c) => c.id === legacy.id));
  assert.ok(!revModel.listCloudsVisibleInView("any-view")
    .some((c) => c.id === sheetCloud.id), "sheet cloud stays out of views");
  assert.strictEqual(revModel.assignCloud(legacy.id, {}), false,
    "assigning to nothing refused");
  assert.ok(revModel.assignCloud(legacy.id, { viewId: "plan-9" }));
  const after = revModel.listAllClouds().find((c) => c.id === legacy.id);
  assert.strictEqual(after.viewId, "plan-9");
  assert.strictEqual(after.sheetId, null);
  assert.ok(!revModel.listUnassignedClouds().some((c) => c.id === legacy.id));
  revModel.updateCloudDef(sheetCloud.id, { deltaCorner: "sw" });
  assert.strictEqual(
    revModel.listAllClouds().find((c) => c.id === sheetCloud.id).deltaCorner,
    "sw");
});
t("hidden revision clouds do not list for the sheet", () => {
  const rev = revModel.addRevisionRecord({ description: "W4 hidden" });
  revModel.addRevisionCloudDef({
    revisionId: rev.id, points: rect, viewId: null, sheetId: "sheet-2",
  });
  assert.strictEqual(revModel.listCloudsForSheet("sheet-2").length, 1);
  revModel.updateRevisionRecord(rev.id, { visible: false });
  assert.strictEqual(revModel.listCloudsForSheet("sheet-2").length, 0);
});

// ── Static surface wiring ─────────────────────────────────────────────
const layer = read("src/modules/views/annotation-layer.ts");
const tools = read("src/modules/views/tools.ts");
const interactions = read("src/modules/views/annotation-interactions.ts");
const viewsPanel = read("src/features/views-panel.ts");
const pw = read("src/features/plan-view-panel.ts");
const sheetsPanel = read("src/features/sheets-2d-panel.ts");
const composer = read("src/modules/sheets/sheet-composer.ts");
const pdf = read("src/modules/export/sheet-pdf.ts");
const revPanel = read("src/features/revision-cloud.ts");
const ribbon = read("src/shell/ribbon.ts");
const drafting = read("src/modules/views/generators/drafting.ts");

t("annotation layer: section/elevation/detail/plan detail items + hiding", () => {
  assert.ok(layer.includes("detailItemEntities"), "detail items drawn");
  assert.ok(layer.includes("hiddenAnnotationIdSet"), "hidden filter");
  assert.ok(layer.includes("section") && layer.includes("elevation"));
  assert.ok(layer.includes("resolveViewReferenceLabel"), "live labels");
  assert.ok(layer.includes("trueNorthAngle"), "north context");
  assert.ok(layer.includes("deltaCorner"), "cloud delta corner");
});
t("tools: new tools gated honestly per frame", () => {
  for (const tool of ["repeating-detail", "break-line", "north-arrow",
    "view-reference", "drafting-dimension"]) {
    assert.ok(tools.includes(`"${tool}"`), tool);
  }
  assert.ok(tools.includes("no north"), "north refusal explains");
  assert.ok(tools.includes("self"), "self-reference refusal");
});
t("interactions: hide, marker/cloud menus, detail-item editing", () => {
  assert.ok(interactions.includes("Hide marker in this view"));
  assert.ok(interactions.includes("Hide in this view"));
  assert.ok(interactions.includes("Delta tag:"));
  assert.ok(interactions.includes("addDetailItemMenuRows"));
  assert.ok(interactions.includes("obs:open-view"));
});
t("views panel: toolbar tools, unhide, section/elevation attach", () => {
  for (const label of ["Repeating", "Break Line", "North Arrow",
    "View Ref", "Draft Dim", "Unhide All"]) {
    assert.ok(viewsPanel.includes(label), label);
  }
  assert.ok(viewsPanel.includes('view.kind === "section"'));
  assert.ok(viewsPanel.includes("obs:open-view"));
});
t("plan workspace: draws, selects, edits, hides detail items", () => {
  assert.ok(pw.includes("data-obs-detail-item"), "painted");
  assert.ok(pw.includes("hitDetailItemHere"), "pickable");
  assert.ok(pw.includes("renderDetailItemProperties"), "properties");
  assert.ok(pw.includes("ensurePlanAnnoIds"), "stable ids");
  assert.ok(pw.includes("pwHiddenMarkers"), "hidden markers filtered");
  assert.ok(pw.includes("cloud.deltaCorner"), "delta corner drawn");
  assert.ok(pw.includes("Unhide All"), "unhide in view properties");
});
t("sheets: sheet cloud placement + panel/SVG/PDF draw list", () => {
  assert.ok(sheetsPanel.includes("beginSheetCloud"));
  assert.ok(sheetsPanel.includes("sheetCloudDrawList"));
  assert.ok(composer.includes("sheetCloudDrawList"));
  assert.ok(pdf.includes("sheetCloudDrawList"));
  assert.ok(pdf.includes("drawSheetAnnotations"),
    "batch plot shares the sheet-annotation path");
});
t("revision settings: unassigned reassignment + delta corner", () => {
  assert.ok(revPanel.includes("unassigned — draws nowhere"));
  assert.ok(revPanel.includes("assignCloud"));
  assert.ok(revPanel.includes("Delta NE"));
  assert.ok(revPanel.includes("target frame"),
    "coordinate honesty stated");
});
t("ribbon + drafting VG + VG category + i18n", () => {
  for (const label of ["Repeating", "Break Line", "North Arrow", "View Ref"]) {
    assert.ok(ribbon.includes(`"${label}"`), label);
  }
  assert.ok(drafting.includes("DetailItems"), "drafting VG gate");
  assert.ok(read("src/modules/view-templates/types.ts").includes("ViewReferences"));
  const i18n = read("src/core/i18n-dicts.ts");
  for (const label of ["Repeating", "Break Line", "North Arrow", "View Ref"]) {
    assert.ok(i18n.includes(`"${label}":`), label + " Arabic entry");
  }
});
t("matchlines, grid bubbles, levels already landed (not rebuilt)", () => {
  assert.ok(read("src/modules/views/generators/plan.ts").includes("Matchlines"));
  assert.ok(read("src/modules/views/generators/plan.ts").includes("GRID_BUBBLE_RADIUS_MM"));
  assert.ok(read("src/modules/views/generators/section.ts").includes("Levels"));
  assert.ok(read("src/modules/views/generators/elevation.ts").includes("Levels"));
});

console.log(`\nbatch5-wave4: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
