/**
 * Batch 1b/2b Wave 2 — legacy template deletion, saved 3D camera
 * views in the project document, per-project units persistence.
 *
 * Behavioural on the pure cores (camera-views migration planning,
 * units-config validation/resolution), the real view store
 * (serializeViews/restoreViews round-trip), the real units service
 * (project-bound vs localStorage default) and the project schema
 * (unitsConfig validation on load). Source-pattern assertions —
 * labelled as such — pin the UI/project-lifecycle wiring that
 * cannot run headless (Project Browser, Views panel, projects.ts
 * open/create/save).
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
      (e) => { fail++; console.log("  FAIL " + n + ": " + e.message); },
    );
    pass++; console.log("  PASS " + n);
  } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
};

// Browser shims BEFORE the bundle loads (stores read localStorage,
// module-state dispatches on window, units/i18n touch document).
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
globalThis.window = new EventTarget();
globalThis.document = {
  documentElement: { lang: "en", dir: "ltr", setAttribute() {} },
};

async function main() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch1b2b-wave2-"));
  const entry = `
    export * as cameraViews from "./src/modules/views/camera-views";
    export * as viewsStore from "./src/modules/views/store";
    export * as unitsMod from "./src/core/units";
    export * as unitsConfig from "./src/core/units-config";
    export * as schema from "./src/modules/projects/project-schema";
    export * as tree from "./src/features/project-browser-tree";
    export * as menu from "./src/features/project-browser-menu";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
  });
  const B = require(path.join(out, "bundle.cjs"));
  const CV = B.cameraViews, VS = B.viewsStore, UC = B.unitsConfig;
  const { units, applyProjectUnitFamily } = B.unitsMod;

  // ── (5) Legacy template system deleted ──────────────────────────
  t("legacy: src/modules/view-templates/index.ts is gone", () => {
    assert.strictEqual(
      fs.existsSync(path.join(ROOT, "src/modules/view-templates/index.ts")), false,
    );
    // The seeded store that replaced it is untouched.
    assert.strictEqual(
      fs.existsSync(path.join(ROOT, "src/modules/view-templates/view-templates-store.ts")), true,
    );
  });

  t("legacy: no importer of the deleted service remains (grep guard)", () => {
    const hits = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|cjs|js|mjs)$/.test(e.name)) {
          const rel = path.relative(ROOT, p);
          // This test names the deleted symbols; feature-maturity.ts
          // carries the historical note (coordinator-owned file).
          if (rel === "tests/batch1b2b-wave2.test.cjs") continue;
          if (rel === "src/features/feature-maturity.ts") continue;
          const src = fs.readFileSync(p, "utf8");
          if (/getViewTemplatesService|ViewTemplatesService/.test(src)) hits.push(rel);
          if (/from\s+["'][^"']*modules\/view-templates["']/.test(src)) hits.push(rel + " (bare import)");
          if (/import\(\s*["'][^"']*modules\/view-templates["']\s*\)/.test(src)) hits.push(rel + " (bare dynamic import)");
        }
      }
    };
    for (const d of ["src", "tests", "scripts"]) walk(path.join(ROOT, d));
    assert.deepStrictEqual(hits, []);
  });

  t("legacy: boot wiring and boot log no longer mention it (source-pattern)", () => {
    const boot = read("src/critical-gaps-boot-strength.ts");
    assert.ok(!boot.includes("strength:view-templates"));
    assert.ok(!boot.includes("ViewTemplates"));
    assert.ok(!boot.includes("txnBox.views"));
  });

  // ── (6) Saved 3D camera views ───────────────────────────────────
  const camera = {
    pos: [10, 8, 12], target: [0, 1.5, 0], up: [0, 1, 0],
    projection: "perspective", fov: 55,
  };

  t("camera: validateCameraConfig normalizes and rejects malformed", () => {
    assert.deepStrictEqual(CV.validateCameraConfig(camera), camera);
    assert.strictEqual(CV.validateCameraConfig({ ...camera, pos: [1, 2] }), null);
    assert.strictEqual(CV.validateCameraConfig({ ...camera, pos: [1, NaN, 2] }), null);
    assert.strictEqual(CV.validateCameraConfig({ ...camera, projection: "iso" }), null);
    assert.strictEqual(CV.validateCameraConfig(null), null);
    // Malformed optionals drop, the camera itself stands.
    const dropped = CV.validateCameraConfig({
      pos: [1, 2, 3], target: [0, 0, 0], projection: "orthographic",
      up: "north", orthoZoom: -4, fov: 999,
    });
    assert.deepStrictEqual(dropped, {
      pos: [1, 2, 3], target: [0, 0, 0], projection: "orthographic",
    });
  });

  t("camera: create → serializeViews → restoreViews round-trip keeps the camera", () => {
    VS.restoreViews([]);
    const def = VS.addView(CV.cameraViewDef("Lobby View", camera, { id: "cam-1", now: 1000 }));
    assert.strictEqual(def.kind, "3d");
    assert.strictEqual(def.discipline, "", "unassigned, not invented");
    const ortho = VS.addView(CV.cameraViewDef("Roof Ortho", {
      pos: [0, 40, 0], target: [0, 0, 0], projection: "orthographic", orthoZoom: 2.5,
    }, { id: "cam-2", now: 2000 }));
    assert.strictEqual(ortho.camera.orthoZoom, 2.5);

    // Through the project-document form (JSON) into a wiped store.
    const snapshot = JSON.parse(JSON.stringify(VS.serializeViews()));
    VS.restoreViews([]);
    assert.strictEqual(VS.listViews().length, 0);
    const res = VS.restoreViews(snapshot);
    assert.strictEqual(res.applied, true);
    assert.deepStrictEqual(res.issues, []);
    assert.deepStrictEqual(VS.getView("cam-1").camera, camera);
    assert.strictEqual(VS.getView("cam-2").camera.orthoZoom, 2.5);
    assert.deepStrictEqual(
      CV.cameraViewAsSavedView(VS.getView("cam-1")),
      { id: "cam-1", name: "Lobby View", pos: camera.pos, target: camera.target,
        projection: "perspective", createdAt: 1000 },
    );
  });

  t("camera: update camera writes through updateView and serializes", () => {
    const moved = { pos: [-5, 3, 9], target: [1, 1, 1], projection: "perspective", fov: 40 };
    VS.updateView("cam-1", { camera: moved });
    const snapshot = JSON.parse(JSON.stringify(VS.serializeViews()));
    VS.restoreViews([]);
    VS.restoreViews(snapshot);
    assert.deepStrictEqual(VS.getView("cam-1").camera, moved);
  });

  const legacy = [
    { id: "aaa", name: "Atrium", pos: [5, 5, 5], target: [0, 0, 0],
      projection: "perspective", createdAt: 3000 },
    { id: "bbb", name: "Atrium", pos: [6, 6, 6], target: [0, 0, 0],
      projection: "orthographic", orthoZoom: 1.25, createdAt: 2000 },
    { id: "bad", name: "Broken", pos: [1, 2], target: [0, 0, 0],
      projection: "perspective", createdAt: 1000 },
  ];

  t("migration: plan imports valid legacy views, uniquifies names, reports invalid", () => {
    const plan = CV.planSavedViewMigration(legacy, [], []);
    assert.strictEqual(plan.toAdd.length, 2);
    assert.deepStrictEqual(plan.invalid, ["bad"]);
    assert.strictEqual(plan.toAdd[0].id, "view-3d-aaa");
    assert.strictEqual(plan.toAdd[0].kind, "3d");
    assert.strictEqual(plan.toAdd[0].name, "Atrium");
    assert.strictEqual(plan.toAdd[1].name, "Atrium 2", "duplicate legacy names uniquified");
    assert.strictEqual(plan.toAdd[1].camera.orthoZoom, 1.25);
    assert.strictEqual(plan.toAdd[0].createdAt, 3000, "legacy creation time preserved");
  });

  t("migration: idempotent with marker, without marker, and after delete", () => {
    const first = CV.planSavedViewMigration(legacy, [], []);
    const existing = first.toAdd;
    // Marker recorded: nothing re-imports.
    const withMarker = CV.planSavedViewMigration(legacy, existing, ["aaa", "bbb"]);
    assert.strictEqual(withMarker.toAdd.length, 0);
    assert.deepStrictEqual(withMarker.alreadyMigrated.sort(), ["aaa", "bbb"]);
    // Marker lost: deterministic ids already in the store stop duplicates.
    const noMarker = CV.planSavedViewMigration(legacy, existing, []);
    assert.strictEqual(noMarker.toAdd.length, 0);
    assert.deepStrictEqual(noMarker.alreadyMigrated.sort(), ["aaa", "bbb"]);
    // Migrated view deleted by the user + marker kept: stays deleted.
    const afterDelete = CV.planSavedViewMigration(legacy, [], ["aaa", "bbb"]);
    assert.strictEqual(afterDelete.toAdd.length, 0);
  });

  t("migration: deterministic id taken by an unrelated view is suffixed", () => {
    const clash = [{
      id: "view-3d-aaa", kind: "plan", name: "Plan", scale: 100,
      discipline: "COORD", crop: null, createdAt: 1, updatedAt: 1,
    }];
    const plan = CV.planSavedViewMigration([legacy[0]], clash, []);
    assert.strictEqual(plan.toAdd.length, 1);
    assert.strictEqual(plan.toAdd[0].id, "view-3d-aaa-2");
  });

  t("browser: 3D Views group is creatable, detail still is not", () => {
    assert.deepStrictEqual([...B.tree.NON_CREATABLE_VIEW_KINDS], ["detail"]);
    const group = (id, label) => ({ id, kind: "view-group", label, icon: "", meta: { groupKey: "kind:" + id.replace("views-", "") } });
    const ids = (items) => (items || []).map((i) => i.id);
    assert.ok(ids(B.menu.menuItemsForNode(group("views-3d", "3D Views"))).includes("new-view"));
    assert.ok(!ids(B.menu.menuItemsForNode(group("views-detail", "Detail Views"))).includes("new-view"));
  });

  t("browser: 3D view menu has Update Camera, no detailing/dependent duplicate", () => {
    const node3d = { id: "viewdef-cam-1", kind: "view-def", label: "Lobby", icon: "",
      meta: { viewId: "cam-1", viewKind: "3d" } };
    const ids = B.menu.menuItemsForNode(node3d).map((i) => i.id);
    assert.ok(ids.includes("update-camera"));
    assert.ok(ids.includes("duplicate"));
    assert.ok(!ids.includes("duplicate-detailing"));
    assert.ok(!ids.includes("duplicate-dependent"));
    const nodePlan = { id: "viewdef-p1", kind: "view-def", label: "Plan", icon: "",
      meta: { viewId: "p1", viewKind: "plan" } };
    const planIds = B.menu.menuItemsForNode(nodePlan).map((i) => i.id);
    assert.ok(planIds.includes("duplicate-dependent"));
    assert.ok(!planIds.includes("update-camera"));
  });

  t("wiring: saved-views delegates to ViewDefs and migrates once (source-pattern)", () => {
    const src = read("src/features/saved-views.ts");
    assert.match(src, /addView\(cameraViewDef\(uniqueViewName\(autoName\), camera\)\)/);
    assert.match(src, /planSavedViewMigration\(legacy, listViews\(\), marker\)/);
    assert.match(src, /obs\.saved-views\.migrated\./);
    assert.match(src, /PROJECT_DATA_MIGRATED_EVENT/);
    assert.match(src, /readDocumentationOwner\(\) !== project\.id/);
    assert.match(src, /if \(migrating\) return null;/, "reentrancy guard");
    // The legacy localStorage copy is kept, never removed by migration.
    assert.ok(!/removeItem\(storageKey\(\)\)/.test(src));
    assert.match(src, /export function updateCameraView/);
    assert.match(src, /export function openCameraView/);
  });

  t("wiring: browser + views panel create/open 3D views honestly (source-pattern)", () => {
    const browser = read("src/features/project-browser.ts");
    assert.match(browser, /openCameraView\(viewId\)/);
    assert.match(browser, /kind === "3d"[\s\S]{0,400}saveCurrentView\(name\)/);
    assert.match(browser, /case "update-camera"/);
    const panel = read("src/features/views-panel.ts");
    assert.match(panel, /"3d", "drafting", "legend"/);
    assert.match(panel, /3D view \(from current camera\)/);
    assert.match(panel, /camera-view-placeholder/);
    assert.match(panel, /Open in 3D \(restore camera\)/);
    assert.match(panel, /Update camera/);
  });

  t("wiring: sheet placement stays an honest placeholder (source-pattern)", () => {
    const core = read("src/modules/sheets/sheet-render-core.ts");
    assert.match(core, /3D camera view \(no sheet rendering yet\)/);
    const sheets = read("src/features/sheets-2d-panel.ts");
    assert.match(sheets, /camera view, prints as empty placeholder/);
  });

  // ── (7) Units persistence per project ───────────────────────────
  const detailedImperial = {
    system: "imperial-ft",
    config: { length: "ft-in", area: "ft2", volume: "ft3", mass: "lb", angle: "deg", temperature: "F" },
  };
  const currentMetricCm = {
    system: "metric-cm",
    config: { length: "cm", area: "m2", volume: "m3", mass: "kg", angle: "deg", temperature: "C" },
  };

  t("units: validateProjectUnitsConfig accepts, fills missing, rejects unknown", () => {
    assert.deepStrictEqual(UC.validateProjectUnitsConfig(detailedImperial), detailedImperial);
    const filled = UC.validateProjectUnitsConfig({ system: "metric-mm", config: { length: "ft" } });
    assert.strictEqual(filled.config.length, "ft");
    assert.strictEqual(filled.config.area, "m2", "missing kind filled from preset");
    assert.strictEqual(UC.validateProjectUnitsConfig({ system: "roman", config: {} }), null);
    assert.strictEqual(
      UC.validateProjectUnitsConfig({ system: "metric-m", config: { length: "cubits" } }), null,
      "present-but-unknown unit rejects the whole config",
    );
    assert.strictEqual(UC.validateProjectUnitsConfig("imperial"), null);
    assert.strictEqual(UC.validateProjectUnitsConfig(null), null);
  });

  t("units: resolve — detailed wins, coarse mismatch needs save", () => {
    const r = UC.resolveProjectUnits(
      { units: "metric", unitsConfig: detailedImperial }, currentMetricCm,
    );
    assert.strictEqual(r.source, "detailed");
    assert.deepStrictEqual(r.config, detailedImperial);
    assert.strictEqual(r.needsSave, true, "coarse label repaired to detailed family");
    const ok = UC.resolveProjectUnits(
      { units: "imperial", unitsConfig: detailedImperial }, currentMetricCm,
    );
    assert.strictEqual(ok.needsSave, false);
  });

  t("units: resolve — legacy coarse fallback preserves same-family display", () => {
    const imp = UC.resolveProjectUnits({ units: "imperial" }, currentMetricCm);
    assert.strictEqual(imp.source, "legacy-coarse");
    assert.strictEqual(imp.config.system, "imperial-ft");
    assert.strictEqual(imp.config.config.length, "ft-in");
    assert.strictEqual(imp.needsSave, true);
    const met = UC.resolveProjectUnits({ units: "metric" }, currentMetricCm);
    assert.deepStrictEqual(met.config, currentMetricCm, "metric-cm region profile preserved");
    const back = UC.resolveProjectUnits({ units: "metric" }, detailedImperial);
    assert.strictEqual(back.config.system, "metric-m");
    assert.strictEqual(back.config.config.length, "m");
    const none = UC.resolveProjectUnits({}, currentMetricCm);
    assert.strictEqual(none.source, "current-display");
    assert.deepStrictEqual(none.config, currentMetricCm);
    const invalid = UC.resolveProjectUnits(
      { units: "imperial", unitsConfig: { system: "roman" } }, currentMetricCm,
    );
    assert.strictEqual(invalid.source, "legacy-coarse", "invalid detailed falls back, never guessed");
  });

  t("units: schema validates unitsConfig + coarse family on load", () => {
    const base = { id: "p1", name: "P", createdAt: 1, updatedAt: 2, elements: [], models: [] };
    const good = B.schema.normalizeProjectDoc({
      ...base, units: "imperial", unitsConfig: detailedImperial,
    });
    assert.strictEqual(good.ok, true);
    assert.deepStrictEqual(good.doc.unitsConfig, detailedImperial);
    assert.deepStrictEqual(good.issues, []);
    const bad = B.schema.normalizeProjectDoc({
      ...base, units: "roman", unitsConfig: { system: "metric-m", config: { length: "cubits" } },
    });
    assert.strictEqual(bad.ok, true);
    assert.strictEqual(bad.doc.units, undefined);
    assert.strictEqual(bad.doc.unitsConfig, undefined);
    assert.strictEqual(bad.issues.length, 2, "both drops reported");
    const doc = { ...base, unitsConfig: { system: "nope" } };
    const repairs = B.schema.repairProjectDocInPlace(doc);
    assert.strictEqual(doc.unitsConfig, undefined);
    assert.ok(repairs.some((r) => r.includes("unitsConfig")));
  });

  t("units: project round-trip — doc JSON → normalize → resolve → apply → snapshot", () => {
    const stored = JSON.parse(JSON.stringify({
      id: "p2", name: "Tower", createdAt: 1, updatedAt: 2,
      elements: [], models: [], units: "imperial", unitsConfig: detailedImperial,
    }));
    const normalized = B.schema.normalizeProjectDoc(stored);
    assert.strictEqual(normalized.ok, true);
    units.setProjectBound(false);
    units.setSystem("metric-m");
    const resolved = UC.resolveProjectUnits(normalized.doc, units.snapshotProjectUnits());
    units.applyProjectUnitsConfig(resolved.config);
    assert.deepStrictEqual(units.snapshotProjectUnits(), detailedImperial);
    assert.strictEqual(units.getConfig().length, "ft-in");
    units.setProjectBound(false);
  });

  t("units: project-bound changes never rewrite the localStorage default", () => {
    // No-project default: metric-cm in localStorage.
    units.setProjectBound(false);
    mem.set("obs.units.system", "metric-cm");
    mem.set("obs.units.config", JSON.stringify(currentMetricCm.config));
    units.restoreLocalDefault();
    assert.strictEqual(units.getSystem(), "metric-cm");

    // Open an imperial project: display switches, default untouched.
    units.applyProjectUnitsConfig(detailedImperial);
    assert.strictEqual(units.isProjectBound(), true);
    assert.strictEqual(units.getConfig().length, "ft-in");
    assert.strictEqual(mem.get("obs.units.system"), "metric-cm");

    // Change units while the project is open: still no local write.
    units.setLengthUnit("ft");
    units.setSystem("imperial-in");
    assert.strictEqual(mem.get("obs.units.system"), "metric-cm");
    assert.strictEqual(JSON.parse(mem.get("obs.units.config")).length, "cm");

    // Project goes away: the default comes back.
    units.setProjectBound(false);
    assert.strictEqual(units.getSystem(), "metric-cm");
    assert.strictEqual(units.getConfig().length, "cm");
  });

  t("units: applyProjectUnitFamily unbound persists as the default", () => {
    units.setProjectBound(false);
    units.setSystem("metric-m");
    applyProjectUnitFamily("imperial");
    assert.strictEqual(units.getConfig().length, "ft-in");
    assert.strictEqual(units.isProjectBound(), false);
    assert.strictEqual(mem.get("obs.units.system"), "imperial-ft");
    applyProjectUnitFamily("metric");
    assert.strictEqual(units.getConfig().length, "m");
    // Same-family no-op preserves metric-cm (existing contract).
    units.setSystem("metric-cm");
    applyProjectUnitFamily("metric");
    assert.strictEqual(units.getConfig().length, "cm");
  });

  t("wiring: projects.ts applies on open/create/adopt, records on change (source-pattern)", () => {
    const src = read("src/modules/projects/projects.ts");
    // Open path, inside hydration, with the needsSave carry-over.
    assert.match(src, /unitsNeedsSave = applyProjectUnits\(doc\)/);
    assert.match(src, /documentationNeedsSave\s*\|\| \(\(unitsNeedsSave/);
    // Create + adopt.
    assert.match(src, /applyProjectUnits\(current\);/);
    assert.match(src, /unitsConfig: units\.snapshotProjectUnits\(\),/);
    assert.match(src, /units\.setProjectBound\(true\);/);
    // Change listener: writes the document, suppressed in transition/quarantine.
    assert.match(src, /units\.onChange\(\(\) => \{\s*\n\s*if \(!current \|\| transitioning\) return;/);
    assert.match(src, /current\.unitsConfig = units\.snapshotProjectUnits\(\);/);
    // Save snapshot + delete unbinds back to the default.
    assert.match(src, /current\.units = unitFamilyOf\(current\.unitsConfig\.config\);/);
    assert.match(src, /units\.setProjectBound\(false\);/);
    // Migration dirty plumbing.
    assert.match(src, /PROJECT_DATA_MIGRATED_EVENT/);
    assert.match(src, /pendingMigratedProjectId/);
  });

  t("wiring: ProjectDoc carries unitsConfig; dialog shows it (source-pattern)", () => {
    assert.match(read("src/modules/projects/types.ts"), /unitsConfig\?: ProjectUnitsConfig;/);
    assert.match(read("src/features/project-info.ts"), /Display units \(saved with project\)/);
  });

  console.log(`\nbatch1b2b-wave2: ${pass} passed, ${fail} failed`);
  try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* */ }
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
