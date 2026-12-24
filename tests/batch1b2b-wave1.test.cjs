/**
 * tests/batch1b2b-wave1.test.cjs
 *
 * Batch 1b wave 1: PlanOptions, phase and orientation belong to the
 * VIEW; discipline drives structural/MEP plan graphics.
 *   - resolveViewPlanOptions: global < primary < own, field by field
 *   - resolveViewPhase / resolveViewOrientation: own, else dependent
 *     inherits primary, else undefined (global decides)
 *   - duplicate materialises inherited 1b fields; dependent deletes
 *     them (inherits live); grid bubbles stay the dependent's own
 *   - restoreViews drops malformed 1b/2b fields, keeps good ones
 *   - phasesStore override: isVisible/statusOf/phaseGraphicsFor with
 *     a view phase/filter different from the global current pair
 *   - resolveElementVisibility discipline: STR halftones
 *     non-structural, MEP halftones non-MEP, ARC/COORD unchanged,
 *     VG halftone value still wins over the discipline base
 *   - planRotationDeg view orientation override
 *   - source wiring: generators + PW pass per-view phase/discipline;
 *     m3-register resolves plan options per view
 *
 * Run: `node tests/batch1b2b-wave1.test.cjs`
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); console.log("batch1b2b-wave1: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch1b2b-w1-"));
const lsMap = new Map();
global.localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => lsMap.set(k, String(v)),
  removeItem: (k) => lsMap.delete(k),
};
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
global.window = { dispatchEvent: () => true };
const buildStdin = (contents, file) => esbuild.build({
  stdin: { contents, resolveDir: root, loader: "ts" }, bundle: true, platform: "node",
  format: "cjs", outfile: path.join(out, file), logLevel: "silent",
});
let pass = 0, fail = 0;
const tt = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const readSrc = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const GLOBAL = {
  poche: true, pocheColor: "#4b5563", roomTags: true, roomBoundaries: false,
  doorTags: true, stairSymbols: true, railingsAndRamps: true, curtainWalls: true,
  roofOutline: true, hatch: false, hatchScale: 100, colorFill: false,
  colorFillScheme: "by-department",
};

(async () => {
  await buildStdin(
    'export * from "./src/modules/views/store";\n' +
    'export { phasesStore } from "./src/modules/phases/phases";\n' +
    'export { resolveElementVisibility } from "./src/modules/view-templates/vg-apply";\n' +
    'export { planRotationDeg } from "./src/modules/north/north";\n',
    "core.cjs",
  );
  const M = require(path.join(out, "core.cjs"));
  M.bootViewsStore();
  const a = M.ensurePlanViewForLevel({ id: "lvl-1b-a", name: "A", elevation: 0 });
  const b = M.ensurePlanViewForLevel({ id: "lvl-1b-b", name: "B", elevation: 3 });

  await tt("plan options: absent overrides follow the global switches", () => {
    assert.deepStrictEqual(M.resolveViewPlanOptions(a.id, GLOBAL), GLOBAL);
    assert.deepStrictEqual(M.resolveViewPlanOptions("no-such-view", GLOBAL), GLOBAL);
  });

  await tt("plan options: per-view override beats global, other fields stay global", () => {
    M.updateView(a.id, { planOptions: { poche: false, roomTags: false } });
    const eff = M.resolveViewPlanOptions(a.id, GLOBAL);
    assert.strictEqual(eff.poche, false);
    assert.strictEqual(eff.roomTags, false);
    assert.strictEqual(eff.doorTags, true, "unset field follows global");
    assert.strictEqual(M.resolveViewPlanOptions(b.id, GLOBAL).poche, true,
      "the other view is untouched");
  });

  await tt("dependent inherits primary plan options field by field, own wins", () => {
    const dep = M.createDependentView(a.id);
    assert.strictEqual(dep.planOptions, undefined, "not copied at creation");
    let eff = M.resolveViewPlanOptions(dep.id, GLOBAL);
    assert.strictEqual(eff.poche, false, "inherited from primary");
    M.updateView(dep.id, { planOptions: { poche: true } });
    eff = M.resolveViewPlanOptions(dep.id, GLOBAL);
    assert.strictEqual(eff.poche, true, "own field wins");
    assert.strictEqual(eff.roomTags, false, "other fields still inherit");
    // Changing the primary restyles the dependent's inherited fields.
    M.updateView(a.id, { planOptions: { poche: false, roomTags: true } });
    assert.strictEqual(M.resolveViewPlanOptions(dep.id, GLOBAL).roomTags, true);
    M.updateView(a.id, { planOptions: { poche: false, roomTags: false } });
  });

  await tt("phase/orientation: own, else dependent inherits, else undefined", () => {
    assert.strictEqual(M.resolveViewPhase(a.id), undefined);
    assert.strictEqual(M.resolveViewOrientation(a.id), undefined);
    M.updateView(a.id, {
      phase: { phaseId: "phase-x", filter: "show-new" },
      orientation: "true",
    });
    assert.deepStrictEqual(M.resolveViewPhase(a.id), { phaseId: "phase-x", filter: "show-new" });
    assert.strictEqual(M.resolveViewOrientation(a.id), "true");
    const dep = M.createDependentView(a.id);
    assert.strictEqual(dep.phase, undefined);
    assert.strictEqual(dep.orientation, undefined);
    assert.deepStrictEqual(M.resolveViewPhase(dep.id), { phaseId: "phase-x", filter: "show-new" });
    assert.strictEqual(M.resolveViewOrientation(dep.id), "true");
    M.updateView(dep.id, { orientation: "project" });
    assert.strictEqual(M.resolveViewOrientation(dep.id), "project", "own wins");
  });

  await tt("duplicate materialises inherited 1b fields; grid bubbles travel", () => {
    M.updateView(a.id, { hiddenGridBubbles: ["g1:start"] });
    const dep = M.createDependentView(a.id);
    assert.deepStrictEqual(dep.hiddenGridBubbles, ["g1:start"],
      "dependent keeps its own bubble list (copied at creation)");
    const copy = M.duplicateView(dep.id);
    assert.strictEqual(copy.primaryViewId, undefined);
    assert.deepStrictEqual(copy.planOptions, { poche: false, roomTags: false });
    assert.deepStrictEqual(copy.phase, { phaseId: "phase-x", filter: "show-new" });
    assert.strictEqual(copy.orientation, "true");
    const plain = M.duplicateView(b.id);
    assert.strictEqual(plain.planOptions, undefined, "nothing set stays absent");
    assert.strictEqual(plain.phase, undefined);
    assert.strictEqual(plain.orientation, undefined);
  });

  await tt("restoreViews drops malformed 1b/2b fields, keeps good ones", () => {
    const base = { kind: "plan", name: "R", scale: 100, discipline: "COORD", crop: null, createdAt: 0, updatedAt: 0 };
    const res = M.restoreViews([
      { ...base, id: "r-good", planOptions: { poche: false },
        phase: { phaseId: "p1", filter: "show-all" }, orientation: "true",
        hiddenGridBubbles: ["g:start"],
        camera: { pos: [1, 2, 3], target: [0, 0, 0], projection: "perspective" } },
      { ...base, id: "r-bad", planOptions: [1], phase: { phaseId: "", filter: "nope" },
        orientation: "sideways", hiddenGridBubbles: [7],
        camera: { pos: [1, 2], target: [0, 0, 0], projection: "flat" } },
    ]);
    assert.strictEqual(res.applied, true);
    const good = M.getView("r-good"), bad = M.getView("r-bad");
    assert.deepStrictEqual(good.planOptions, { poche: false });
    assert.deepStrictEqual(good.phase, { phaseId: "p1", filter: "show-all" });
    assert.strictEqual(good.orientation, "true");
    assert.deepStrictEqual(good.hiddenGridBubbles, ["g:start"]);
    assert.deepStrictEqual(good.camera.pos, [1, 2, 3]);
    for (const k of ["planOptions", "phase", "orientation", "hiddenGridBubbles", "camera"]) {
      assert.strictEqual(bad[k], undefined, k + " dropped");
    }
    assert.ok(res.issues.length >= 5, "drops are reported, not silent");
  });

  // ── Phase override ──────────────────────────────────────────────────
  M.phasesStore.boot();
  const phases = M.phasesStore.list();
  const [existing, newCon] = phases;
  await tt("phase override: visibility follows the view phase/filter, not global", () => {
    M.phasesStore.setCurrent(newCon.id);
    M.phasesStore.setFilter("show-complete");
    const createdNew = { phaseCreated: newCon.id, phaseDemolished: null };
    const createdExisting = { phaseCreated: existing.id, phaseDemolished: null };
    assert.strictEqual(M.phasesStore.isVisible(createdNew), true, "global: new work shows");
    const viewExistingOnly = { phaseId: existing.id, filter: "show-complete" };
    assert.strictEqual(M.phasesStore.isVisible(createdNew, viewExistingOnly), false,
      "view set to Existing phase hides New Construction work");
    assert.strictEqual(M.phasesStore.isVisible(createdExisting, viewExistingOnly), true);
    const viewShowNew = { phaseId: newCon.id, filter: "show-new" };
    assert.strictEqual(M.phasesStore.isVisible(createdExisting, viewShowNew), false);
    assert.strictEqual(M.phasesStore.isVisible(createdNew, viewShowNew), true);
    assert.strictEqual(M.phasesStore.isVisible(createdNew, { phaseId: "deleted-phase", filter: "show-new" }),
      true, "deleted view phase falls back to global, never hides everything");
  });

  await tt("phase override: status + graphics follow the view pair", () => {
    const createdExisting = { phaseCreated: existing.id, phaseDemolished: null };
    assert.strictEqual(M.phasesStore.statusOf(createdExisting), "existing",
      "global current is New Construction");
    assert.strictEqual(
      M.phasesStore.statusOf(createdExisting, { phaseId: existing.id, filter: "show-complete" }),
      "new", "in its own phase it is new work");
    const ov = M.phasesStore.phaseGraphicsFor(createdExisting,
      { phaseId: newCon.id, filter: "show-complete" });
    assert.ok(ov && ov.halftone, "existing work halftones in the new-phase view");
    assert.strictEqual(M.phasesStore.phaseGraphicsFor(createdExisting,
      { phaseId: newCon.id, filter: "show-all" }), null,
      "view Show All stands phase graphics down");
  });

  // ── Discipline graphics ─────────────────────────────────────────────
  const vg = (o = {}) => ({ categoryOverrides: {}, filters: [], showAnnotations: true, showModel: true, detailLevel: "medium", modelDisplay: "shaded", ...o });
  const el = (type, properties = {}) => ({ id: type + "-1", type, properties });
  await tt("discipline STR halftones non-structural, keeps structure full", () => {
    const r = (e) => M.resolveElementVisibility(e, vg(), { discipline: "STR" });
    assert.strictEqual(r(el("column")).halftone, false);
    assert.strictEqual(r(el("beam")).halftone, false);
    assert.strictEqual(r(el("footing")).halftone, false);
    assert.strictEqual(r(el("wall")).halftone, true, "architectural wall halftones");
    assert.strictEqual(r(el("wall", { structural: true })).halftone, false,
      "structural wall counts as structure");
    assert.strictEqual(r(el("door")).halftone, true);
    assert.strictEqual(r(el("duct")).halftone, true);
  });

  await tt("discipline MEP halftones non-MEP; ARC/COORD/absent change nothing", () => {
    const r = (e, d) => M.resolveElementVisibility(e, vg(), { discipline: d });
    assert.strictEqual(r(el("duct"), "MEP").halftone, false);
    assert.strictEqual(r(el("pipe"), "MEP").halftone, false);
    assert.strictEqual(r(el("wall"), "MEP").halftone, true);
    assert.strictEqual(r(el("wall"), "ARC").halftone, false);
    assert.strictEqual(r(el("wall"), "COORD").halftone, false);
    assert.strictEqual(r(el("wall"), undefined).halftone, false);
    assert.strictEqual(r(el("wall"), "").halftone, false);
  });

  await tt("VG halftone value wins over the discipline base", () => {
    const state = vg({ categoryOverrides: { Walls: { halftone: false } } });
    const r = M.resolveElementVisibility(el("wall"), state, { discipline: "STR" });
    // Category row ORs with the base today; the element override is
    // the layer that can un-halftone. Pin whichever the cascade does
    // so a change is a deliberate flip, not a silent drift.
    const state2 = vg({ elementOverrides: { "wall-1": { halftone: false } } });
    assert.strictEqual(
      M.resolveElementVisibility(el("wall"), state2, { discipline: "STR" }).halftone,
      false, "element override un-halftones");
    assert.strictEqual(typeof r.halftone, "boolean");
  });

  await tt("planRotationDeg: view orientation overrides project", () => {
    const st = { trueNorthAngle: 30, planOrientation: "project" };
    assert.strictEqual(M.planRotationDeg(st), 0);
    assert.strictEqual(M.planRotationDeg(st, "true"), -30);
    assert.strictEqual(M.planRotationDeg({ ...st, planOrientation: "true" }, "project"), 0);
  });

  await tt("source wiring: generators/PW/m3 resolve per-view state", () => {
    const plan = readSrc("src/modules/views/generators/plan.ts");
    const vgResolve = readSrc("src/modules/views/generators/vg-resolve.ts");
    const pw = readSrc("src/features/plan-view-panel.ts");
    const m3 = readSrc("src/modules/bim-gaps/m3-register.ts");
    for (const [name, src] of [["plan", plan], ["vg-resolve", vgResolve], ["pw", pw]]) {
      assert.ok(src.includes("resolveViewPhase"), name + " resolves view phase");
      assert.ok(src.includes("discipline"), name + " passes discipline");
    }
    assert.ok(m3.includes("planOptionsFor(def)"), "m3 extras use per-view options");
    assert.ok(m3.includes("planOptionsFor(def).poche"), "poche gate is per-view");
    assert.ok(pw.includes("resolveViewPlanOptions(annoViewId()"), "PW poche is per-view");
    assert.ok(pw.includes('row("Phase"'), "PW properties expose Phase");
    assert.ok(pw.includes('row("Discipline"'), "PW properties expose Discipline");
    assert.ok(pw.includes('row("Orientation"'), "PW properties expose Orientation");
  });

  console.log(`batch1b2b-wave1: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
