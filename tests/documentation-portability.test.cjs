/**
 * Batch 1 persistence slice: documentation ownership + schedules in the
 * project document.
 *
 * Pins: schedule definitions/snapshots serialize→restore through
 * ProjectDoc.documentation, malformed entries dropped + reported, the
 * legacy-adoption vs foreign-owner-reset rule, createProject's reset
 * wiring, sheetFingerprints + VG cut/underlay round-trips, the
 * empty-views reseed trap, and dirty marking from every documentation
 * store (the module-state change event projects.ts turns into
 * markDirty, so autosave cannot leave a doc-only edit unsaved).
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "doc-portability-"));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* */ } });

// localStorage + window shims BEFORE the stores load: the dirty signal is
// a window CustomEvent (module-state), counted here.
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: (k) => { mem.delete(k); },
};
if (typeof globalThis.CustomEvent === "undefined") {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, init) { super(type); this.detail = init && init.detail; }
  };
}
let dirtyEvents = 0;
globalThis.window = new EventTarget();
globalThis.window.addEventListener("obs-module-state-changed", () => { dirtyEvents++; });

execSync(
  `npx tsc src/modules/documentation/documentation-persistence.ts src/modules/sheets/sheets.ts src/modules/views/annotation-store.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0 --moduleResolution node`,
  { cwd: root, stdio: "inherit" },
);
const req = (rel) => require(path.join(out, rel));
const doc = req("modules/documentation/documentation-persistence.js");
const views = req("modules/views/store.js");
const templates = req("modules/view-templates/view-templates-store.js").viewTemplatesStore;
const revisions = req("modules/revisions/model.js");
const schedules = req("modules/schedules/schedule-store.js");
const scheduleDiff = req("modules/schedules/schedule-diff.js");
const sheets = req("modules/sheets/sheets.js");
const annotations = req("modules/views/annotations.js");
const annotationStore = req("modules/views/annotation-store.js");
const { createDefaultVg } = req("modules/view-templates/types.js");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const resetState = () => {
  doc.resetDocumentationStores();
  sheets.loadSheetsFromProject([], []);
  mem.delete(doc.DOCUMENTATION_OWNER_KEY);
};
const doorSchedule = (id = "sch-doors") => ({
  id, name: "Door Schedule", category: "Doors", levelName: null,
  columns: [{ key: "mark", header: "Mark", format: "text" }, { key: "width", header: "Width", format: "length" }],
  grouping: [{ key: "level", subtotal: true }], showTotals: true,
});

t("schedule definitions + snapshots round-trip through the documentation snapshot", () => {
  resetState();
  schedules.saveSchedule(doorSchedule());
  const snap = scheduleDiff.takeSnapshot(
    { definition: doorSchedule(), rows: [{ id: "d1", source: "authored", values: { mark: "D1", width: 900 } }], totals: {}, generatedAt: 1 },
    "Before",
  );
  const snapshot = JSON.parse(JSON.stringify(doc.serializeDocumentation()));
  assert.strictEqual(snapshot.schedules.definitions.length, 1);
  assert.strictEqual(snapshot.schedules.snapshots.length, 1);
  // Wipe the mirror as another machine would start, then restore.
  schedules.clearSchedules();
  scheduleDiff.clearScheduleSnapshots();
  assert.strictEqual(schedules.listSavedSchedules().length, 0);
  const res = doc.restoreDocumentation(snapshot, "proj-a");
  assert.strictEqual(res.applied, true);
  assert.deepStrictEqual(res.issues, []);
  assert.strictEqual(res.counts.schedules, 1);
  assert.strictEqual(res.counts.scheduleSnapshots, 1);
  assert.strictEqual(schedules.getSavedSchedule("sch-doors").name, "Door Schedule");
  assert.strictEqual(scheduleDiff.listSnapshots("sch-doors")[0].id, snap.id);
  assert.strictEqual(doc.readDocumentationOwner(), "proj-a");
});

