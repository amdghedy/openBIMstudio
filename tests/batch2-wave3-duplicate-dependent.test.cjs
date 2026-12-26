/**
 * Batch 2 Wave 3 — Duplicate with Detailing + dependent views.
 *
 * Pins:
 *  1. Duplicate with Detailing clones every view-bound store (canonical,
 *     plan-workspace, regions, clouds, keynotes, matchlines) with fresh
 *     ids / remapped chains, deep independence, keynote numbers exact;
 *     legacy unbound / null / sheet-bound records are skipped (they
 *     already draw in the copy — cloning would double-draw). Scope-box
 *     application and VG view filters travel with the copy. Names are
 *     uniquified on both duplicate paths.
 *  2. Dependent views share the primary's annotation and VG by
 *     resolution (nothing copied): detailing added to the primary
 *     appears in the dependent's annotation layer, VG hides inherit,
 *     the dependent keeps its own crop/scale. Delete-primary is refused
 *     while dependents exist. primaryViewId round-trips the snapshot.
 *  3. Project Browser nests dependents under their primary and offers
 *     the three duplicate flavours; the ribbon Dependent button is real;
 *     the stub dependent-views registry is gone.
 *
 * Behavioural: the real modules bundled with esbuild (authoring and the
 * plan generator stubbed — the layer only needs their element/datum
 * lookups). Static pins for the DOM surfaces, in the house style.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); process.exit(1); }
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

const lsMap = new Map();
global.localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => lsMap.set(k, String(v)),
  removeItem: (k) => lsMap.delete(k),
};
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
global.window = { dispatchEvent: () => true, addEventListener: () => {} };

const stubPlugin = (map) => ({ name: "stubs", setup(b) {
  b.onResolve({ filter: /.*/ }, (a) => { for (const [re] of map) if (re.test(a.path)) return { path: a.path, namespace: "stub" }; });
  b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => { for (const [re, code] of map) if (re.test(a.path)) return { contents: code, loader: "js" }; });
} });

