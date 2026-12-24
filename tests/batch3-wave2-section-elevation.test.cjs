/**
 * Batch 3 Wave 2 — elevation markers, section flip/extents/far clip,
 * elevation config.
 *
 * Pins, behaviourally where the module is pure (real TypeScript via
 * the section-elevation-vg esbuild/stub harness, one bundle so the
 * store instance is shared):
 *  A. section "right" looks to the marker arrow's side; "left"
 *     reverses scene X (never mirrored) — asymmetric fixture;
 *  B. section farClip clips crossing walls to [0, farClip], culls
 *     point/polygon elements beyond it, keeps inside ones, and
 *     hosted openings only draw on fully-inside walls;
 *  C. elevation depth: origin + farClip cull, origin shift moves
 *     the window, east/west un-mirrored;
 *  D. per-direction default origins + the [0,3,15] legacy shim;
 *  E. elevation marker geometry derived from the ViewDef + the
 *     "Elevations" VG gate in the annotation layer (+ RCP mirror);
 *  F. the elevation-marker tool creates a linked elevation view and
 *     refuses honestly outside plan/rcp;
 *  H. marker direction resolves from the linked section view
 *     (canonical + plan-workspace projection), stored = fallback.
 * DOM-bound surfaces (properties strip, ribbon, PW canvas) are
 * source-pinned, as in the earlier waves.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); console.log("batch3-wave2: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch3w2-"));

const ls = new Map();
global.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.__els = [];
globalThis.__vg = null;

const entry = path.join(out, "entry.ts");
fs.writeFileSync(entry, `
export { generateSectionScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/section.ts"))};
export { generateElevationScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/elevation.ts"))};
export * as marker from ${JSON.stringify(path.join(root, "src/modules/views/elevation-marker.ts"))};
export * as planGeom from ${JSON.stringify(path.join(root, "src/modules/views/plan-annotation-geometry.ts"))};
export { buildAnnotationLayer } from ${JSON.stringify(path.join(root, "src/modules/views/annotation-layer.ts"))};
export * as annotations from ${JSON.stringify(path.join(root, "src/modules/views/annotations.ts"))};
export * as store from ${JSON.stringify(path.join(root, "src/modules/views/store.ts"))};
export { toolState } from ${JSON.stringify(path.join(root, "src/modules/views/tools.ts"))};
`);

const STUBS = [
  [/features\/authoring$/, `module.exports = {
    getElements: () => globalThis.__els, getGrids: () => [], getLevels: () => [],
    getSelectedIds: () => [], setSelectedAuthored: () => {},
    rebuildAuthored: () => {}, markAuthoringDirty: () => {},
  };`],
  [/view-templates\/view-templates-store$/, `module.exports = { viewTemplatesStore: {
    getEffectiveVg: () => globalThis.__vg, hasViewBinding: () => false,
    getViewBinding: () => ({ templateId: null, localVg: null }),
    setViewTemplate: () => {}, setViewLocalVg: () => {},
  } };`],
  [/phases\/phases$/, "module.exports = { phasesStore: { isVisible: () => true, phaseGraphicsFor: () => null } };"],
  [/design-options\/design-options$/, "module.exports = { designOptionsStore: { isVisible: () => true } };"],
  [/revisions\/model$/, "module.exports = { listAllRevisions: () => [], listCloudsVisibleInView: () => [] };"],
  [/filled-regions\/types$/, "module.exports = { getRegions: () => [], addRegion: () => {} };"],
  [/filled-regions\/scene-entities$/, "module.exports = { regionSceneEntities: () => [] };"],
  [/region-migration$/, "module.exports = { migrateLegacyRegionsNow: () => {} };"],
  [/keynotes\/types$/, "module.exports = { getAssignments: () => [], getKeynoteTagMode: () => 'code', assignKeynote: () => {} };"],
  [/keynotes\/render$/, "module.exports = { keynoteAnchorFromElements: () => null, keynoteTagSceneEntities: () => [], keynoteTagsFromAssignments: () => [] };"],
  [/keynotes\/tool-state$/, "module.exports = { getToolKeynote: () => null };"],
  [/sheets\/sheets$/, "module.exports = { listSheets: () => [] };"],
  [/scope-box\/scope-box$/, "module.exports = { scopeBoxesForView: () => [], applyToView: () => false };"],
  [/core\/notify$/, "module.exports = { notify: () => {} };"],
  [/review\/review-state$/, "module.exports = { isReviewMode: () => false };"],
  [/features\/history$/, "module.exports = { history: { push: () => {} } };"],
  [/features\/form-modal$/, "module.exports = { promptLine: async () => null };"],
  [/collaboration\/share-session$/, "module.exports = { isViewOnly: () => false };"],
  [/views\/hit-test$/, "module.exports = { pickReference: () => null };"],
  [/plan\/plan-modify$/, `module.exports = {
    createPlanModifySession: () => null, applyPlanModifyOutcome: () => {},
    verbForTool: () => null, PLAN_MODIFY_VERBS: [],
  };`],
];

let pass = 0, fail = 0;
const tt = async (n, f) => {
  try { await f(); pass++; console.log("  PASS " + n); }
  catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); }
};
const t = (n, f) => tt(n, f);

const vg = (o = {}) => ({
  categoryOverrides: {}, filters: [], showAnnotations: true, showModel: true,
  detailLevel: "medium", modelDisplay: "shaded", ...o,
});
const wall = (id, start, end, extra = {}) => ({
  id, type: "wall", name: id,
  params: { start, end, height: 3, elevation: 0, thickness: 0.2 },
  properties: {}, ...extra,
});
const column = (id, point) => ({
  id, type: "column", name: id,
  params: { point, height: 3, elevation: 0, thickness: 0.4 }, properties: {},
});
const slab = (id, polygon) => ({
  id, type: "floor", name: id,
  params: { polygon, height: 0.3, elevation: 0, thickness: 0.3 }, properties: {},
});
const secDef = (section = {}) => ({
  id: "s", kind: "section", name: "S", scale: 50, discipline: "COORD",
  crop: null, createdAt: 0, updatedAt: 0,
  section: {
    cutLine: { x1: -5, z1: 0, x2: 5, z2: 0 }, lookDir: "right",
    top: 6, bottom: -1, farClip: 30, ...section,
  },
});
const elevDef = (elevation = {}) => ({
  id: "e", kind: "elevation", name: "E", scale: 50, discipline: "COORD",
  crop: null, createdAt: 0, updatedAt: 0,
  elevation: { direction: "north", origin: [0, 3, -15], farClip: 60, ...elevation },
});
const run = async (gen, def, els) => {
  globalThis.__els = els; globalThis.__vg = vg();
  return gen(def);
};
const projectXs = (scene) => scene.layers.project.flatMap((e) =>
  e.kind === "line" ? [e.x1, e.x2]
    : e.kind === "polyline" ? e.points.map(([x]) => x) : []);
const hasX = (scene, x) => projectXs(scene).some((v) => Math.abs(v - x) < 1e-9);

(async () => {
  await esbuild.build({
    entryPoints: [entry], bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
    plugins: [{ name: "stubs", setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        for (const [re] of STUBS) if (re.test(a.path)) return { path: a.path, namespace: "stub" };
      });
      b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => {
        for (const [re, code] of STUBS) if (re.test(a.path)) return { contents: code, loader: "js" };
      });
    } }],
  });
  const M = require(path.join(out, "bundle.cjs"));

  // ── A. Section semantics ──────────────────────────────────────────
  // Eastward cut: marker arrow for "right" points south (-z). South
  // wall spans scene x 3..7, north wall 1..5, south column centre 8,
  // north column centre 2 — asymmetric, so side and mirroring show.
  const flipEls = [
    wall("south", [-2, -3], [2, -3]),
    wall("north", [-4, 3], [0, 3]),
    column("colS", [3, -3]),
    column("colN", [-3, 3]),
  ];
  await tt("A: section right looks to the marker-arrow side (south)", async () => {
    const s = await run(M.generateSectionScene, secDef({ lookDir: "right" }), flipEls);
    assert.ok(hasX(s, 7), "south wall east end at scene x 7");
    assert.ok(hasX(s, 8.2), "south column rect at centre 8");
    assert.ok(!hasX(s, 1), "north wall must not project");
    assert.ok(!hasX(s, 2.2), "north column must not project");
  });
  await tt("A: section left looks north and reverses scene X (unmirrored)", async () => {
    const s = await run(M.generateSectionScene, secDef({ lookDir: "left" }), flipEls);
    // North wall along-cut 1..5 reads -1..-5; north column centre 2 -> -2.
    assert.ok(hasX(s, -5), "north wall far end at scene x -5");
    assert.ok(hasX(s, -1), "north wall near end at scene x -1");
    assert.ok(hasX(s, -2.2), "north column rect at centre -2");
    assert.ok(!hasX(s, 7), "south wall must not project");
    assert.ok(!hasX(s, 8.2), "south column must not project");
  });

  // ── B. Section far clip ───────────────────────────────────────────
  await tt("B: farClip clips a crossing wall to the depth interval", async () => {
    // Diagonal from depth -4 (x -4) to depth 12 (x 4); farClip 4
    // keeps depth 0..4, i.e. plan x -2..0, scene x 3..5.
    const s = await run(
      M.generateSectionScene, secDef({ farClip: 4 }),
      [wall("diag", [-4, 4], [4, -12])],
    );
    assert.ok(hasX(s, 3), "clipped near end at scene x 3");
    assert.ok(hasX(s, 5), "clipped far end at scene x 5");
    assert.ok(!hasX(s, 1) && !hasX(s, 9), "unclipped ends must not draw");
  });
  await tt("B: farClip culls beyond, keeps inside (wall/point/polygon)", async () => {
    const els = [
      wall("beyond", [-3, -10], [3, -10]),
      column("colBeyond", [0, -10]),
      column("colInside", [0, -2]),
      slab("slabBeyond", [[-1, -12], [1, -12], [1, -9], [-1, -9]]),
      slab("slabInside", [[-1, -3], [1, -3], [1, -1], [-1, -1]]),
    ];
    const s = await run(M.generateSectionScene, secDef({ farClip: 4 }), els);
    assert.ok(!hasX(s, 2) && !hasX(s, 8), "beyond wall culled");
    assert.ok(hasX(s, 4.8) && hasX(s, 5.2), "inside column rect kept");
    assert.ok(hasX(s, 4) && hasX(s, 6), "inside slab rect kept");
    const rects = s.layers.project.filter((e) => e.kind === "polyline");
    assert.strictEqual(rects.length, 2, "only the inside point+polygon rects");
  });
  await tt("B: hosted openings only on fully-inside walls", async () => {
    const door = (hostId) => ({
      id: "d-" + hostId, type: "door", name: "d", hostId,
      params: { position: [0, -3], width: 1, height: 2, elevation: 0, offset: 0.5 },
      properties: {},
    });
    const inside = await run(
      M.generateSectionScene, secDef({ farClip: 4 }),
      [wall("w", [-2, -3], [2, -3]), door("w")],
    );
    assert.ok(
      inside.layers.project.some((e) => e.kind === "polyline"),
      "opening rect on the inside wall",
    );
    const clipped = await run(
      M.generateSectionScene, secDef({ farClip: 4 }),
      [wall("diag", [-4, 4], [4, -12]), door("diag")],
    );
    assert.ok(
      !clipped.layers.project.some((e) => e.kind === "polyline"),
      "no opening rect on a clipped wall",
    );
  });

  // ── C/D. Elevation depth, axis, defaults, shim ────────────────────
  await tt("C: elevation farClip culls behind-viewer and beyond-depth", async () => {
    const els = [
      wall("behind", [-2, -20], [2, -20]),
      wall("inside", [-2, 0], [2, 0]),
      wall("beyond", [-2, 10], [2, 10]),
    ];
    // North from z=-15, farClip 20: depth window z -15..5.
    const s = await run(M.generateElevationScene, elevDef({ farClip: 20 }), els);
    const rects = s.layers.project.filter((e) => e.kind === "polyline");
    assert.strictEqual(rects.length, 1, "only the inside wall draws");
  });
  await tt("C: origin shift moves the depth window", async () => {
    const els = [wall("w", [-2, 0], [2, 0])];
    const kept = await run(M.generateElevationScene, elevDef({ farClip: 20 }), els);
    assert.ok(kept.layers.project.length > 0);
    const culled = await run(
      M.generateElevationScene,
      elevDef({ origin: [0, 3, 5], farClip: 20 }), els,
    );
    assert.strictEqual(culled.layers.project.length, 0, "wall behind the shifted origin");
  });
  await tt("C: east elevation is un-mirrored (north reads left)", async () => {
    const els = [wall("w", [0, 2], [0, 6])];
    const east = await run(
      M.generateElevationScene,
      elevDef({ direction: "east", origin: [-15, 3, 0] }), els,
    );
    const xs = projectXs(east);
    assert.ok(Math.abs(Math.min(...xs) + 6) < 1e-9 && Math.abs(Math.max(...xs) + 2) < 1e-9,
      `east u=-z, got ${xs}`);
    const west = await run(
      M.generateElevationScene,
      elevDef({ direction: "west", origin: [15, 3, 0] }), els,
    );
    const wxs = projectXs(west);
    assert.ok(Math.abs(Math.min(...wxs) - 2) < 1e-9 && Math.abs(Math.max(...wxs) - 6) < 1e-9,
      `west u=+z, got ${wxs}`);
  });
  await t("D: per-direction default origins are viewer-side", () => {
    assert.deepStrictEqual(M.marker.defaultElevationOrigin("north"), [0, 3, -15]);
    assert.deepStrictEqual(M.marker.defaultElevationOrigin("south"), [0, 3, 15]);
    assert.deepStrictEqual(M.marker.defaultElevationOrigin("east"), [-15, 3, 0]);
    assert.deepStrictEqual(M.marker.defaultElevationOrigin("west"), [15, 3, 0]);
  });
  await tt("D: legacy [0,3,15] origin shims to the direction default", async () => {
    for (const d of ["north", "east", "west"]) {
      assert.deepStrictEqual(
        M.marker.resolvedElevationOrigin({ direction: d, origin: [0, 3, 15], farClip: 60 }),
        M.marker.defaultElevationOrigin(d), d,
      );
    }
    assert.deepStrictEqual(
      M.marker.resolvedElevationOrigin({ direction: "south", origin: [0, 3, 15], farClip: 60 }),
      [0, 3, 15], "south keeps its real default",
    );
    assert.deepStrictEqual(
      M.marker.resolvedElevationOrigin({ direction: "north", origin: [1, 3, 15], farClip: 60 }),
      [1, 3, 15], "a non-default origin is untouched",
    );
    // Behaviourally: a stored north elevation with the old origin
    // still draws the model in front of it.
    const s = await run(
      M.generateElevationScene,
      elevDef({ origin: [0, 3, 15], farClip: 60 }),
      [wall("w", [-2, 0], [2, 0])],
    );
    assert.ok(s.layers.project.length > 0, "shimmed north elevation draws");
  });
  await t("D: store seed + createView use viewer-side origins", () => {
    M.store.resetViewsToSeeds();
    const north = M.store.listViews().find((v) => v.id === "elev-north");
    assert.deepStrictEqual(north.elevation.origin, [0, 3, -15]);
    const created = M.store.createView("elevation", "Tmp Elevation");
    assert.strictEqual(created.elevation.direction, "south");
    assert.deepStrictEqual(created.elevation.origin, [0, 3, 15]);
  });

  // ── E. Marker geometry + VG gate ──────────────────────────────────
  await t("E: marker geometry derives from the ViewDef", () => {
    const view = {
      id: "e1", kind: "elevation", name: "North Elevation", scale: 100,
      discipline: "COORD", crop: null, createdAt: 0, updatedAt: 0,
      elevation: { direction: "north", origin: [0, 3, 15], farClip: 60 },
    };
    const m = M.marker.elevationMarkerFor(view);
    assert.deepStrictEqual([m.x, m.z], [0, -15], "legacy origin shimmed for the marker too");
    assert.deepStrictEqual(m.fwd, [0, 1], "arrow looks north");
    const ents = M.marker.elevationMarkerEntities(m, 100);
    const circle = ents.find((e) => e.kind === "circle");
    assert.ok(circle && circle.cx === 0 && circle.cz === -15);
    const label = ents.find((e) => e.kind === "text");
    assert.strictEqual(label.text, "North Elevation");
    assert.ok(label.z > -15, "label beyond the arrow tip");
    assert.strictEqual(M.marker.elevationMarkerAt([m], 0.1, -15.1, 100), m);
    assert.strictEqual(M.marker.elevationMarkerAt([m], 5, 5, 100), null);
    assert.strictEqual(M.marker.elevationMarkerFor({ ...view, kind: "plan" }), null);
  });
  await t("E: annotation layer draws markers, Elevations VG hides them", () => {
    M.store.restoreViews([
      { id: "p1", kind: "plan", name: "P", scale: 100, discipline: "COORD", crop: null,
        plan: { levelId: "l", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
        createdAt: 0, updatedAt: 0 },
      { id: "e1", kind: "elevation", name: "East Elevation", scale: 100, discipline: "COORD",
        crop: null, elevation: { direction: "east", origin: [-15, 3, 0], farClip: 60 },
        createdAt: 0, updatedAt: 0 },
      { id: "s1", kind: "section", name: "S", scale: 50, discipline: "COORD", crop: null,
        section: { cutLine: { x1: -5, z1: 0, x2: 5, z2: 0 }, lookDir: "right", top: 6, bottom: -1, farClip: 30 },
        createdAt: 0, updatedAt: 0 },
    ]);
    const shown = M.buildAnnotationLayer("p1", 100, [], { vg: vg() });
    assert.strictEqual(shown.stats.elevations, 1);
    assert.ok(shown.entities.some((e) => e.kind === "circle" && e.cx === -15 && e.cz === 0));
    const hidden = M.buildAnnotationLayer("p1", 100, [], {
      vg: vg({ categoryOverrides: { Elevations: { visible: false } } }),
    });
    assert.strictEqual(hidden.stats.elevations ?? 0, 0);
    assert.ok(!hidden.entities.some((e) => e.kind === "circle"));
    const inSection = M.buildAnnotationLayer("s1", 50, [], { vg: vg() });
    assert.strictEqual(inSection.entities.length, 0, "no plan-frame markers in a section");
  });

  // ── F. Marker tool ────────────────────────────────────────────────
  await tt("F: elevation-marker tool creates the linked view", async () => {
    M.toolState.setTool("elevation-marker");
    const first = await M.toolState.click(10, -8, "p1", 100, 0.3, "plan");
    assert.ok(/looks/.test(first.feedback));
    const second = await M.toolState.click(11, 5, "p1", 100, 0.3, "plan");
    assert.ok(second.newElevationViewId, JSON.stringify(second));
    const view = M.store.getView(second.newElevationViewId);
    assert.strictEqual(view.kind, "elevation");
    assert.strictEqual(view.elevation.direction, "north", "aim snapped to cardinal");
    assert.deepStrictEqual(view.elevation.origin, [10, 3, -8]);
    assert.strictEqual(view.elevation.farClip, 60);
    assert.ok(/marker is drawn/.test(second.feedback));
    // The created view derives a marker at the clicked origin.
    const m = M.marker.elevationMarkerFor(view);
    assert.deepStrictEqual([m.x, m.z], [10, -8]);
  });
  await tt("F: tool refuses honestly outside plan/rcp, places nothing", async () => {
    const before = M.store.listViews().length;
    M.toolState.setTool("elevation-marker");
    const r = await M.toolState.click(0, 0, "s1", 50, 0.3, "section");
    assert.ok(/plan or ceiling plan/.test(r.feedback), r.feedback);
    assert.ok(!r.newElevationViewId);
    assert.strictEqual(M.store.listViews().length, before);
    M.toolState.setTool("select");
  });

  // ── H. Marker direction sync ──────────────────────────────────────
  await t("H: direction resolution prefers the linked view", () => {
    const r = M.planGeom.resolveSectionMarkerDirection;
    assert.strictEqual(r("right", "left"), "left");
    assert.strictEqual(r("left", "right"), "right");
    assert.strictEqual(r("right", null), "right", "legacy fallback");
    assert.strictEqual(r("left", undefined), "left");
  });
  await t("H: plan-workspace projection follows the linked lookDir", () => {
    const set = {
      dims: [], tags: [], notes: [],
      callouts: [{
        viewId: "p1", start: [-5, 0], end: [5, 0], label: "A",
        direction: "right", linkedViewId: "s1",
      }],
    };
    const arrows = (lookDir) => M.planGeom.planAnnotationEntities(
      set, "p1", 100, [], () => true, "plan", () => lookDir,
    ).filter((e) => e.kind === "line" && e.x1 === -5 && e.z1 === 0 && e.x2 === -5);
    assert.ok(arrows("right")[0].z2 < 0, "right: arrow south");
    assert.ok(arrows("left")[0].z2 > 0, "flipped: arrow north, stored direction ignored");
    const legacy = M.planGeom.planAnnotationEntities(set, "p1", 100, [], () => true, "plan")
      .filter((e) => e.kind === "line" && e.x1 === -5 && e.z1 === 0 && e.x2 === -5);
    assert.ok(legacy[0].z2 < 0, "no resolver: stored direction");
  });
  await t("H: canonical marker in the layer follows the linked view", () => {
    M.annotations.setCallouts("p1", [{
      id: "c1", viewId: "p1", start: [-5, 0], end: [5, 0],
      direction: "right", label: "A", linkedViewId: "s1",
      color: "#dc2626", createdAt: 0,
    }]);
    const arrowZ = () => M.buildAnnotationLayer("p1", 100, [], { vg: vg() })
      .entities.find((e) => e.kind === "line" && e.x1 === -5 && e.z1 === 0 && e.x2 === -5).z2;
    assert.ok(arrowZ() < 0, "lookDir right: arrow south");
    const sec = M.store.getView("s1");
    M.store.updateView("s1", { section: { ...sec.section, lookDir: "left" } });
    assert.ok(arrowZ() > 0, "after flip: arrow north");
    M.annotations.setCallouts("p1", []);
  });

  // ── Source pins: DOM surfaces ─────────────────────────────────────
  await t("I: properties strip edits section/elevation with validation", () => {
    const src = read("src/features/views-panel.ts");
    assert.ok(/renderPropsStrip/.test(src) && /view-properties-strip/.test(src));
    assert.ok(/Flip \(looking/.test(src), "flip button labelled with current side");
    assert.ok(/lookDir: next/.test(src), "flip writes lookDir");
    assert.ok(/Top must be above Bottom/.test(src) && /Bottom must be below Top/.test(src));
    assert.ok(/Far clip must be greater than zero/.test(src));
    assert.ok(/units\.lengthToDisplay/.test(src) && /units\.lengthFromDisplay/.test(src),
      "unit-aware inputs");
    assert.ok(/ELEVATION_DIRECTIONS/.test(src) && /Origin X/.test(src) && /Origin Z/.test(src));
    assert.ok(/updateView\(view\.id, \{ section:/.test(src)
      && /updateView\(view\.id, \{ elevation:/.test(src),
      "write-back through updateView on the selected view only");
  });
  await t("F/G: toolbar, ribbon, open-on-create and dblclick wiring", () => {
    const panel = read("src/features/views-panel.ts");
    assert.ok(/\{ id: "elevation-marker", label: "Elevation" \}/.test(panel));
    assert.ok(/result\.newElevationViewId/.test(panel), "open-on-create");
    assert.ok(/addEventListener\("dblclick"/.test(panel)
      && /elevationMarkerAt\(/.test(panel)
      && /distanceToSegment\(worldX, worldZ/.test(panel),
      "Views panel dblclick hit-tests markers");
    const ribbon = read("src/shell/ribbon.ts");
    assert.ok(/setTool\("elevation-marker"\)/.test(ribbon), "ribbon Elevation button");
    const pw = read("src/features/plan-view-panel.ts");
    assert.ok(/catVis\("Elevations"\)/.test(pw), "PW draws markers gated by VG");
    assert.ok(/elevationMarkerEntities\(marker, planViewScale\)/.test(pw),
      "PW uses the shared marker geometry");
    assert.ok(/linkedViewId: result\.newSectionViewId/.test(pw),
      "PW marker records carry the link");
    assert.ok(/result\.newElevationViewId/.test(pw), "PW forwarding handles the result");
    assert.ok(/openView\(targetId\)/.test(pw), "PW dblclick opens via ctx");
    assert.ok(/annotation\.stats\.elevations/.test(panel)
      && /!crop\.enabled && catVis\("Elevations"\)/.test(pw),
      "both plan surfaces fit markers into the frame");
  });
  await t("D/E: bulk creators and VG category", () => {
    const cad = read("src/features/export-cad-views.ts");
    assert.ok(/origin: defaultElevationOrigin\(d\)/.test(cad));
    const pack = read("src/modules/bim-gaps/critical-workflow-pack.ts");
    assert.ok(/origin: defaultElevationOrigin\(dir\)/.test(pack));
    const types = read("src/modules/view-templates/types.ts");
    assert.ok(/\{ id: "Elevations", label: "Elevations", group: "Annotation" \}/.test(types));
  });

  console.log(`batch3-wave2: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