t("malformed schedule entries are dropped and reported, good ones load", () => {
  resetState();
  const res = doc.restoreDocumentation({
    version: 1,
    views: { views: [] },
    viewTemplates: { templates: [], bindings: {} },
    revisions: { revisions: [], clouds: [] },
    schedules: {
      definitions: [
        doorSchedule("sch-good"),
        { name: "", columns: [] },
        { name: "No columns" },
        null,
        doorSchedule("sch-good"), // duplicate id
        { name: "Assigned id", columns: [{ key: "a" }, { nope: true }, "junk"] },
      ],
      snapshots: [
        { id: "snap-1", label: "S", definitionId: "sch-good", takenAt: 5, rows: { r1: { a: 1, b: { nested: true } } } },
        { id: "", definitionId: "sch-good", rows: {} },
        "junk",
      ],
    },
  }, "proj-b");
  assert.strictEqual(res.applied, true);
  assert.strictEqual(res.counts.schedules, 2);
  assert.strictEqual(res.counts.scheduleSnapshots, 1);
  assert.ok(res.issues.filter((i) => /schedule/.test(i)).length >= 4, res.issues.join("; "));
  const assigned = schedules.listSavedSchedules().find((s) => s.name === "Assigned id");
  assert.ok(assigned.id, "missing id assigned, as import always did");
  assert.deepStrictEqual(assigned.columns, [{ key: "a" }], "non-column entries filtered");
  assert.deepStrictEqual(scheduleDiff.listSnapshots()[0].rows, { r1: { a: 1 } });
});

t("legacy project without documentation adopts the mirror when the stamp is absent", () => {
  resetState();
  schedules.saveSchedule(doorSchedule());
  views.addView({ id: "legacy-view", kind: "plan", name: "Legacy Plan", scale: 100, discipline: "COORD", crop: null, createdAt: 1, updatedAt: 1 });
  mem.delete(doc.DOCUMENTATION_OWNER_KEY); // pre-stamp browser
  const res = doc.restoreDocumentation(null, "proj-legacy");
  assert.strictEqual(res.applied, false);
  assert.ok(res.adopted.includes("schedules") && res.adopted.includes("views"), res.adopted.join(","));
  assert.deepStrictEqual(res.reset, []);
  assert.strictEqual(res.needsSave, true, "adopted data must be written into the project");
  assert.strictEqual(schedules.listSavedSchedules().length, 1, "adopted, not destroyed");
  assert.ok(views.getView("legacy-view"));
  assert.strictEqual(doc.readDocumentationOwner(), "proj-legacy", "stamp moves to the adopter");
});

t("legacy project does not inherit a mirror stamped as another project's", () => {
  resetState();
  schedules.saveSchedule(doorSchedule());
  views.addView({ id: "other-view", kind: "plan", name: "Other", scale: 100, discipline: "COORD", crop: null, createdAt: 1, updatedAt: 1 });
  revisions.addRevisionRecord({ description: "Other project rev" });
  templates.createTemplate({ name: "Other Template", appliesTo: ["plan"] });
  doc.stampDocumentationOwner("proj-other");
  const res = doc.restoreDocumentation(null, "proj-new");
  assert.deepStrictEqual(res.adopted, []);
  for (const s of ["views", "viewTemplates", "revisions", "schedules", "scheduleSnapshots"]) {
    assert.ok(res.reset.includes(s), `expected reset of ${s}, got ${res.reset.join(",")}`);
  }
  assert.strictEqual(res.needsSave, true);
  assert.strictEqual(schedules.listSavedSchedules().length, 0);
  assert.strictEqual(views.getView("other-view"), null);
  assert.ok(views.listViews().length > 0, "views back to seeds");
  assert.strictEqual(revisions.listAllRevisions().length, 0);
  assert.ok(!templates.listTemplates().some((x) => x.name === "Other Template"));
  assert.ok(templates.listTemplates().some((x) => x.name === "Architectural Plan"), "templates back to seeds");
  assert.strictEqual(doc.readDocumentationOwner(), "proj-new");
});

t("documentation without a schedules section: project wins elsewhere, schedules follow the stamp", () => {
  const partial = () => ({
    version: 1,
    views: { views: [{ id: "proj-view", kind: "plan", name: "P", scale: 100 }] },
    viewTemplates: { templates: [], bindings: {} },
    revisions: { revisions: [], clouds: [] },
    // no schedules: written before Batch 1
  });
  // Foreign mirror: schedules reset, project views still win.
  resetState();
  schedules.saveSchedule(doorSchedule());
  doc.stampDocumentationOwner("proj-other");
  let res = doc.restoreDocumentation(partial(), "proj-partial");
  assert.ok(views.getView("proj-view"));
  assert.strictEqual(schedules.listSavedSchedules().length, 0);
  assert.ok(res.reset.includes("schedules"));
  assert.strictEqual(res.needsSave, true);
  // Matching stamp: schedules adopted as migration.
  resetState();
  schedules.saveSchedule(doorSchedule());
  doc.stampDocumentationOwner("proj-partial");
  res = doc.restoreDocumentation(partial(), "proj-partial");
  assert.strictEqual(schedules.listSavedSchedules().length, 1);
  assert.ok(res.adopted.includes("schedules"));
  assert.strictEqual(res.needsSave, true);
});