(async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch2w3-"));
  const entry = `
    export * as store from "./src/modules/views/store";
    export * as annotations from "./src/modules/views/annotations";
    export * as detailing from "./src/modules/views/duplicate-detailing";
    export * as layer from "./src/modules/views/annotation-layer";
    export * as planSource from "./src/modules/views/plan-annotation-source";
    export * as regions from "./src/modules/filled-regions/types";
    export * as revisions from "./src/modules/revisions/model";
    export * as keynotes from "./src/modules/keynotes/types";
    export * as matchlines from "./src/modules/matchline/matchline-store";
    export * as scopeBox from "./src/modules/scope-box/scope-box";
    export * as templates from "./src/modules/view-templates/view-templates-store";
    export * as vgTypes from "./src/modules/view-templates/types";
    export * as assign from "./src/modules/view-templates/assign";
    export * as menu from "./src/features/project-browser-menu";
    export * as tree from "./src/features/project-browser-tree";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
    plugins: [stubPlugin([
      [/features\/authoring$/, "module.exports = { getElements: () => globalThis.__els || [], getGrids: () => [], getLevels: () => [] };"],
      [/drawings\/plan-generator$/, "module.exports = { listAvailableLevels: () => [] };"],
    ])],
  });
  const M = require(path.join(out, "bundle.cjs"));
  const { store, annotations, detailing, layer, planSource, regions, revisions,
    keynotes, matchlines, scopeBox, templates, vgTypes, menu, tree } = M;

  // ── Fixture: one plan view with detailing in every store ────────────
  const wall = { id: "w1", type: "wall", name: "w1", properties: {},
    params: { start: [0, 0], end: [4, 0], height: 3, elevation: 0, thickness: 0.2 } };
  globalThis.__els = [wall];
  store.restoreViews([]);
  const src = store.addView({
    id: "plan-a", kind: "plan", name: "Level 0 Plan", scale: 100, discipline: "COORD",
    crop: { x: -1, y: -1, w: 10, h: 8 }, annotationCrop: null,
    plan: { levelId: "level-0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
    createdAt: 1, updatedAt: 1,
  });
  const ref = (id) => ({ id, kind: "element-endpoint", elementId: "w1", endpointIndex: 0, valid: true });
  annotations.addDimension({ id: "dim-1", viewId: "plan-a", kind: "aligned", styleId: "aligned-mm",
    ref1: ref("ref-1"), ref2: { ...ref("ref-2"), endpointIndex: 1 }, offsetMm: 12, createdAt: 1 });
  annotations.addTag({ id: "tag-1", viewId: "plan-a", ref: ref("ref-3"), kind: "category",
    offsetMm: [5, 5], leader: true, leaderShape: "straight", rotation: 0, createdAt: 1 });
  annotations.addNote({ id: "note-1", viewId: "plan-a", x: 1, z: 2, text: "Canonical note",
    sizePt: 2.5, color: "#111", rotation: 0, anchor: "start" });
  annotations.addCallout({ id: "co-1", viewId: "plan-a", start: [0, 3], end: [4, 3],
    direction: "left", label: "A", linkedViewId: "section-a", color: "#dc2626", createdAt: 1 });

  const pw = { dims: [], tags: [], notes: [], callouts: [], elements: [wall] };
  pw.dims.push(
    { viewId: "plan-a", x1: 0, z1: 0, x2: 2, z2: 0, style: "aligned", chainId: "chain-orig", eq: true },
    { viewId: "plan-a", x1: 2, z1: 0, x2: 4, z2: 0, style: "aligned", chainId: "chain-orig", eq: true },
    { x1: 0, z1: 5, x2: 4, z2: 5, style: "aligned" }, // legacy unbound
  );
  pw.tags.push(
    { viewId: "plan-a", x: 1, z: 1, text: "PW tag", elementId: "w1", leader: true },
    { x: 2, z: 2, text: "Legacy tag" }, // legacy unbound
  );
  pw.notes.push({ viewId: "plan-a", x: 3, z: 3, text: "PW note" });
  pw.callouts.push({ viewId: "plan-a", start: [0, 4], end: [4, 4], label: "B", direction: "right" });
  planSource.setPlanAnnotationProvider(() => pw);

  regions.loadRegions([]);
  regions.addRegion({ viewId: "plan-a", type: "masking", boundary: [[0, 2], [4, 2], [4, 6], [0, 6]],
    maskOpacity: 0.9, lineWeightMm: 0.35, lineColor: "#e2e8f0" });

  revisions.replaceAllRevisions(
    [{ id: "rev-1", sequence: 1, sequenceLabel: "Rev 01", description: "d", date: "2026-01-01",
       issuedTo: "", issuedBy: "", checkedBy: "", approvedBy: "", status: "draft",
       sheetIds: [], elementIds: [], visible: true }],
    [
      { id: "cloud-view", revisionId: "rev-1", points: [[0, 0], [2, 0], [2, 2]], viewId: "plan-a", sheetId: null },
      { id: "cloud-sheet", revisionId: "rev-1", points: [[0, 0], [1, 0], [1, 1]], viewId: null, sheetId: "sheet-1" },
      { id: "cloud-both", revisionId: "rev-1", points: [[0, 0], [1, 0], [1, 1]], viewId: "plan-a", sheetId: "sheet-1" },
      { id: "cloud-none", revisionId: "rev-1", points: [[0, 0], [1, 0], [1, 1]], viewId: null, sheetId: null },
    ],
  );

  keynotes.importKeynotesState({ keynotes: [], assignments: [] });
  keynotes.assignKeynote({ elementId: "w1", viewId: "plan-a", code: "05 10 00.A",
    offsetMm: [1000, 0], leader: true, number: 7 });
  keynotes.assignKeynote({ elementId: "w1", viewId: null, code: "06 10 00.B",
    offsetMm: [0, 1000], leader: false, number: 3 });

  matchlines.clearMatchlines();
  matchlines.addMatchline({ points: [{ x: 0, z: 4 }, { x: 14, z: 4 }], viewId: "plan-a", leftLabel: "A", rightLabel: "B" });
  matchlines.addMatchline({ points: [{ x: 0, z: 6 }, { x: 14, z: 6 }], viewId: null });

  const box = scopeBox.createScopeBox({ name: "Box 1" });
  scopeBox.applyToView(box.id, "plan-a");
  const vg = vgTypes.createDefaultVg();
  vg.filters = [{ id: "f1", name: "Walls filter", enabled: true, rules: [], action: "hide" }];
  templates.viewTemplatesStore.setViewLocalVg("plan-a", vg);

  // ── 1. Duplicate with Detailing ─────────────────────────────────────
  let copyId;
  t("duplicate with detailing clones every bound store with counts", () => {
    const res = detailing.duplicateViewWithDetailing("plan-a");
    assert.ok(res, "result");
    copyId = res.view.id;
    assert.strictEqual(res.view.name, "Level 0 Plan (copy)");
    assert.strictEqual(res.view.primaryViewId, undefined, "independent copy");
    const c = res.counts;
    assert.deepStrictEqual(
      [c.dimensions, c.tags, c.notes, c.callouts], [1, 1, 1, 1], "canonical");
    assert.deepStrictEqual(
      [c.planDimensions, c.planTags, c.planNotes, c.planCallouts], [2, 1, 1, 1], "plan workspace (unbound skipped)");
    assert.strictEqual(c.regions, 1);
    assert.strictEqual(c.clouds, 1, "only the view-bound, non-sheet cloud");
    assert.strictEqual(c.keynotes, 1, "null-view keynote skipped");
    assert.strictEqual(c.matchlines, 1, "null legacy matchline skipped");
    assert.strictEqual(c.scopeBoxes, 1, "scope-box application copied");
    assert.strictEqual(c.filters, 1, "VG view filter copied");
    assert.strictEqual(res.total, 13); // 4 canonical + 5 PW + region/cloud/keynote/matchline
    assert.ok(/2 dimensions/.test(detailing.detailingSummary(c))
      || /3 dimensions/.test(detailing.detailingSummary(c)), "summary counts dims");
  });

  t("clones are deep-independent with fresh ids; references keep elementId", () => {
    const dim = annotations.getDimensions(copyId)[0];
    assert.notStrictEqual(dim.id, "dim-1");
    assert.notStrictEqual(dim.ref1.id, "ref-1");
    assert.notStrictEqual(dim.ref2.id, "ref-2");
    assert.strictEqual(dim.ref1.elementId, "w1");
    const callout = annotations.getCallouts(copyId)[0];
    assert.notStrictEqual(callout.id, "co-1");
    assert.strictEqual(callout.linkedViewId, "section-a", "linked view unchanged");
    // Edit the copy everywhere; the original must not move.
    annotations.updateNote(copyId, annotations.getNotes(copyId)[0].id, { text: "Edited copy" });
    assert.strictEqual(annotations.getNotes("plan-a")[0].text, "Canonical note");
    const pwCopyDims = pw.dims.filter((d) => d.viewId === copyId);
    pwCopyDims[0].x1 = 99;
    assert.strictEqual(pw.dims[0].x1, 0);
    const regionCopy = regions.getRegions(copyId)[0];
    assert.notStrictEqual(regionCopy.id, regions.getRegions("plan-a")[0].id);
    regionCopy.boundary[0][0] = 99;
    assert.strictEqual(regions.getRegions("plan-a")[0].boundary[0][0], 0);
    const cloudCopy = revisions.listCloudsForView(copyId)[0];
    assert.notStrictEqual(cloudCopy.id, "cloud-view");
    assert.strictEqual(cloudCopy.sheetId, null);
    assert.strictEqual(cloudCopy.revisionId, "rev-1");
    cloudCopy.points[0][0] = 99;
    assert.strictEqual(revisions.listAllClouds().find((c) => c.id === "cloud-view").points[0][0], 0);
    const mlCopy = matchlines.listMatchlines(copyId)[0];
    assert.notStrictEqual(mlCopy.id, matchlines.listMatchlines("plan-a")[0].id);
    mlCopy.points[0].x = 99;
    assert.strictEqual(matchlines.listMatchlines("plan-a")[0].points[0].x, 0);
    assert.ok(scopeBox.scopeBoxesForView(copyId).some((b) => b.id === box.id));
  });

  t("plan-workspace chainIds are remapped fresh, chain kept together", () => {
    const copies = pw.dims.filter((d) => d.viewId === copyId);
    assert.strictEqual(copies.length, 2);
    assert.ok(copies[0].chainId && copies[0].chainId === copies[1].chainId, "one chain");
    assert.notStrictEqual(copies[0].chainId, "chain-orig", "not the original's chain");
  });

  t("keynote numbers preserved exactly, no renumbering", () => {
    const copied = keynotes.getAssignments(copyId).filter((a) => a.viewId === copyId);
    assert.strictEqual(copied.length, 1);
    assert.strictEqual(copied[0].number, 7);
    assert.strictEqual(keynotes.nextKeynoteNumber(copyId), 8);
    copied[0].offsetMm[0] = 42;
    assert.strictEqual(keynotes.getAssignments("plan-a").find((a) => a.viewId === "plan-a").offsetMm[0], 1000);
  });

  t("unbound/null records draw once in the copy, never double", () => {
    const ann = layer.buildAnnotationLayer(copyId, 100, [wall]);
    const texts = ann.entities.filter((e) => e.kind === "text").map((e) => e.text);
    assert.strictEqual(texts.filter((x) => x === "Legacy tag").length, 1, "legacy PW tag once");
    assert.strictEqual(texts.filter((x) => x === "PW tag").length, 1);
    assert.strictEqual(texts.filter((x) => x === "Edited copy").length, 1);
    assert.strictEqual(ann.stats.regions, 1);
    assert.strictEqual(ann.stats.keynotes, 2, "bound clone + null-view assignment");
  });

  t("names uniquified on both duplicate paths", () => {
    const a = store.duplicateView("plan-a");
    const b = store.duplicateView("plan-a");
    assert.notStrictEqual(a.name, b.name);
    assert.ok(a.name.startsWith("Level 0 Plan (copy)"));
    const names = store.listViews().map((v) => v.name);
    assert.strictEqual(new Set(names).size, names.length, "no duplicate names");
    // Plain duplicate copies no annotation.
    assert.strictEqual(annotations.getNotes(a.id).length, 0);
    assert.ok(scopeBox.scopeBoxesForView(a.id).some((x) => x.id === box.id),
      "plain duplicate also carries scope-box application");
  });

  // ── 2. Dependent views ──────────────────────────────────────────────
  let dep;
  t("dependent shares primary annotation by resolution, own crop/scale", () => {
    dep = store.createDependentView("plan-a");
    assert.strictEqual(dep.primaryViewId, "plan-a");
    assert.strictEqual(dep.name, "Level 0 Plan (dependent)");
    assert.deepStrictEqual(dep.crop, src.crop, "own crop copy");
    assert.strictEqual(dep.templateId, undefined, "no template of its own");
    assert.strictEqual(templates.viewTemplatesStore.hasViewBinding(dep.id), false,
      "VG binding not copied");
    // Detailing added to the primary AFTER creation appears in the dependent.
    annotations.addNote({ id: "note-2", viewId: "plan-a", x: 5, z: 5, text: "Added later",
      sizePt: 2.5, color: "#111", rotation: 0, anchor: "start" });
    pw.tags.push({ viewId: "plan-a", x: 6, z: 6, text: "Later PW tag" });
    const ann = layer.buildAnnotationLayer(dep.id, dep.scale, [wall]);
    const texts = ann.entities.filter((e) => e.kind === "text").map((e) => e.text);
    assert.ok(texts.includes("Added later"), "canonical note shared");
    assert.ok(texts.includes("Canonical note"));
    assert.ok(texts.includes("Later PW tag"), "PW record shared");
    assert.strictEqual(ann.stats.regions, 1, "region shared");
    assert.strictEqual(ann.stats.keynotes, 2, "bound + null keynotes shared");
    assert.ok(ann.entities.some((e) => e.kind === "polyline" && e.stroke.color === "#ef4444"),
      "revision cloud shared");
    // Own crop/scale: changing the primary's does not move the dependent's.
    store.updateView("plan-a", { crop: { x: 0, y: 0, w: 3, h: 3 }, scale: 50 });
    const depNow = store.getView(dep.id);
    assert.deepStrictEqual(depNow.crop, { x: -1, y: -1, w: 10, h: 8 });
    assert.strictEqual(depNow.scale, 100);
    store.updateView("plan-a", { crop: { x: -1, y: -1, w: 10, h: 8 }, scale: 100 });
  });

  t("VG inherited from primary: hiding Dimensions there hides them here", () => {
    const hide = vgTypes.createDefaultVg();
    hide.categoryOverrides = { Dimensions: { visible: false } };
    templates.viewTemplatesStore.setViewLocalVg("plan-a", hide);
    const ann = layer.buildAnnotationLayer(dep.id, 100, [wall]);
    assert.strictEqual(ann.stats.dimensions, 0, "canonical dims hidden via primary VG");
    const texts = ann.entities.filter((e) => e.kind === "text").map((e) => e.text);
    assert.ok(texts.includes("Canonical note"), "notes still draw");
    // The templates store resolves the same inheritance for other callers.
    const eff = templates.viewTemplatesStore.getEffectiveVg(dep.id);
    assert.strictEqual(eff.categoryOverrides.Dimensions.visible, false);
    templates.viewTemplatesStore.setViewLocalVg("plan-a", vgTypes.createDefaultVg());
    const shown = layer.buildAnnotationLayer(dep.id, 100, [wall]);
    assert.strictEqual(shown.stats.dimensions, 1, "shown again when primary VG shows");
  });

  t("dependent of a dependent attaches to the root primary", () => {
    const dep2 = store.createDependentView(dep.id);
    assert.strictEqual(dep2.primaryViewId, "plan-a");
    assert.strictEqual(store.annotationSourceViewId(dep2.id), "plan-a");
    assert.strictEqual(store.deleteView(dep2.id), true);
  });

  t("delete-primary refused while dependents exist, allowed after", () => {
    assert.strictEqual(store.deleteView("plan-a"), false);
    assert.ok(store.getView("plan-a"), "primary still there");
    assert.deepStrictEqual(store.dependentsOf("plan-a").map((d) => d.id), [dep.id]);
    assert.strictEqual(store.deleteView(dep.id), true, "dependent deletes freely");
    // Recreate for the persistence test below.
    dep = store.createDependentView("plan-a");
  });

  t("primaryViewId round-trips the project snapshot; malformed dropped", () => {
    const snapshot = JSON.parse(JSON.stringify(store.serializeViews()));
    assert.strictEqual(snapshot.find((v) => v.id === dep.id).primaryViewId, "plan-a");
    const restored = store.restoreViews(snapshot);
    assert.strictEqual(restored.applied, true);
    assert.strictEqual(store.getView(dep.id).primaryViewId, "plan-a");
    const bad = JSON.parse(JSON.stringify(snapshot));
    bad.find((v) => v.id === dep.id).primaryViewId = 42;
    const res2 = store.restoreViews(bad);
    assert.strictEqual(store.getView(dep.id).primaryViewId, undefined);
    assert.ok(res2.issues.some((i) => /primaryViewId/.test(i)), "issue reported");
    store.restoreViews(snapshot);
  });

  t("duplicating a dependent yields an independent view with its detailing", () => {
    const res = detailing.duplicateViewWithDetailing(dep.id);
    assert.strictEqual(res.view.primaryViewId, undefined);
    assert.ok(res.counts.notes >= 2, "primary's notes cloned");
    assert.strictEqual(annotations.getNotes(res.view.id).length, annotations.getNotes("plan-a").length);
    const plain = store.duplicateView(dep.id);
    assert.strictEqual(plain.primaryViewId, undefined);
  });

  t("ensurePlanViewForLevel never returns a dependent", () => {
    const canonical = store.ensurePlanViewForLevel({ id: "level-0", name: "Level 0", elevation: 0 });
    assert.strictEqual(canonical.id, "plan-a");
  });

  // ── 3. Browser tree / menu / surfaces ───────────────────────────────
  t("tree nests dependents under their primary; menu offers three flavours", () => {
    const built = tree.buildProjectBrowserTree({
      links: [], savedViews: [], sheets: [], materials: [], families: [],
      groups: [], phases: [],
      views: [
        { id: "plan-a", kind: "plan", name: "Level 0 Plan" },
        { id: dep.id, kind: "plan", name: dep.name, primaryViewId: "plan-a" },
        { id: "orphan", kind: "plan", name: "Orphan dep", primaryViewId: "gone" },
      ],
    });
    const floorPlans = built[0].children.find((g) => g.id === "views-plan");
    const primaryNode = floorPlans.children.find((n) => n.meta && n.meta.viewId === "plan-a");
    assert.ok(primaryNode.children && primaryNode.children.length === 1, "dependent nested");
    assert.strictEqual(primaryNode.children[0].meta.viewId, dep.id);
    assert.strictEqual(primaryNode.meta.hasDependents, true);
    assert.ok(floorPlans.children.some((n) => n.meta && n.meta.viewId === "orphan"),
      "orphan dependent still lists");
    assert.strictEqual(floorPlans.count, 4, "quick entry + 3 views counted");
    const items = menu.menuItemsForNode(primaryNode);
    assert.deepStrictEqual(items.map((i) => i.id),
      ["open", "open-plan-workspace", "rename", "set-discipline", "duplicate", "duplicate-detailing", "duplicate-dependent", "delete"]);
    assert.strictEqual(items.find((i) => i.id === "delete").disabled, true,
      "primary delete disabled with dependents");
  });

  t("ribbon Dependent is real; PW opening labelled; stub registry gone", () => {
    const ribbon = read("src/shell/ribbon.ts");
    assert.ok(/createDependentView\(activeId\)/.test(ribbon));
    assert.ok(!/Dependent views are not available yet/.test(ribbon));
    assert.ok(/Open it in the Plan Workspace from the Project Browser/.test(ribbon), "PW opening in ribbon toast (Batch 2b)");
    const pb = read("src/features/project-browser.ts");
    assert.ok(/duplicateViewWithDetailing/.test(pb) && /detailingSummary/.test(pb),
      "browser clones detailing and toasts counts");
    assert.ok(/Open in Plan Workspace to edit this copy's own annotation/.test(pb),
      "PW opening in detailing toast (Batch 2b)");
    assert.ok(!fs.existsSync(path.join(ROOT, "src/modules/dependent-views/dependent-views.ts")),
      "stub module deleted");
    const globals = read("src/modules/module-globals.ts");
    assert.ok(!/from "..\/modules\/dependent-views/.test(globals), "stub no longer imported");
    assert.ok(/dependentViews = \{[^}]*createDependentView/.test(globals.replace(/\n/g, " ")),
      "feature API repointed at real dependent views");
    const gen = read("src/modules/views/generators/plan.ts");
    assert.ok(/viewId: sourceId/.test(gen), "matchlines resolve from primary in generator");
    assert.ok(/planRegionCutPlaneAt\(sourceId/.test(gen), "plan-region cut resolves from primary");
    const interactions = read("src/modules/views/annotation-interactions.ts");
    assert.ok(/getDimensions\(sourceId\)/.test(interactions)
      && /viewId: sourceId/.test(interactions),
      "VP hit-test/edit resolves through the primary");
    const vp = read("src/features/views-panel.ts");
    // Batch 3: drafting/detail authoring binds to the view itself;
    // every other kind still binds a dependent's annotation to the
    // primary via annotationSourceViewId.
    assert.ok(/: annotationSourceViewId\(view\.id\)/.test(vp)
      && /toolState\.click\(worldX, worldZ, bindViewId/.test(vp),
      "annotation placed on a dependent binds to the primary");
    assert.ok(/dependent of/.test(vp), "dependent labelled in the Views panel list");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
