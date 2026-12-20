/**
 * Module stores (model groups, scope boxes, view filters, keynotes) travel with
 * the project: serialize -> reset -> restore returns identical state, malformed
 * input is skipped, and a document without a key resets the module.
 * Compiles the real sources with tsc and runs them.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-modstate-"));
execSync(
  `npx tsc src/modules/projects/module-state-providers.ts --outDir ${out} --module commonjs --target es2020 --lib es2020,dom ` +
    `--skipLibCheck --ignoreDeprecations 5.0 --noCheck --rootDir src`,
  { cwd: root, stdio: "pipe" },
);
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"));
global.localStorage = { _m: new Map(), getItem(k) { return this._m.has(k) ? this._m.get(k) : null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); } };
const events = [];
global.window = { dispatchEvent: (e) => events.push(e.type) };
global.CustomEvent = class { constructor(t) { this.type = t; } };
const base = path.join(out, "modules");
const ms = require(path.join(base, "projects/module-state.js"));
require(path.join(base, "projects/module-state-providers.js")).registerProjectModuleStates();
const groups = require(path.join(base, "model-groups/types.js"));
const sb = require(path.join(base, "scope-box/scope-box.js"));
const vf = require(path.join(base, "view-filters/view-filters.js"));
const kn = require(path.join(base, "keynotes/types.js"));

let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log("  PASS " + name); };

t("edits flag the project dirty through the change event", () => {
  events.length = 0;
  groups.createGroup("Core", ["a", "b"]);
  sb.createScopeBox({ name: "Wing A", appliedToViews: ["v1"] });
  const f = vf.createViewFilter({ name: "Fire walls" });
  vf.addFilterToView("v1", f.id);
  kn.loadKeynoteFile("05 10 00.A\tSteel beam\n");
  kn.assignKeynote({ elementId: "e1", viewId: null, code: "05 10 00.A", offsetMm: [10, 20], leader: true });
  // Wave 4: creating a named filter also broadcasts obs:vg-changed
  // so views applying it repaint; every edit still flags dirty.
  assert.ok(events.filter((e) => e === ms.MODULE_STATE_CHANGED_EVENT).length >= 5);
  assert.ok(events.every((e) => e === ms.MODULE_STATE_CHANGED_EVENT || e === "obs:vg-changed"));
});

let snap;
t("serialize captures every module that has data", () => {
  snap = JSON.parse(JSON.stringify(ms.serializeModuleState()));
  // Batch 4 Wave 3: the material library always serializes (seeded
  // defaults included) so material graphics travel with the document;
  // fillPatterns stays absent while no user pattern exists.
  assert.deepStrictEqual(Object.keys(snap).sort(), ["keynotes", "materials", "modelGroups", "phases", "refPlanes", "scopeBoxes", "viewFilters"]);
});

t("reset empties every store, restore brings identical state back", () => {
  ms.restoreModuleState(null);
  assert.strictEqual(groups.listGroups().length, 0);
  assert.strictEqual(sb.listScopeBoxes().length, 0);
  assert.strictEqual(vf.listViewFilters().length, 0);
  assert.strictEqual(kn.listKeynotes().length, 0);
  const r = ms.restoreModuleState(snap);
  assert.deepStrictEqual(r.issues, []);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ms.serializeModuleState())), snap);
  assert.deepStrictEqual(vf.getViewBinding("v1").filterIds, [snap.viewFilters.filters[0].id]);
});

t("ids keep counting after restore (no collisions with restored ids)", () => {
  const g = groups.createGroup("Second", []);
  assert.notStrictEqual(g.id, snap.modelGroups[0].id);
  const b = sb.createScopeBox({});
  assert.notStrictEqual(b.id, snap.scopeBoxes[0].id);
});

t("malformed entries are skipped, never thrown", () => {
  const r = ms.restoreModuleState({
    modelGroups: [null, 5, { id: 1 }, { id: "group-9", name: "ok", elementIds: ["x"] }],
    scopeBoxes: [{ id: "sb-1" }, "x"],
    viewFilters: { filters: [{ id: "vf-1" }], bindings: [{ viewId: "v", filterIds: ["nope"] }] },
    keynotes: { keynotes: [{ code: 5 }], assignments: [{ elementId: "e" }] },
  });
  assert.deepStrictEqual(r.issues, []);
  assert.deepStrictEqual(groups.listGroups().map((g) => g.id), ["group-9"]);
  assert.strictEqual(sb.listScopeBoxes().length, 0);
  assert.strictEqual(kn.getAssignments(null).length, 0);
});

t("design options, phases and reference planes round-trip and reset to defaults", () => {
  const { designOptionsStore: dos } = require(path.join(base, "design-options/design-options.js"));
  const { phasesStore: ps } = require(path.join(base, "phases/phases.js"));
  const { refPlanesStore: rps } = require(path.join(base, "ref-planes/ref-planes.js"));
  ms.restoreModuleState(null);
  assert.strictEqual(dos.listSets().length, 0);
  assert.deepStrictEqual(ps.list().map((p) => p.name), ["Existing", "New Construction"]);
  assert.strictEqual(rps.exportState().planes.length, 3);
  events.length = 0;
  const set = dos.createSet("Facade");
  dos.addOption(set.id, "Option B");
  ps.create("Demolition");
  assert.ok(events.length >= 3);
  const snap2 = JSON.parse(JSON.stringify(ms.serializeModuleState()));
  assert.ok(snap2.designOptions && snap2.phases && snap2.refPlanes);
  ms.restoreModuleState(null);
  assert.strictEqual(dos.listSets().length, 0);
  assert.strictEqual(ps.list().length, 2);
  events.length = 0;
  ms.restoreModuleState(snap2);
  assert.strictEqual(events.length, 0, "restore must not flag the project dirty");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ms.serializeModuleState())), snap2);
  assert.strictEqual(dos.listSets()[0].options.length, 2);
  assert.ok(ps.list().some((p) => p.name === "Demolition"));
});


t("worksets round-trip (ids, elements, owner, visibility) and do not flag dirty on restore", () => {
  const w = require(path.join(base, "worksets/worksets.js"));
  ms.restoreModuleState(null);
  assert.strictEqual(w.listWorksets().length, 0);
  events.length = 0;
  const a = w.createWorkset("Structure");
  w.assignToWorkset(101, a.id);
  w.assignToWorkset(102, a.id);
  w.setVisibility(a.id, "u1", false);
  assert.ok(events.length >= 4);
  const snap3 = JSON.parse(JSON.stringify(ms.serializeModuleState()));
  assert.ok(snap3.worksets);
  ms.restoreModuleState(null);
  assert.strictEqual(w.listWorksets().length, 0);
  events.length = 0;
  ms.restoreModuleState(snap3);
  assert.strictEqual(events.length, 0);
  assert.strictEqual(w.getWorksetForElement(102).name, "Structure");
  assert.strictEqual(w.isVisible(a.id, "u1"), false);
  assert.strictEqual(w.createWorkset("Next").id, "ws-2");
});

t("view crop regions round-trip and restore does not flag dirty", () => {
  const c = require(path.join(base, "../features/crop-region.js"));
  ms.restoreModuleState(null);
  assert.strictEqual(c.exportCropState(), undefined);
  events.length = 0;
  c.setCropRegion("v-plan-1", { minX: 1, minY: 2, maxX: 30, maxY: 40, enabled: true });
  assert.ok(events.includes(ms.MODULE_STATE_CHANGED_EVENT));
  const snap4 = JSON.parse(JSON.stringify(ms.serializeModuleState()));
  assert.strictEqual(snap4.cropRegions.length, 1);
  ms.restoreModuleState(null);
  assert.strictEqual(c.exportCropState(), undefined);
  events.length = 0;
  ms.restoreModuleState(snap4);
  assert.ok(!events.includes(ms.MODULE_STATE_CHANGED_EVENT));
  const r = c.getCropRegion("v-plan-1");
  assert.deepStrictEqual([r.minX, r.maxY, r.enabled, r.custom], [1, 40, true, true]);
});

t("type defaults are registered for project save and flag changes (source contract)", () => {
  const src = fs.readFileSync(path.join(root, "src/features/authoring.ts"), "utf8");
  assert.ok(/registerModuleState\("typeDefaults",\s*\{[^}]*exportTypeDefaultsState[^}]*importTypeDefaultsState/s.test(src));
  const set = src.slice(src.indexOf("export function setTypeDefault("), src.indexOf("export function getPaletteTarget"));
  assert.ok(set.includes("notifyModuleStateChanged()"));
  const reset = src.slice(src.indexOf("export function resetTypeDefaults("));
  assert.ok(reset.slice(0, 400).includes("notifyModuleStateChanged()"));
  assert.ok(src.includes("function makeFactoryTypeDefaults"));
});

console.log(`\n${pass} passed, 0 failed`);