t("a full snapshot needs no save and the project wins over a foreign mirror", () => {
  resetState();
  schedules.saveSchedule(doorSchedule("sch-foreign"));
  doc.stampDocumentationOwner("proj-other");
  const snapshot = {
    version: 1,
    views: { views: [] },
    viewTemplates: { templates: [], bindings: {} },
    revisions: { revisions: [], clouds: [] },
    schedules: { definitions: [doorSchedule("sch-project")], snapshots: [] },
  };
  const res = doc.restoreDocumentation(snapshot, "proj-full");
  assert.deepStrictEqual(res.adopted, []);
  assert.deepStrictEqual(res.reset, []);
  assert.strictEqual(res.needsSave, false);
  assert.deepStrictEqual(schedules.listSavedSchedules().map((s) => s.id), ["sch-project"]);
});

t("unsupported snapshot version is never adopted, reset, stamped or saved over", () => {
  resetState();
  schedules.saveSchedule(doorSchedule());
  doc.stampDocumentationOwner("proj-other");
  const res = doc.restoreDocumentation({ version: 99, schedules: { definitions: [] } }, "proj-future");
  assert.strictEqual(res.applied, false);
  assert.strictEqual(res.needsSave, false);
  assert.strictEqual(schedules.listSavedSchedules().length, 1, "mirror kept");
  assert.strictEqual(doc.readDocumentationOwner(), "proj-other", "stamp untouched");
});

t("resetDocumentationStores is the createProject reset (seed views/templates, empty rest)", () => {
  resetState();
  schedules.saveSchedule(doorSchedule());
  revisions.addRevisionRecord({ description: "x" });
  views.addView({ id: "v-x", kind: "plan", name: "X", scale: 100, discipline: "COORD", crop: null, createdAt: 1, updatedAt: 1 });
  templates.createTemplate({ name: "X Template", appliesTo: ["plan"] });
  doc.resetDocumentationStores();
  assert.strictEqual(schedules.listSavedSchedules().length, 0);
  assert.strictEqual(revisions.listAllRevisions().length, 0);
  assert.strictEqual(views.getView("v-x"), null);
  assert.ok(views.listViews().some((v) => v.id === "plan-level-0"), "seed views");
  assert.ok(!templates.listTemplates().some((x) => x.name === "X Template"));
  assert.strictEqual(templates.listTemplates().length, 4, "four seed templates");
  // projects.ts wiring: create resets + stamps, open restores with the
  // project id and dirties on adoption/reset, save stamps the owner.
  const src = fs.readFileSync(path.join(root, "src/modules/projects/projects.ts"), "utf8");
  assert.match(src, /annot\.deserializeAll\(null\);[\s\S]{0,400}docMod\.resetDocumentationStores\(\);[\s\S]{0,200}docMod\.stampDocumentationOwner\(current\.id\);/, "createProject resets documentation and stamps ownership");
  assert.match(src, /sheetsMod\.loadSheetsFromProject\(\[\], \[\]\)/, "createProject clears sheets");
  assert.match(src, /restoreDocumentation\(\(doc as any\)\.documentation \?\? null, id\)/, "openProject restores with ownership");
  assert.match(src, /if \(documentationNeedsSave && current\?\.id === id\) markDirty\(\)/, "adoption/reset marks the opened project dirty");
  assert.match(src, /current\.documentation = docMod\.serializeDocumentation\(\);\s*\n\s*docMod\.stampDocumentationOwner\(current\.id\);/, "save stamps the owner");
});

t("revision sheetFingerprints round-trip (and absent stays absent)", () => {
  resetState();
  const rev = revisions.addRevisionRecord({
    description: "Issued", sheetIds: ["sheet-1"],
    sheetFingerprints: { "sheet-1": "fp-abc", "sheet-2": "fp-def" },
  });
  const snapshot = JSON.parse(JSON.stringify(doc.serializeDocumentation()));
  revisions.replaceAllRevisions([], []);
  const res = doc.restoreDocumentation(snapshot, "proj-fp");
  assert.deepStrictEqual(res.issues, []);
  assert.deepStrictEqual(revisions.listAllRevisions()[0].sheetFingerprints, { "sheet-1": "fp-abc", "sheet-2": "fp-def" });
  assert.strictEqual(revisions.listAllRevisions()[0].id, rev.id);
  const legacy = doc.normalizeRevisionRecord({ id: "r-old", sequence: 1 });
  assert.ok(!("sheetFingerprints" in legacy), "legacy record gains no fingerprints");
  const hostile = doc.normalizeRevisionRecord(JSON.parse('{"id":"r2","sequence":2,"sheetFingerprints":{"__proto__":"x","s1":"ok","s2":42}}'));
  assert.deepStrictEqual(hostile.sheetFingerprints, { s1: "ok" });
  assert.strictEqual({}.polluted, undefined);
});

