/**
 * Batch 8 Wave 3 — browser organisation + datum + workset/link VG
 * (audit 73/75).
 *
 * Behavioural on the pure tree/scheme/datum/workset/VG cores (esbuild
 * bundle, real modules); static scans for panel/dialog/ribbon wiring
 * and project-document persistence. Class cross-checks: every VG
 * annotation category has subcategories + object styles, every
 * scheme group field groups, every datum kind gates on its category.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => {
  try {
    const r = f();
    if (r && r.then) return r.then(
      () => { pass++; console.log("  PASS " + n); },
      (e) => { fail++; console.log("  FAIL " + n + ": " + e.message); });
    pass++; console.log("  PASS " + n);
  } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
};

const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

async function main() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch8w3-"));
  const entry = `
    export * as tree from "./src/features/project-browser-tree";
    export * as schemes from "./src/features/project-browser-schemes";
    export * as datum from "./src/modules/datum/datum-2d";
    export * as scopeBox from "./src/modules/scope-box/scope-box";
    export * as worksets from "./src/modules/worksets/worksets";
    export * as vgTypes from "./src/modules/view-templates/types";
    export * as vgApply from "./src/modules/view-templates/vg-apply";
    export * as objectStyles from "./src/modules/object-styles/types";
    export * as menu from "./src/features/project-browser-menu";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
  });
  const B = require(path.join(out, "bundle.cjs"));
  const T = B.tree, SC = B.schemes, D = B.datum, WS = B.worksets;

  const input = (views) => ({
    links: [], savedViews: [], sheets: [], materials: [],
    families: [], groups: [], phases: [], views,
  });
  const viewsNode = (tree) => tree.find((n) => n.id === "views");
  const labels = (nodes) => (nodes ?? []).map((n) => n.label);
  const sampleViews = [
    { id: "p1", kind: "plan", name: "L0 Plan", discipline: "ARC", levelName: "Level 0", sheetLabel: "A-101 — Ground" },
    { id: "p2", kind: "plan", name: "L1 Plan", discipline: "", levelName: "Level 1", sheetLabel: null },
    { id: "s1", kind: "section", name: "Section A", discipline: "STR", levelName: null, sheetLabel: null },
    { id: "e1", kind: "elevation", name: "North", discipline: "ARC", levelName: null, sheetLabel: "A-201 — Elevations" },
    { id: "d1", kind: "plan", name: "L0 Dep", primaryViewId: "p1", discipline: "MEP", levelName: "Level 0", sheetLabel: null },
    { id: "sch1", kind: "schedule", name: "Door Schedule", discipline: "ARC", sheetLabel: null },
  ];

  // ── 1. Browser organisation schemes ────────────────────────────────
  t("default scheme reproduces the historic tree (ids, quick entries, order)", () => {
    const tree = T.buildProjectBrowserTree(input(sampleViews));
    assert.deepStrictEqual(tree.map((n) => n.id), T.PROJECT_BROWSER_ROOT_ORDER);
    const groups = viewsNode(tree).children;
    assert.deepStrictEqual(groups.map((g) => g.id),
      ["views-plan", "views-elevation", "views-section", "views-3d"]);
    assert.deepStrictEqual(labels(groups[0].children),
      ["Floor Plan", "L0 Plan", "L1 Plan"]); // creation order, dependent nested
    assert.deepStrictEqual(labels(groups[0].children[1].children), ["L0 Dep"]);
    assert.deepStrictEqual(labels(groups[3].children), ["3D View"]);
  });

  t("discipline scheme groups by discipline, unset = Unassigned, dependent follows primary", () => {
    const scheme = T.BUILT_IN_BROWSER_SCHEMES.find((s) => s.id === "by-discipline");
    const tree = T.buildProjectBrowserTree(input(sampleViews), { scheme });
    const groups = viewsNode(tree).children;
    assert.deepStrictEqual(labels(groups),
      ["Architecture (ARC)", "Structure (STR)", "Unassigned"]);
    const arc = groups[0];
    assert.deepStrictEqual(labels(arc.children), ["Floor Plans", "Elevations"]);
    // Dependent (MEP) nests under its ARC primary, not under MEP.
    const plans = arc.children[0];
    assert.deepStrictEqual(labels(plans.children), ["L0 Plan"]);
    assert.deepStrictEqual(labels(plans.children[0].children), ["L0 Dep"]);
    assert.ok(!labels(groups).some((l) => l.includes("MEP")));
  });

  t("level and sheet-placement schemes group + sort", () => {
    const byLevel = T.BUILT_IN_BROWSER_SCHEMES.find((s) => s.id === "by-level");
    let groups = viewsNode(T.buildProjectBrowserTree(input(sampleViews), { scheme: byLevel })).children;
    assert.deepStrictEqual(labels(groups), ["Level 0", "Level 1", "(No level)"]);
    const bySheet = T.BUILT_IN_BROWSER_SCHEMES.find((s) => s.id === "by-sheet");
    groups = viewsNode(T.buildProjectBrowserTree(input(sampleViews), { scheme: bySheet })).children;
    assert.deepStrictEqual(labels(groups),
      ["A-101 — Ground", "A-201 — Elevations", "Not on sheet"]);
  });

  t("every group field groups; flat scheme lists views sorted", () => {
    for (const f of T.BROWSER_GROUP_FIELDS) {
      const scheme = { id: "x", name: "X", groupBy: [f.id], sortBy: "name", sortDir: "asc" };
      const groups = viewsNode(T.buildProjectBrowserTree(input(sampleViews), { scheme })).children;
      assert.ok(groups.length >= 2, f.id);
      assert.ok(groups.every((g) => g.kind === "view-group"), f.id);
    }
    const flat = { id: "x", name: "X", groupBy: [], sortBy: "name", sortDir: "desc" };
    const kids = viewsNode(T.buildProjectBrowserTree(input(sampleViews), { scheme: flat })).children;
    assert.deepStrictEqual(labels(kids), ["Section A", "North", "L1 Plan", "L0 Plan"]);
  });

  t("sheet filter: not-on-sheet / on-sheet prune stored views, schedules too", () => {
    let tree = T.buildProjectBrowserTree(input(sampleViews), { sheetFilter: "not-on-sheet" });
    let groups = viewsNode(tree).children;
    assert.deepStrictEqual(labels(groups), ["views-plan", "views-section", "views-3d"]
      .map((id) => groups.find((g) => g.id === id).label));
    const planKids = groups.find((g) => g.id === "views-plan").children;
    assert.deepStrictEqual(labels(planKids), ["Floor Plan", "L1 Plan", "L0 Dep"]);
    tree = T.buildProjectBrowserTree(input(sampleViews), { sheetFilter: "on-sheet" });
    groups = viewsNode(tree).children;
    assert.deepStrictEqual(labels(groups.find((g) => g.id === "views-plan").children),
      ["Floor Plan", "L0 Plan"]);
    const schedules = tree.find((n) => n.id === "schedules");
    assert.ok(!labels(schedules.children).includes("Door Schedule"),
      "unplaced schedule view must prune under on-sheet filter");
  });

  t("view nodes carry sheet badge meta; text filter composes with schemes", () => {
    const scheme = T.BUILT_IN_BROWSER_SCHEMES.find((s) => s.id === "by-discipline");
    const tree = T.buildProjectBrowserTree(input(sampleViews), { scheme });
    const arcPlans = viewsNode(tree).children[0].children[0];
    assert.strictEqual(arcPlans.children[0].meta.onSheet, true);
    assert.strictEqual(arcPlans.children[0].meta.sheetLabel, "A-101 — Ground");
    const filtered = T.filterProjectBrowserTree(tree, "section a");
    const flat = JSON.stringify(filtered);
    assert.ok(flat.includes("Section A") && !flat.includes("North"));
  });

  t("scheme registry: CRUD, built-ins refuse edit/delete, persistence round-trip", () => {
    SC.importBrowserSchemesState(null);
    assert.strictEqual(SC.activeBrowserScheme().id, "default");
    assert.strictEqual(SC.updateBrowserScheme("by-discipline", { name: "Nope" }), null);
    assert.strictEqual(SC.deleteBrowserScheme("by-discipline"), false);
    const created = SC.createBrowserScheme({
      name: "Mine", groupBy: ["discipline", "level", "discipline"],
      sortBy: "sheet", sortDir: "desc",
    });
    assert.ok(created);
    assert.deepStrictEqual(created.groupBy, ["discipline", "level"]); // deduped
    assert.strictEqual(SC.setActiveBrowserScheme(created.id), true);
    assert.strictEqual(SC.setActiveBrowserScheme("ghost"), false);
    const saved = SC.exportBrowserSchemesState();
    SC.importBrowserSchemesState(null);
    assert.strictEqual(SC.listBrowserSchemes().length, T.BUILT_IN_BROWSER_SCHEMES.length);
    SC.importBrowserSchemesState(JSON.parse(JSON.stringify(saved)));
    assert.strictEqual(SC.activeBrowserScheme().name, "Mine");
    const copy = SC.duplicateBrowserScheme("by-sheet");
    assert.ok(copy && !copy.builtIn);
    assert.strictEqual(SC.deleteBrowserScheme(created.id), true);
    assert.strictEqual(SC.activeBrowserScheme().id, "default"); // falls back
    // Hostile import cannot shadow a built-in.
    SC.importBrowserSchemesState({ schemes: [{ id: "default", name: "Fake", groupBy: [], sortBy: "name", sortDir: "asc" }], activeSchemeId: "default" });
    assert.strictEqual(SC.getBrowserScheme("default").name, T.DEFAULT_BROWSER_SCHEME.name);
    SC.importBrowserSchemesState(null);
    assert.strictEqual(SC.exportBrowserSchemesState(), undefined); // all-default saves nothing
  });

  t("menu: Set Discipline on stored views; scheme groups create only by kind", () => {
    const viewNode = { id: "viewdef-p1", kind: "view-def", label: "L0", icon: "👁", meta: { viewId: "p1" } };
    assert.ok(B.menu.menuItemsForNode(viewNode).some((i) => i.id === "set-discipline"));
    const discGroup = { id: "views-g/disc:ARC", kind: "view-group", label: "Architecture (ARC)", icon: "🗂", meta: { groupField: "discipline", groupKey: "disc:ARC" } };
    assert.ok(!B.menu.menuItemsForNode(discGroup).some((i) => i.id === "new-view"));
    const kindGroup = { id: "views-g/kind:plan", kind: "view-group", label: "Floor Plans", icon: "📐", meta: { groupField: "viewType", groupKey: "kind:plan" } };
    assert.ok(B.menu.menuItemsForNode(kindGroup).some((i) => i.id === "new-view"));
  });

  // ── 2. Datum geometry ──────────────────────────────────────────────
  const box = { id: "sb-1", name: "Core", min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 4, z: 8 } };
  const planeNS = { id: "rp-1", name: "Grid A plane", origin: { x: 3, y: 0, z: 0 }, normal: { x: 1, y: 0, z: 0 }, extent: 6 };
  const planeH = { id: "rp-2", name: "Ceiling plane", origin: { x: 0, y: 2.7, z: 0 }, normal: { x: 0, y: 1, z: 0 }, extent: 6 };
  const planePinned = { id: "rp-xy", name: "Floor Plane (XY)", origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, extent: 50, pinned: true };

  t("plan datum: box footprint in band, plane line at cut, horizontal/pinned planes skip", () => {
    const datums = D.planDatums([box], [planeNS, planeH, planePinned], {
      bandBottom: 0, bandTop: 2.3, cutElevation: 1.2, appliedBoxIds: ["sb-1"],
    });
    assert.strictEqual(datums.length, 2);
    const b = datums.find((d) => d.kind === "scope-box");
    assert.strictEqual(b.closed, true);
    assert.strictEqual(b.applied, true);
    assert.deepStrictEqual(b.points[2], { x: 10, z: 8 });
    const p = datums.find((d) => d.kind === "reference-plane");
    assert.ok(Math.abs(p.points[0].x - 3) < 1e-9 && Math.abs(p.points[1].x - 3) < 1e-9);
    assert.ok(Math.abs(Math.abs(p.points[1].z - p.points[0].z) - 12) < 1e-9);
    // Out-of-band box does not draw.
    assert.strictEqual(D.planDatums([box], [], {
      bandBottom: 5, bandTop: 8, cutElevation: 6,
    }).length, 0);
  });

  t("section datum: applied box rect + crop, plane intersection clipped to band", () => {
    const section = { cutLine: { x1: -5, z1: 4, x2: 15, z2: 4 }, lookDir: "right", top: 6, bottom: -1 };
    const { datums, crop } = D.sectionDatums([box], [planeNS, planeH], section);
    const b = datums.find((d) => d.kind === "scope-box");
    assert.ok(b, "box outline");
    // Cut along z=4 from x=-5: box spans scene x 5..15, z 0..4.
    assert.deepStrictEqual(b.points, [[5, 0], [15, 0], [15, 4], [5, 4]]);
    assert.deepStrictEqual(crop, { x: 5, y: 0, w: 10, h: 4 });
    const lines = datums.filter((d) => d.kind === "reference-plane");
    // NS plane (x=3) crosses the section as a vertical at scene x=8;
    // horizontal plane crosses as a horizontal at z=2.7.
    assert.strictEqual(lines.length, 2);
    const vert = lines.find((l) => l.name === "Grid A plane");
    assert.ok(vert.points.every(([x]) => Math.abs(x - 8) < 1e-9));
    assert.ok(vert.points.every(([, z]) => z >= -1 && z <= 6));
    const horiz = lines.find((l) => l.name === "Ceiling plane");
    assert.ok(horiz.points.every(([, z]) => Math.abs(z - 2.7) < 1e-9));
    // Cut plane missing the box: no outline, no crop (named limit).
    const miss = D.sectionDatums([box], [], { ...section, cutLine: { x1: -5, z1: 20, x2: 15, z2: 20 } });
    assert.strictEqual(miss.datums.length, 0);
    assert.strictEqual(miss.crop, null);
  });

  t("elevation datum: projected box rect + crop, face-on plane skips", () => {
    // Looking north (+z): axis east, origin south of the box.
    const { datums, crop } = D.elevationDatums([box], [planeNS, planeH], {
      axis: [1, 0], fwd: [0, 1], origin: [0, 0, -10], farClip: 60,
    });
    const b = datums.find((d) => d.kind === "scope-box");
    assert.deepStrictEqual(b.points, [[0, 0], [10, 0], [10, 4], [0, 4]]);
    assert.deepStrictEqual(crop, { x: 0, y: 0, w: 10, h: 4 });
    // NS plane normal is ⟂ fwd: draws as vertical line x=3.
    const lines = datums.filter((d) => d.kind === "reference-plane");
    assert.ok(lines.some((l) => l.name === "Grid A plane"
      && l.points.every(([x]) => Math.abs(x - 3) < 1e-9)));
    // Beyond far clip: no box.
    assert.strictEqual(D.elevationDatums([box], [], {
      axis: [1, 0], fwd: [0, 1], origin: [0, 0, -100], farClip: 10,
    }).datums.length, 0);
  });

  t("datum entities carry VG category + Line/Label subcategories", () => {
    const entities = D.datumSceneEntities(D.planDatumsAsScene(
      D.planDatums([box], [planeNS], { bandBottom: 0, bandTop: 3, cutElevation: 1.2 }),
    ));
    const cats = new Set(entities.map((e) => e.category));
    assert.deepStrictEqual([...cats].sort(), ["ReferencePlanes", "ScopeBoxes"]);
    assert.ok(entities.some((e) => e.kind === "text" && e.text === "Core" && e.subcategory === "Label"));
    assert.ok(entities.some((e) => e.kind === "polyline" && e.subcategory === "Line"));
  });

  t("class cross-check: annotation categories have subcategories + object styles", () => {
    for (const cat of B.vgTypes.ANNOTATION_CATEGORIES) {
      const subs = B.objectStyles.subcategoriesOf(cat);
      assert.ok(Array.isArray(subs), cat);
      const style = B.objectStyles.defaultObjectStyle(cat);
      assert.ok(style.projection && style.cut, cat);
    }
    assert.ok(B.vgTypes.ANNOTATION_CATEGORIES.includes("ScopeBoxes"));
    assert.ok(B.vgTypes.ANNOTATION_CATEGORIES.includes("ReferencePlanes"));
    assert.deepStrictEqual(
      B.objectStyles.subcategoriesOf("ScopeBoxes").map((s) => s.id), ["Line", "Label"]);
    assert.deepStrictEqual(
      B.objectStyles.subcategoriesOf("ReferencePlanes").map((s) => s.id), ["Line", "Label"]);
  });

  // ── 3. Workset per-view visibility ─────────────────────────────────
  t("workset VG: hidden workset hides assigned + stamped, never unassigned/linked", () => {
    WS.resetWorksets();
    WS.initWorksets();
    const arch = WS.createWorkset("Architecture");
    const wall = { id: "wall-1", type: "wall" };
    WS.assignToWorkset(WS.worksetElementKey("wall-1"), arch.id);
    const vg = B.vgTypes.createDefaultVg();
    assert.strictEqual(B.vgApply.resolveElementVisibility(wall, vg).visible, true);
    vg.worksetVisibility[arch.id] = false;
    assert.strictEqual(B.vgApply.resolveElementVisibility(wall, vg).visible, false);
    // Name-stamped element (workset pack) resolves the same way.
    const stamped = { id: "wall-2", type: "wall", properties: { workset: "Architecture" } };
    assert.strictEqual(B.vgApply.resolveElementVisibility(stamped, vg).visible, false);
    // Unassigned + linked fragments never hide here.
    assert.strictEqual(B.vgApply.resolveElementVisibility({ id: "wall-3", type: "wall" }, vg).visible, true);
    assert.strictEqual(B.vgApply.resolveElementVisibility(
      { id: "m:1", type: "wall", linkId: "m" }, vg).visible, true);
    // Explicit show beats a hidden-by-default workset.
    const hidden = WS.createWorkset("Hidden By Default", false);
    WS.assignToWorkset(WS.worksetElementKey("wall-4"), hidden.id);
    const vg2 = B.vgTypes.createDefaultVg();
    assert.strictEqual(B.vgApply.resolveElementVisibility({ id: "wall-4", type: "wall" }, vg2).visible, false);
    vg2.worksetVisibility[hidden.id] = true;
    assert.strictEqual(B.vgApply.resolveElementVisibility({ id: "wall-4", type: "wall" }, vg2).visible, true);
    WS.resetWorksets();
  });

  t("workset visibility is view-local: templates strip it, local content keeps it", () => {
    const vg = B.vgTypes.createDefaultVg();
    vg.worksetVisibility["ws-1"] = false;
    const tmpl = {
      id: "t1", name: "T", appliesTo: ["plan"], vg: B.vgTypes.createDefaultVg(),
      locked: false, includes: B.vgTypes.allTemplateIncludes(),
      createdAt: "", updatedAt: "",
    };
    const stripped = B.vgTypes.stripIncludedGroups(vg, tmpl);
    assert.ok(stripped, "local record survives on workset visibility alone");
    assert.strictEqual(stripped.worksetVisibility["ws-1"], false);
    const resolved = B.vgTypes.resolveTemplateVg(tmpl, vg);
    assert.strictEqual(resolved.worksetVisibility["ws-1"], false);
  });

  t("linked VG still resolves per view (Batch 4, verified not rebuilt)", () => {
    const vg = B.vgTypes.createDefaultVg();
    vg.linkedOverrides["model-1"] = { visible: false };
    const frag = B.vgApply.resolveFragmentVisibility(vg, "model-1", "42", "Walls");
    assert.strictEqual(frag.visible, false);
    const cad = B.vgApply.resolveElementVisibility(
      { id: "cad-1:7", type: "wall", linkId: "cad:cad-1" },
      { ...vg, linkedOverrides: { "cad:cad-1": { visible: false } } },
    );
    assert.strictEqual(cad.visible, false);
  });

  // ── 4. Wiring scans ────────────────────────────────────────────────
  t("browser panel wires scheme picker, sheet filter, badges, discipline", () => {
    const src = read("src/features/project-browser.ts");
    for (const needle of [
      "pb-scheme-select", "Schemes…", "Browser Organisation Schemes",
      "Not on sheet", "not on sheet", "pb-sheet", "set-discipline",
      "Set Discipline", "activeBrowserScheme", "findViewPlacement",
    ]) assert.ok(src.includes(needle), needle);
    const providers = read("src/modules/projects/module-state-providers.ts");
    assert.ok(providers.includes('"browserSchemes"'), "schemes persist in project");
  });

  t("datum wiring: plan generator, scene generators, workspace, manager, ribbon", () => {
    assert.ok(read("src/modules/drawings/plan-generator.ts").includes("planDatums("));
    assert.ok(read("src/modules/views/generators/plan.ts").includes("datumSceneEntities"));
    assert.ok(read("src/modules/views/generators/section.ts").includes("sectionDatums("));
    assert.ok(read("src/modules/views/generators/elevation.ts").includes("elevationDatums("));
    const pw = read("src/features/plan-view-panel.ts");
    assert.ok(pw.includes("data-obs-scope-box") && pw.includes("data-obs-reference-plane"));
    assert.ok(pw.includes("startReferencePlane") && pw.includes('"refplane"'));
    const mgr = read("src/features/view-tools-manager.ts");
    for (const needle of [
      "+ New Scope Box", "Reference Planes", "+ New Reference Plane",
      "Draw in Floor Plan (2 clicks)", "Set Work Plane",
      "section", "elevation",
    ]) assert.ok(mgr.includes(needle), needle);
    assert.ok(read("src/shell/ribbon.ts").includes('"Reference Plane"'));
    assert.ok(read("src/shell/ribbon.ts").includes('"Assign"'));
  });

  t("VG dialog worksets tab + linked tab limits stated", () => {
    const src = read("src/modules/view-templates/vg-dialog.ts");
    assert.ok(src.includes('data-tab="worksets"') && src.includes("Worksets</button>"));
    assert.ok(src.includes("renderWorksetsTab"));
    assert.ok(src.includes("section/elevation do not draw linked fragments yet"));
    assert.ok(src.includes("CAD links draw in the Plan Workspace only"));
  });

  t("docs + maturity name the wave and its limits", () => {
    const maturity = read("src/features/feature-maturity.ts");
    assert.ok(maturity.includes("Batch 8 Wave 3"));
    assert.ok(maturity.includes("Unassigned"));
    const docs = read("docs/04-documentation.md");
    assert.ok(docs.includes("organisation scheme"));
    assert.ok(docs.includes("Scope Boxes"));
  });

  console.log(`\nbatch8-wave3: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
