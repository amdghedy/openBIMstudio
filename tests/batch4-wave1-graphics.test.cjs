/**
 * Batch 4 Wave 1 — graphics foundations.
 *
 * Pins, behaviourally where the module is pure (real TypeScript via the
 * esbuild/stub harness the Batch 3 waves use, one bundle so store
 * instances are shared):
 *  A. VG Transparent (category + filter action) resolves and paints as
 *     stroke+fill opacity in section/elevation scenes; halftone keeps
 *     the fade; no override = entities untouched (same array).
 *  B. Stroke/text/hatch opacity is honoured by the SVG and PDF
 *     renderers (fake DOM census + real pdf-lib bytes).
 *  C. Level datums draw in section/elevation (line + head + label),
 *     gated and restyled by the Levels VG category, band-filtered.
 *  D. Annotation category graphics restyle annotation entities
 *     (annotation layer: TextNotes; helper: every entity kind), and a
 *     visibility-only row changes nothing.
 * DOM-bound surfaces (Plan Workspace paint, VG dialog) are source-pinned,
 * as in the earlier waves: workspace model-category gating, halftone /
 * surface / transparent paint, VG detail level, annotation restyle
 * sites, dialog columns un-disabled except Cut.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); console.log("batch4-wave1: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch4w1-"));

const ls = new Map();
global.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.__els = [];
globalThis.__levels = [];
globalThis.__vg = null;

const entry = path.join(out, "entry.ts");
fs.writeFileSync(entry, `
export { generateSectionScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/section.ts"))};
export { generateElevationScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/elevation.ts"))};
export { buildAnnotationLayer } from ${JSON.stringify(path.join(root, "src/modules/views/annotation-layer.ts"))};
export * as annotations from ${JSON.stringify(path.join(root, "src/modules/views/annotations.ts"))};
export * as vgResolve from ${JSON.stringify(path.join(root, "src/modules/views/generators/vg-resolve.ts"))};
export * as vgApply from ${JSON.stringify(path.join(root, "src/modules/view-templates/vg-apply.ts"))};
export { renderSceneToSvg } from ${JSON.stringify(path.join(root, "src/modules/views/renderers/svg.ts"))};
export { drawScene2DToPdf, createPdfDocument } from ${JSON.stringify(path.join(root, "src/modules/export/pdf.ts"))};
export { emptyScene } from ${JSON.stringify(path.join(root, "src/modules/views/scene.ts"))};
`);

const STUBS = [
  [/features\/authoring$/, `module.exports = {
    getElements: () => globalThis.__els, getGrids: () => [],
    getLevels: () => globalThis.__levels,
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

const vg = (o = {}) => ({
  categoryOverrides: {}, filters: [], showAnnotations: true, showModel: true,
  detailLevel: "medium", modelDisplay: "shaded", ...o,
});
const ov = (o = {}) => ({
  visible: true, halftone: false, transparent: false,
  lineColor: null, surfaceColor: null, lineWeight: null, ...o,
});
const wall = (id, start, end, extra = {}) => ({
  id, type: "wall", name: id,
  params: { start, end, height: 3, elevation: 0, thickness: 0.2 },
  properties: {}, ...extra,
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
  const FADE = M.vgApply.VG_TRANSPARENT_OPACITY;

  // ── A. Transparent resolution + section/elevation paint ──────────
  await tt("A: category transparent resolves on the element result", () => {
    const r = M.vgApply.resolveElementVisibility(
      { id: "w1", type: "wall" },
      vg({ categoryOverrides: { Walls: ov({ transparent: true }) } }),
    );
    assert.strictEqual(r.visible, true);
    assert.strictEqual(r.transparent, true);
    const plain = M.vgApply.resolveElementVisibility({ id: "w1", type: "wall" }, vg());
    assert.strictEqual(plain.transparent, undefined);
  });
  await tt("A: filter transparent action resolves like the category", () => {
    const r = M.vgApply.resolveElementVisibility(
      { id: "w1", type: "wall", properties: { FireRating: "2h" } },
      vg({ filters: [{
        id: "f1", name: "f", category: "All", parameter: "FireRating",
        operator: "equals", value: "2h", hide: false,
        override: { transparent: true }, enabled: true,
      }] }),
    );
    assert.strictEqual(r.transparent, true);
  });
  await tt("A: applyGraphicOverride fades stroke+fill+text+hatch, never raises opacity", () => {
    const list = [
      { kind: "line", x1: 0, z1: 0, x2: 1, z2: 0, stroke: { color: "#111", widthPt: 0.3, dash: null } },
      { kind: "polyline", points: [[0, 0], [1, 0], [1, 1]], closed: true,
        stroke: { color: "#111", widthPt: 0.3, dash: null, opacity: 0.2 },
        fill: { color: "#eee", opacity: 0.9 } },
      { kind: "text", x: 0, z: 0, text: "t", anchor: "middle", sizePt: 3, rotation: 0, color: "#111" },
      { kind: "hatch", polygon: [[0, 0], [1, 0], [1, 1]], pattern: "poche", color: "#999", scale: 50 },
    ];
    const outList = M.vgResolve.applyGraphicOverride(list, { transparent: true });
    assert.strictEqual(outList[0].stroke.opacity, FADE);
    assert.strictEqual(outList[1].stroke.opacity, 0.2, "existing lower opacity kept");
    assert.strictEqual(outList[1].fill.opacity, FADE);
    assert.strictEqual(outList[2].opacity, FADE);
    assert.strictEqual(outList[3].opacity, FADE);
    assert.strictEqual(list[0].stroke.opacity, undefined, "input untouched");
    assert.strictEqual(
      M.vgResolve.applyGraphicOverride(list, {}), list,
      "no override returns the same array",
    );
  });
  await tt("A: halftone keeps transparency (grey AND faded)", () => {
    const list = [{ kind: "line", x1: 0, z1: 0, x2: 1, z2: 0,
      stroke: { color: "#111", widthPt: 0.5, dash: null, opacity: FADE } }];
    const [e] = M.vgResolve.halftoneEntities(list);
    assert.strictEqual(e.stroke.color, M.vgResolve.HALFTONE_COLOR);
    assert.strictEqual(e.stroke.opacity, FADE);
  });
  await tt("A: section paints Walls transparent (cut + projection strokes faded)", async () => {
    globalThis.__els = [wall("cut", [0, -2], [0, 2]), wall("behind", [-2, -3], [2, -3])];
    globalThis.__levels = [];
    globalThis.__vg = vg({ categoryOverrides: { Walls: ov({ transparent: true }) } });
    const s = await M.generateSectionScene(secDef());
    const strokes = [...s.layers.cut, ...s.layers.project]
      .filter((e) => e.stroke).map((e) => e.stroke);
    assert.ok(strokes.length > 0, "section drew wall geometry");
    assert.ok(strokes.every((st) => st.opacity === FADE),
      `every wall stroke faded, got ${JSON.stringify(strokes.map((x) => x.opacity))}`);
    const fills = [...s.layers.cut, ...s.layers.project].filter((e) => e.fill);
    assert.ok(fills.every((e) => e.fill.opacity <= FADE), "fills faded too");
  });
  await tt("A: elevation paints Walls transparent; default VG stays opaque", async () => {
    globalThis.__els = [wall("w", [-2, 0], [2, 0])];
    globalThis.__levels = [];
    globalThis.__vg = vg({ categoryOverrides: { Walls: ov({ transparent: true }) } });
    const faded = await M.generateElevationScene(elevDef());
    assert.ok(faded.layers.project.length > 0);
    assert.ok(faded.layers.project.every((e) => !e.stroke || e.stroke.opacity === FADE));
    globalThis.__vg = vg();
    const plain = await M.generateElevationScene(elevDef());
    assert.ok(plain.layers.project.every((e) => !e.stroke || e.stroke.opacity === undefined),
      "no override = no opacity stamped");
  });

  // ── B. SVG + PDF renderers honour opacity ────────────────────────
  await tt("B: SVG renderer writes stroke-opacity / fill-opacity", () => {
    class FakeEl {
      constructor(tag) { this.tagName = tag; this.attrs = {}; this.children = []; }
      setAttribute(k, v) { this.attrs[k] = v; }
      appendChild(c) { this.children.push(c); return c; }
      insertBefore(c) { this.children.unshift(c); return c; }
    }
    global.document = { createElementNS: (ns, tag) => new FakeEl(tag) };
    const scene = M.emptyScene();
    scene.layers.cut.push({ kind: "line", x1: 0, z1: 0, x2: 1, z2: 0,
      stroke: { color: "#111827", widthPt: 0.35, dash: null, opacity: FADE } });
    scene.layers.annotation.push({ kind: "text", x: 0, z: 1, text: "n",
      anchor: "middle", sizePt: 3, rotation: 0, color: "#111827", opacity: FADE });
    const svg = M.renderSceneToSvg(scene, { scale: 50, padding: 1, widthPx: 100, heightPx: 100 });
    const all = [];
    const walk = (el) => { all.push(el); (el.children || []).forEach(walk); };
    walk(svg);
    const line = all.find((e) => e.tagName === "line");
    const text = all.find((e) => e.tagName === "text");
    assert.strictEqual(line.attrs["stroke-opacity"], String(FADE));
    assert.strictEqual(text.attrs["fill-opacity"], String(FADE));
    delete global.document;
  });
  await tt("B: PDF renderer writes the opacity into the page operators", async () => {
    const { doc, regular, bold } = await M.createPdfDocument();
    const page = doc.addPage([400, 400]);
    const scene = M.emptyScene();
    scene.layers.cut.push({ kind: "line", x1: 0, z1: 0, x2: 2, z2: 0,
      stroke: { color: "#111827", widthPt: 0.35, dash: null, opacity: FADE } });
    M.drawScene2DToPdf(page, regular, bold, scene, 50, 50, 200);
    const bytes = await doc.save({ useObjectStreams: false });
    const raw = Buffer.from(bytes).toString("latin1");
    assert.ok(raw.includes(String(FADE)), "ExtGState carries the 0.35 alpha");
  });

  // ── C. Level datums ──────────────────────────────────────────────
  const levels = [
    { id: "l0", name: "Level 0", elevation: 0 },
    { id: "l1", name: "Level 1", elevation: 3.4 },
    { id: "l9", name: "Roof", elevation: 20 },
  ];
  await tt("C: section draws level datums in band, gated by Levels VG", async () => {
    globalThis.__els = [wall("behind", [-2, -3], [2, -3])];
    globalThis.__levels = levels;
    globalThis.__vg = vg();
    const s = await M.generateSectionScene(secDef());
    const lines = s.layers.annotation.filter((e) => e.kind === "line" && e.source?.startsWith("level:"));
    assert.strictEqual(lines.length, 2, "Level 0 + Level 1 in the -1..6 band, Roof out");
    assert.ok(lines.some((e) => e.z1 === 3.4 && e.z2 === 3.4));
    const heads = s.layers.annotation.filter((e) => e.kind === "circle");
    const labels = s.layers.annotation.filter((e) => e.kind === "text");
    assert.strictEqual(heads.length, 2, "a head bubble per level");
    assert.ok(labels.some((e) => e.text.includes("Level 1") && e.text.includes("+3.40")));
    globalThis.__vg = vg({ categoryOverrides: { Levels: ov({ visible: false }) } });
    const hidden = await M.generateSectionScene(secDef());
    assert.strictEqual(hidden.layers.annotation.length, 0, "Levels hidden = no datums");
    globalThis.__vg = vg({ showAnnotations: false });
    const masterOff = await M.generateSectionScene(secDef());
    assert.strictEqual(masterOff.layers.annotation.length, 0, "master switch gates datums");
  });
  await tt("C: elevation draws level datums; Levels graphics restyle them", async () => {
    globalThis.__els = [wall("w", [-2, 0], [2, 0])];
    globalThis.__levels = levels;
    globalThis.__vg = vg({ categoryOverrides: {
      Levels: ov({ lineColor: "#dc2626", transparent: true }),
    } });
    const s = await M.generateElevationScene(elevDef());
    const lines = s.layers.annotation.filter((e) => e.kind === "line");
    assert.ok(lines.length >= 1, "datum line drawn");
    assert.ok(lines.every((e) => e.stroke.color === "#dc2626" && e.stroke.opacity === FADE),
      "Levels line colour + transparent restyle the datum");
    const label = s.layers.annotation.find((e) => e.kind === "text");
    assert.strictEqual(label.color, "#dc2626");
    assert.strictEqual(label.opacity, FADE);
  });

  // ── D. Annotation category graphics ──────────────────────────────
  await tt("D: annotation helper restyles, visibility-only row is a no-op", () => {
    const list = [
      { kind: "line", x1: 0, z1: 0, x2: 1, z2: 0, stroke: { color: "#111", widthPt: 0.25, dash: null } },
      { kind: "text", x: 0, z: 0, text: "t", anchor: "middle", sizePt: 3, rotation: 0, color: "#111" },
    ];
    const coloured = M.vgResolve.applyAnnotationCategoryGraphics(
      list, vg({ categoryOverrides: { Dimensions: ov({ lineColor: "#dc2626", lineWeight: 8 }) } }),
      "Dimensions",
    );
    assert.strictEqual(coloured[0].stroke.color, "#dc2626");
    assert.strictEqual(coloured[0].stroke.widthPt, M.vgApply.lineWeightToPt(8));
    assert.strictEqual(coloured[1].color, "#dc2626");
    const halftoned = M.vgResolve.applyAnnotationCategoryGraphics(
      list, vg({ categoryOverrides: { Dimensions: ov({ halftone: true, transparent: true }) } }),
      "Dimensions",
    );
    assert.strictEqual(halftoned[0].stroke.color, M.vgResolve.HALFTONE_COLOR);
    assert.strictEqual(halftoned[0].stroke.opacity, FADE);
    assert.strictEqual(halftoned[1].color, M.vgResolve.HALFTONE_COLOR);
    assert.strictEqual(halftoned[1].opacity, FADE);
    assert.strictEqual(
      M.vgResolve.applyAnnotationCategoryGraphics(
        list, vg({ categoryOverrides: { Dimensions: ov({ visible: false }) } }), "Dimensions"),
      list, "visibility-only row returns the same array",
    );
    assert.strictEqual(M.vgApply.annotationCategoryGraphics(vg(), "Dimensions"), null);
  });
  await tt("D: annotation layer restyles TextNotes by their VG row", () => {
    M.annotations.setNotes("plan-x", [{
      id: "n1", viewId: "plan-x", x: 1, z: 2, text: "note", sizePt: 3,
      color: "#334155", rotation: 0, anchor: "start",
    }]);
    const styled = M.buildAnnotationLayer("plan-x", 50, [], {
      vg: vg({ categoryOverrides: { TextNotes: ov({ lineColor: "#dc2626", transparent: true }) } }),
    });
    const note = styled.entities.find((e) => e.kind === "text" && e.text === "note");
    assert.ok(note, "note drawn");
    assert.strictEqual(note.color, "#dc2626");
    assert.strictEqual(note.opacity, FADE);
    const plain = M.buildAnnotationLayer("plan-x", 50, [], { vg: vg() });
    const plainNote = plain.entities.find((e) => e.kind === "text" && e.text === "note");
    assert.strictEqual(plainNote.color, "#334155");
    assert.strictEqual(plainNote.opacity, undefined);
    M.annotations.setNotes("plan-x", []);
  });

  // ── E. Plan path + workspace + dialog (source pins) ──────────────
  await tt("E: plan generator stamps transparent; scene paints opacity", () => {
    const gen = read("src/modules/drawings/plan-generator.ts");
    assert.ok(/gfx\.transparent/.test(gen), "stamp condition includes transparent");
    const plan = read("src/modules/views/generators/plan.ts");
    assert.ok(/transparent: !!r\.transparent/.test(plan), "style resolver carries transparent");
    // Wave 4: opacity combines the transparent fade with graded
    // transparency (vgOpacity), fainter wins.
    assert.ok(/seg\.transparent \? VG_TRANSPARENT_OPACITY : 1, seg\.vgOpacity/.test(plan), "segment opacity");
    assert.ok(/arc\.transparent \? VG_TRANSPARENT_OPACITY : 1, arc\.vgOpacity/.test(plan), "arc opacity");
    assert.ok(/f\.transparent \? VG_TRANSPARENT_OPACITY : 1, f\.vgOpacity/.test(plan), "fill opacity");
    assert.ok(/applyAnnotationCategoryGraphics\(scene\.layers\.grid, vg, "Grids", def\.scale\)/.test(plan),
      "grid lines restyle by Grids row");
    assert.ok(/applyAnnotationCategoryGraphics\(matchlineEntities, vg, "Matchlines", def\.scale\)/.test(plan),
      "matchlines restyle by Matchlines row");
  });
  await tt("E: workspace gates model categories and paints VG like the sheet", () => {
    const pw = read("src/features/plan-view-panel.ts");
    assert.ok(!/isVisible: \(\) => true/.test(pw), "model visibility no longer stubbed true");
    assert.ok(/isVisible: \(el: any\) => resolve\(el\)\.visible/.test(pw), "real gating");
    assert.ok(/cut: \(el: any\) => resolve\(el\)\.cut !== "projection"/.test(pw), "cut parity");
    assert.ok(/transparent: !!r\.transparent/.test(pw), "transparent stamped");
    assert.ok((pw.match(/visibility: planVgVisibility\(/g) || []).length >= 3,
      "main + soft-refresh + underlay generation all gated");
    assert.ok(/halftone \? "#9ca3af"/.test(pw), "halftone segment paint");
    assert.ok(/f\.surfaceColor \?\? f\.color/.test(pw), "surface colour fill paint");
    assert.ok(/pocheInk/.test(pw), "pattern ink follows surface/halftone");
    assert.ok(/vg\.detailLevel === "coarse"/.test(pw), "detail level paints from view VG");
    assert.ok(/Workspace display preference only/.test(pw), "Display Model labelled a workspace pref");
  });
  await tt("E: workspace restyles every annotation category site", () => {
    const pw = read("src/features/plan-view-panel.ts");
    for (const cat of ["Dimensions", "Tags", "TextNotes", "Sections", "Callouts",
      "Elevations", "RevisionClouds", "Keynotes", "Matchlines", "DetailItems", "Grids"]) {
      assert.ok(pw.includes(`applyAnnoGraphics(`) && pw.includes(`"${cat}"`),
        `${cat} restyle site present`);
      assert.ok(new RegExp(`applyAnnoGraphics\\((g|ag), \\w+Mark, "${cat}"(,|\\))`).test(pw),
        `${cat} apply call wired`);
    }
  });
  await tt("E: annotation layer restyles every category slice", () => {
    const al = read("src/modules/views/annotation-layer.ts");
    for (const cat of ["Dimensions", "Tags", "TextNotes", "Sections", "Callouts",
      "Elevations", "DetailItems", "RevisionClouds", "Keynotes"]) {
      assert.ok(al.includes(`"${cat}"`), `${cat} slice present`);
    }
    // Batch 8 Wave 2 stamps the category first (stampedPlan) so CAD
    // export layers per kind; the per-kind restyle is unchanged.
    assert.ok(/applyAnnotationCategoryGraphics\(stampedPlan, vg, kindCategory\[kind\], viewScale\)/.test(al),
      "plan-workspace projection restyles per kind");
  });
  await tt("E: VG dialog un-disables annotation graphics, Cut stays labelled-off", () => {
    const dlg = read("src/modules/view-templates/vg-dialog.ts");
    assert.ok(!dlg.includes("3D only"), "no 3D-only transparency label");
    assert.ok(!/const dis = annotation \|\| groupOff/.test(dlg),
      "annotation rows no longer blanket-disabled");
    assert.ok(/cutDis/.test(dlg), "only Cut disabled for annotation");
    assert.ok(/Cut does not apply to annotation/.test(dlg), "Cut reason labelled");
    assert.ok(/35% opacity/.test(dlg), "transparent behaviour labelled");
  });

  console.log(`batch4-wave1: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