t("VG underlay + per-category cut round-trip through templates and bindings", () => {
  resetState();
  const vg = createDefaultVg();
  vg.underlay = { levelId: "level-1", orientation: "lookUp" };
  vg.categoryOverrides.Walls = { visible: true, halftone: false, transparent: false, cut: "projection" };
  vg.categoryOverrides.Doors = { visible: false, halftone: true, transparent: false, cut: "cut" };
  const tmpl = templates.createTemplate({ name: "Underlay Tmpl", appliesTo: ["plan"], vg });
  templates.setViewLocalVg("view-1", vg);
  const snapshot = JSON.parse(JSON.stringify(doc.serializeDocumentation()));
  templates.restoreSnapshot({ templates: [], bindings: {} });
  const res = doc.restoreDocumentation(snapshot, "proj-vg");
  assert.deepStrictEqual(res.issues, []);
  const restored = templates.getTemplate(tmpl.id);
  assert.deepStrictEqual(restored.vg.underlay, { levelId: "level-1", orientation: "lookUp" });
  assert.strictEqual(restored.vg.categoryOverrides.Walls.cut, "projection");
  assert.strictEqual(restored.vg.categoryOverrides.Doors.cut, "cut");
  const local = templates.getViewBinding("view-1").localVg;
  assert.deepStrictEqual(local.underlay, { levelId: "level-1", orientation: "lookUp" });
  assert.strictEqual(local.categoryOverrides.Walls.cut, "projection");
});

t("empty views stay empty: boot reseeds only on true first boot", () => {
  resetState();
  views.restoreViews([]);
  assert.deepStrictEqual(views.listViews(), []);
  views.bootViewsStore(); // panel boot must not resurrect seeds
  assert.deepStrictEqual(views.listViews(), []);
  // Deleting the last view is also a real empty state.
  views.resetViewsToSeeds();
  for (const v of views.listViews()) views.deleteView(v.id);
  views.bootViewsStore();
  assert.deepStrictEqual(views.listViews(), []);
  // No persisted state at all: first boot seeds.
  mem.delete("obs.views.v1");
  views.bootViewsStore();
  assert.ok(views.listViews().length > 0, "first boot seeds");
});

t("every documentation store mutation marks the project dirty; selection does not", () => {
  resetState();
  sheets.bootSheetsStore();
  const marks = (label, fn) => {
    const before = dirtyEvents;
    fn();
    assert.ok(dirtyEvents > before, `${label} did not mark dirty`);
  };
  marks("views add", () => views.addView({ id: "dirty-view", kind: "plan", name: "D", scale: 100, discipline: "COORD", crop: null, createdAt: 1, updatedAt: 1 }));
  marks("views update", () => views.updateView("dirty-view", { name: "D2" }));
  marks("templates create", () => templates.createTemplate({ name: "Dirty Tmpl", appliesTo: ["plan"] }));
  marks("templates binding", () => templates.setViewTemplate("dirty-view", null));
  marks("revisions add", () => revisions.addRevisionRecord({ description: "dirty" }));
  marks("sheets create", () => sheets.createSheet({ number: "A-999", name: "Dirty" }));
  marks("schedules save", () => schedules.saveSchedule(doorSchedule("sch-dirty")));
  marks("schedules rename", () => schedules.renameSchedule("sch-dirty", "Renamed"));
  marks("schedule snapshot take", () => scheduleDiff.takeSnapshot(
    { definition: doorSchedule("sch-dirty"), rows: [], totals: {}, generatedAt: 1 }, "s"));
  annotations.addDimension({ id: "dim-1", viewId: "dirty-view" });
  marks("annotation delete", () => annotationStore.deleteAnnotation({ kind: "dimension", id: "dim-1", viewId: "dirty-view" }));
  const before = dirtyEvents;
  annotationStore.setSelection({ kind: "dimension", id: "dim-1", viewId: "dirty-view" });
  annotationStore.clearSelection();
  assert.strictEqual(dirtyEvents, before, "selection is not a document mutation");
  // No-op mutations do not dirty either.
  schedules.deleteSchedule("sch-missing");
  assert.strictEqual(dirtyEvents, before, "deleting a missing schedule is a no-op");
});

t("schedule store change notification fires for subscribers", () => {
  resetState();
  let seen = 0;
  const off = schedules.onSchedulesChange(() => { seen++; });
  schedules.saveSchedule(doorSchedule("sch-notify"));
  schedules.deleteSchedule("sch-notify");
  off();
  schedules.saveSchedule(doorSchedule("sch-notify-2"));
  assert.strictEqual(seen, 2);
});

console.log(`\n${n} tests passed`);
