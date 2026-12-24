/**
 * tests/batch1b2b-wave4.test.cjs
 *
 * Batch 2b item (8): annotation canonical-record conversion, bounded
 * safe step. The two populations (canonical Views-panel store vs Plan
 * Workspace arrays) are disjoint records drawing additively, with
 * incompatible shapes; the panel canvas does not draw canonical
 * dims/notes/callouts, so a full record conversion would make plan
 * annotation vanish from its own canvas. This wave builds and wires
 * the foundation instead:
 *   - annotation-registry: one registry over both populations,
 *     counts, divergence guard (missing/duplicate/cross-store ids,
 *     section cut in both stores, unknown view)
 *   - lossless deterministic identity migration (legacy records
 *     adopted, counts in = out, idempotent, nothing dropped)
 *   - serializeAll sweeps orphan-view records (was: silent drop);
 *     deserializeAll clears orphans (was: cross-project leak) and
 *     migrates canonical identity with a report
 *   - Duplicate with Detailing clones plan records with FRESH ids
 *     (was: clone shared source id, hiding hit both); dependent
 *     inheritance still resolves through the primary
 *   - projects.ts migrates the plan snapshot on load and save
 *
 * Run: `node tests/batch1b2b-wave4.test.cjs`
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); console.log("batch1b2b-wave4: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch1b2b-w4-"));
const lsMap = new Map();
global.localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => lsMap.set(k, String(v)),
  removeItem: (k) => lsMap.delete(k),
};
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
global.window = { dispatchEvent: () => true, addEventListener: () => {} };
let pass = 0, fail = 0;
const tt = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const readSrc = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const clone = (v) => JSON.parse(JSON.stringify(v));

(async () => {
  await esbuild.build({
    stdin: {
      contents:
        'export * as registry from "./src/modules/views/annotation-registry";\n' +
        'export * as annotations from "./src/modules/views/annotations";\n' +
        'export * as annoStore from "./src/modules/views/annotation-store";\n' +
        'export * as detailing from "./src/modules/views/duplicate-detailing";\n' +
        'export * as store from "./src/modules/views/store";\n' +
        'export * as planSource from "./src/modules/views/plan-annotation-source";\n',
      resolveDir: root, loader: "ts",
    },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "core.cjs"), logLevel: "silent",
    plugins: [{ name: "stubs", setup(b) {
      const map = [
        [/features\/authoring$/, "module.exports = { getElements: () => [], getGrids: () => [], getLevels: () => [] };"],
        [/drawings\/plan-generator$/, "module.exports = { listAvailableLevels: () => [] };"],
      ];
      b.onResolve({ filter: /.*/ }, (a) => { for (const [re] of map) if (re.test(a.path)) return { path: a.path, namespace: "stub" }; });
      b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => { for (const [re, code] of map) if (re.test(a.path)) return { contents: code, loader: "js" }; });
    } }],
  });
  const M = require(path.join(out, "core.cjs"));
  const { registry, annotations, annoStore, detailing, store, planSource } = M;
  store.bootViewsStore();
  const plan = store.ensurePlanViewForLevel({ id: "lvl-w4", name: "W4", elevation: 0 });

  // Legacy fixture: both populations, missing ids, duplicate ids,
  // cross-store collision, unbound plan record, orphan view, malformed.
  const legacy = () => ({
    canonical: {
      dimensions: [
        { id: "dim-1", viewId: plan.id, kind: "aligned", styleId: "aligned-mm", ref1: { id: "r1", kind: "element-face", elementId: "w1", valid: true }, offsetMm: 12, createdAt: 1 },
        { viewId: plan.id, kind: "linear", styleId: "aligned-mm", ref1: { id: "r2", kind: "element-face", elementId: "w2", valid: true }, offsetMm: 12, createdAt: 2 },
        { id: "dim-1", viewId: "deleted-view", kind: "aligned", styleId: "aligned-mm", ref1: { id: "r3", kind: "element-face", elementId: "w3", valid: true }, offsetMm: 12, createdAt: 3 },
      ],
      tags: [{ id: "tag-1", viewId: plan.id, ref: { id: "r4", kind: "element-center", elementId: "w1", valid: true }, kind: "category", offsetMm: [10, 10], leader: true, leaderShape: "straight", rotation: 0, createdAt: 1 }],
      notes: [{ id: "note-1", viewId: plan.id, x: 1, z: 2, text: "hi", sizePt: 3, color: "#111", rotation: 0, anchor: "start" }],
      callouts: [{ id: "callout-1", viewId: plan.id, start: [0, 0], end: [4, 0], direction: "left", label: "A", linkedViewId: "sec-1", color: "#f00", createdAt: 1 }],
      detailCallouts: [{ id: "dc-1", viewId: plan.id, region: { x: 0, y: 0, w: 2, h: 2 }, linkedViewId: "det-1", color: "#00f", createdAt: 1 }],
      detailItems: [{ id: "di-1", viewId: plan.id, kind: "north-arrow", at: [1, 1], sizeMm: 12, createdAt: 1 }],
    },
    plan: {
      dims: [
        { id: "dim-1", viewId: plan.id, x1: 0, z1: 0, x2: 4, z2: 0, style: "aligned" },
        { viewId: plan.id, x1: 0, z1: 1, x2: 4, z2: 1, style: "elevation", spotLevelId: "lvl-w4", label: "EL 0" },
        { x1: 0, z1: 2, x2: 4, z2: 2, style: "aligned" },
      ],
      tags: [{ id: "plan-tag-1", viewId: plan.id, x: 1, z: 1, text: "W1", elementId: "w1", mode: "category" }],
      notes: [{ viewId: plan.id, x: 2, z: 2, text: "plan note" }],
      callouts: [{ id: "plan-callout-1", viewId: plan.id, start: [0, 0], end: [4, 0], label: "A", direction: "left", linkedViewId: "sec-1" }],
    },
  });

  await tt("registry counts both populations per kind, unbound plan counted", () => {
    const r = registry.collectAnnotationRegistry(legacy(), { knownViewIds: new Set([plan.id]) });
    assert.strictEqual(r.counts.total, 14);
    assert.strictEqual(r.counts.canonical, 8);
    assert.strictEqual(r.counts.planWorkspace, 6);
    assert.strictEqual(r.counts.byKind.dimension, 6);
    assert.strictEqual(r.counts.byKind["detail-callout"], 1);
    assert.strictEqual(r.counts.unboundPlan, 1);
  });

  await tt("divergence guard flags missing/duplicate/cross-store/double-marker/unknown-view", () => {
    const r = registry.collectAnnotationRegistry(legacy(), { knownViewIds: new Set([plan.id]) });
    const kinds = r.issues.map((i) => i.kind);
    assert.ok(kinds.includes("missing-id"), kinds.join(","));
    assert.ok(kinds.includes("duplicate-id"), kinds.join(","));
    assert.ok(kinds.includes("cross-store-id"), kinds.join(","));
    assert.ok(kinds.includes("duplicate-section-marker"), kinds.join(","));
    assert.ok(kinds.includes("unknown-view"), kinds.join(","));
  });

  await tt("migration is lossless: counts in = out, records verbatim but identity", () => {
    const input = legacy();
    const m = registry.migrateAnnotationCollections(clone(input));
    assert.strictEqual(m.report.input.total, m.report.output.total);
    assert.strictEqual(m.report.input.canonical, m.report.output.canonical);
    assert.strictEqual(m.report.input.planWorkspace, m.report.output.planWorkspace);
    assert.strictEqual(m.plan.dims[1].label, "EL 0");
    assert.strictEqual(m.plan.dims[1].spotLevelId, "lvl-w4");
    assert.strictEqual(m.canonical.dimensions[0].ref1.elementId, "w1");
    assert.ok(m.report.stamped >= 4, `stamped ${m.report.stamped}`);
    assert.ok(m.report.rekeyed >= 2, `rekeyed ${m.report.rekeyed}`);
    assert.ok(m.report.issues.length >= m.report.stamped);
    // First duplicate keeps its id (hidden keys still name it);
    // cross-store plan record rekeyed, canonical keeps dim-1.
    assert.strictEqual(m.canonical.dimensions[0].id, "dim-1");
    assert.notStrictEqual(m.canonical.dimensions[2].id, "dim-1");
    assert.notStrictEqual(m.plan.dims[0].id, "dim-1");
  });

  await tt("migration is deterministic + idempotent; guard clean after (orphan kept)", () => {
    const a = registry.migrateAnnotationCollections(legacy());
    const b = registry.migrateAnnotationCollections(legacy());
    assert.deepStrictEqual(a.canonical, b.canonical);
    assert.deepStrictEqual(a.plan, b.plan);
    const again = registry.migrateAnnotationCollections({ canonical: a.canonical, plan: a.plan });
    assert.strictEqual(again.report.stamped, 0);
    assert.strictEqual(again.report.rekeyed, 0);
    assert.deepStrictEqual(again.canonical, a.canonical);
    assert.deepStrictEqual(again.plan, a.plan);
    const guard = registry.collectAnnotationRegistry(
      { canonical: a.canonical, plan: a.plan },
      { knownViewIds: new Set([plan.id]) },
    );
    const bad = guard.issues.filter((i) => i.kind !== "unknown-view" && i.kind !== "duplicate-section-marker");
    assert.deepStrictEqual(bad, []);
    // Orphan + double marker are reported, never silently deleted.
    assert.ok(guard.issues.some((i) => i.kind === "unknown-view"));
    assert.ok(guard.issues.some((i) => i.kind === "duplicate-section-marker"));
    assert.strictEqual(guard.counts.total, 14);
  });

  await tt("identical id-less records stamp distinct ids; malformed kept + reported", () => {
    const rec = { viewId: plan.id, x: 1, z: 1, text: "same" };
    const m = registry.migrateAnnotationCollections({
      plan: { notes: [clone(rec), clone(rec), "junk", null] },
    });
    assert.strictEqual(m.plan.notes.length, 4);
    assert.ok(m.plan.notes[0].id && m.plan.notes[1].id);
    assert.notStrictEqual(m.plan.notes[0].id, m.plan.notes[1].id);
    assert.strictEqual(m.plan.notes[2], "junk");
    assert.strictEqual(m.plan.notes[3], null);
    assert.ok(m.report.issues.some((i) => i.includes("malformed")));
  });

  await tt("serializeAll sweeps orphan-view records; round-trip preserves counts", () => {
    annoStore.deserializeAll(clone(legacy().canonical));
    const ser = annoStore.serializeAll();
    assert.strictEqual(ser.dimensions.length, 3, "orphan dim not dropped");
    assert.ok(ser.dimensions.some((d) => d.viewId === "deleted-view"));
    assert.strictEqual(ser.tags.length + ser.notes.length + ser.callouts.length, 3);
    assert.strictEqual(ser.detailCallouts.length, 1);
    assert.strictEqual(ser.detailItems.length, 1);
    const report = annoStore.lastAnnotationMigrationReport();
    assert.ok(report && report.input.canonical === 8 && report.output.canonical === 8);
    annoStore.deserializeAll(clone(ser));
    const ser2 = annoStore.serializeAll();
    assert.strictEqual(ser2.dimensions.length, 3);
    assert.deepStrictEqual(
      ser2.dimensions.map((d) => d.id).sort(),
      ser.dimensions.map((d) => d.id).sort(),
    );
  });

  await tt("deserializeAll(null) clears orphans too (no cross-project leak)", () => {
    annoStore.deserializeAll(clone(legacy().canonical));
    assert.ok(annotations.allDimensions().length > 0);
    annoStore.deserializeAll(null);
    assert.strictEqual(annotations.allDimensions().length, 0);
    assert.strictEqual(annotations.allTags().length, 0);
    assert.strictEqual(annotations.allCallouts().length, 0);
    assert.strictEqual(annoStore.serializeAll().dimensions.length, 0);
  });

  await tt("duplicate-with-detailing: plan clones get fresh ids, chains remapped, unbound skipped", () => {
    const dims = [
      { id: "plan-dim-a", viewId: plan.id, x1: 0, z1: 0, x2: 2, z2: 0, style: "aligned", chainId: "c1" },
      { id: "plan-dim-b", viewId: plan.id, x1: 2, z1: 0, x2: 4, z2: 0, style: "aligned", chainId: "c1" },
      { id: "plan-dim-legacy", x1: 0, z1: 9, x2: 4, z2: 9, style: "aligned" },
    ];
    const tags = [{ id: "plan-tag-a", viewId: plan.id, x: 1, z: 1, text: "W1" }];
    const notes = [{ id: "plan-note-a", viewId: plan.id, x: 1, z: 2, text: "n" }];
    const callouts = [{ id: "plan-callout-a", viewId: plan.id, start: [0, 0], end: [4, 0], label: "A", direction: "left" }];
    planSource.setPlanAnnotationProvider(() => ({ dims, tags, notes, callouts }));
    annoStore.deserializeAll(null);
    annotations.addNote({
      id: "note-src", viewId: plan.id, x: 0, z: 0, text: "src",
      sizePt: 3, color: "#111", rotation: 0, anchor: "start",
    });
    const res = detailing.duplicateViewWithDetailing(plan.id);
    assert.ok(res, "duplicate created");
    assert.strictEqual(res.counts.planDimensions, 2, "unbound skipped");
    assert.strictEqual(res.counts.planTags, 1);
    assert.strictEqual(res.counts.notes, 1);
    const clones = dims.filter((d) => d.viewId === res.view.id);
    assert.strictEqual(clones.length, 2);
    for (const c of clones) {
      assert.ok(c.id && c.id !== "plan-dim-a" && c.id !== "plan-dim-b", `fresh id ${c.id}`);
    }
    assert.notStrictEqual(clones[0].id, clones[1].id);
    assert.strictEqual(clones[0].chainId, clones[1].chainId);
    assert.notStrictEqual(clones[0].chainId, "c1");
    assert.notStrictEqual(tags.find((t) => t.viewId === res.view.id).id, "plan-tag-a");
    assert.notStrictEqual(notes.find((n) => n.viewId === res.view.id).id, "plan-note-a");
    assert.notStrictEqual(callouts.find((c) => c.viewId === res.view.id).id, "plan-callout-a");
    // Registry over the live stores: no duplicate ids anywhere.
    const guard = annoStore.annotationDivergenceReport();
    assert.ok(!guard.issues.some((i) => i.kind === "duplicate-id"),
      JSON.stringify(guard.issues));
    planSource.setPlanAnnotationProvider(null);
  });

  await tt("dependent still inherits primary annotation by resolution (nothing copied)", () => {
    const dep = store.createDependentView(plan.id);
    assert.ok(dep);
    assert.strictEqual(store.annotationSourceViewId(dep.id), plan.id);
    assert.strictEqual(annotations.getNotes(dep.id).length, 0, "no copy on dependent");
    assert.ok(annotations.getNotes(store.annotationSourceViewId(dep.id)).length >= 1);
  });

  await tt("projects.ts wires plan migration on load + save; types carry callouts", () => {
    const projects = readSrc("src/modules/projects/projects.ts");
    assert.ok(projects.includes("migratePlanAnnotationSnapshot"));
    assert.ok(projects.includes("migratedPlan.dims"));
    assert.ok(projects.includes("current.planDimensions = migrated.dims"));
    const types = readSrc("src/modules/projects/types.ts");
    assert.ok(types.includes("callouts?: unknown[]"));
    const layer = readSrc("src/modules/views/annotation-layer.ts");
    assert.ok(layer.includes("planAnnotationSet()"), "both populations still render additively");
  });

  console.log(`batch1b2b-wave4: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("  FAIL bundle: " + (e.stack || e.message)); process.exit(1); });
