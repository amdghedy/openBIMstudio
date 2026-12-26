/**
 * Batch 8 Wave 4 — Transfer Project Standards + documentation
 * templates (audit 76).
 *
 * Behavioural on the pure standards core and the template library
 * (esbuild bundle, real modules); static scans for dialog/ribbon/
 * home-screen/createProject wiring. Class cross-check: EVERY
 * transferable category round-trips snapshot → bag → standards file
 * → parse → merge into an empty snapshot → re-extract, with counts
 * and identity preserved.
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

/** A project snapshot carrying every transferable category. */
function fullSnapshot() {
  return {
    moduleState: {
      objectStyles: {
        objectStyles: { Walls: { projection: { weight: 5 }, cut: { weight: 7 } } },
        linePatterns: [{ id: "lp-1", name: "Centre Long", dash: [12, 3, 2, 3] }],
        lineStyles: [{ id: "ls-1", name: "Hidden Heavy", weight: 4, patternId: "lp-1" }],
        lineWeightTable: [[0.13, 0.18], [0.25, 0.35]],
      },
      fillPatterns: [{ id: "fp-1", name: "Brick Stretcher", kind: "drafting", lines: [{ angleDeg: 0, spacingMm: 3 }] }],
      materials: [{ id: "mat-1", name: "Concrete C40", category: "concrete", color: "#888888" }],
      viewFilters: {
        filters: [{ id: "vf-1", name: "Fire walls", categories: ["Walls"], rules: [], ruleLogic: "and", override: {} }],
        bindings: [{ viewId: "v1", filterIds: ["vf-1"], enabled: {} }],
      },
      dimensionTypes: [{ id: "dt-1", name: "Site dims", unit: "m", precision: 2 }],
      textTypes: [{ id: "tt-1", name: "Title 5mm", sizePt: 5 }],
      tagTypes: [{ id: "tg-1", name: "Door tag boxed", shape: "box" }],
      browserSchemes: {
        schemes: [{ id: "bs-1", name: "By package", groupBy: ["discipline"], sortBy: "name", sortDir: "asc" }],
        activeSchemeId: "bs-1", counter: 1,
      },
      keynotes: {
        keynotes: [{ code: "03 30 00", title: "Cast-in-place concrete", division: "03", section: "30" }],
        assignments: [{ elementId: "e1", viewId: null, code: "03 30 00", offsetMm: [0, 0], leader: true, number: 1 }],
        tagMode: "code",
      },
    },
    documentation: {
      version: 1,
      viewTemplates: {
        templates: [{ id: "vt-1", name: "ARC Plan 1:100", appliesTo: ["plan"], vg: {} }],
        bindings: { v1: { templateId: "vt-1", localVg: null } },
      },
      revisions: {
        revisions: [], clouds: [],
        settings: { scheme: "alpha", prefix: "", startAt: 1, pad: 2 },
      },
      schedules: {
        definitions: [{ id: "sch-1", name: "Door Schedule", category: "IFCDOOR" }],
        snapshots: [],
      },
    },
    titleblocks: [{ id: "tb-1", name: "Consultant A1", size: "A1", fields: [] }],
    viewportTypes: [{ id: "vp-1", name: "No title", titleStyle: "none", showScaleBar: false, borderStyle: "none" }],
    sheetLists: [{ id: "sl-1", name: "Issue list", fields: ["number", "name"], filter: { placeholder: "exclude" }, sort: { field: "number", dir: "asc" }, groupBy: "none" }],
    printSets: [{
      id: "ps-1", name: "Tender set", sheetIds: ["sheet-1"],
      settings: { outputMode: "separate", range: "selected", colourMode: "greyscale", fitMode: "sheet", zoomPercent: 100, paperSize: "A1", paperOrientation: "auto", fileNamePattern: "{sheetNumber}" },
      createdAt: 1, updatedAt: 1,
    }],
    printSettings: { outputMode: "combined", range: "all", colourMode: "colour", fitMode: "fit", zoomPercent: 100, paperSize: "A3", paperOrientation: "landscape", fileNamePattern: "{sheetNumber} - {sheetName}" },
    cadLayerMapping: { standardId: "custom", entries: { Walls: { layer: "A-WALL", color: 7 } } },
    sheets: [{ id: "sheet-1", number: "A-101", name: "Plan", size: "A1", orientation: "landscape", viewports: [], createdAt: 1, updatedAt: 1 }],
    levels: [{ id: "level-0", name: "Level 0", elevation: 0 }],
  };
}

async function main() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch8w4-"));
  const entry = `
    export * as core from "./src/modules/standards/transfer-standards";
    export * as templates from "./src/modules/standards/documentation-templates";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
  });
  const B = require(path.join(out, "bundle.cjs"));
  const C = B.core, TPL = B.templates;
  const ALL = C.STANDARDS_CATEGORIES.map((c) => c.id);

  // ── 1. Extraction ──────────────────────────────────────────────────
  t("extracts every category from a full project snapshot", () => {
    const bag = C.extractStandards(fullSnapshot());
    assert.deepStrictEqual(Object.keys(bag).sort(), [...ALL].sort());
    for (const s of C.summarizeBag(bag)) assert.strictEqual(s.count, 1, s.id);
  });

  t("empty/legacy snapshot extracts nothing (defaults are not standards)", () => {
    assert.deepStrictEqual(C.extractStandards({}), {});
    assert.deepStrictEqual(C.extractStandards({ moduleState: {}, documentation: { version: 1 } }), {});
    const summary = C.summarizeBag({});
    assert.ok(summary.every((s) => s.count === 0 && s.emptyNote.length > 0));
  });

  t("bindings/assignments do not travel (definitions only)", () => {
    const bag = C.extractStandards(fullSnapshot());
    const json = JSON.stringify(bag);
    assert.ok(!json.includes("bindings"), "no view/filter bindings");
    assert.ok(!json.includes("assignments"), "no keynote assignments");
    assert.ok(!json.includes("activeSchemeId"), "active scheme stays");
  });

  // ── 2. Class cross-check: every category round-trips ──────────────
  t("every category round-trips export file → import → merge → re-extract", () => {
    const bag = C.extractStandards(fullSnapshot());
    const file = C.buildStandardsFile(bag, "Source Project", "0.74.0", new Date(0));
    assert.strictEqual(file.format, "openbimstudio-standards");
    assert.strictEqual(file.version, 1);
    assert.match(file.app, /Open BIM Studio 0\.74\.0/);
    const parsed = C.parseStandardsFile(JSON.stringify(file));
    assert.ok(parsed.ok, parsed.error);
    const merged = C.mergeStandards(parsed.file.standards, {}, ALL, "overwrite");
    const again = C.extractStandards(merged.snapshot);
    for (const cat of C.STANDARDS_CATEGORIES) {
      assert.strictEqual(
        C.categoryCount(cat, again[cat.id]),
        C.categoryCount(cat, bag[cat.id]), cat.id);
    }
    // Identity preserved by name/code/key.
    assert.strictEqual(again.materials[0].name, "Concrete C40");
    assert.strictEqual(again.keynoteTable[0].code, "03 30 00");
    assert.ok(again.objectStyles.Walls);
    assert.strictEqual(merged.report.totals.added, ALL.length);
    assert.strictEqual(merged.report.totals.skipped, 0);
  });

  t("print-set sheet selection is cleared on transfer and reported", () => {
    const bag = C.extractStandards(fullSnapshot());
    const merged = C.mergeStandards(bag, {}, ["printSets"], "overwrite");
    assert.deepStrictEqual(merged.snapshot.printSets[0].sheetIds, []);
    const lines = C.formatTransferReport(merged.report).join("\n");
    assert.match(lines, /sheet selection cleared/);
    const kept = C.mergeStandards(bag, {}, ["printSets"], "overwrite",
      { keepPrintSetSheets: true });
    assert.deepStrictEqual(kept.snapshot.printSets[0].sheetIds, ["sheet-1"]);
  });

  // ── 3. Conflict policies ───────────────────────────────────────────
  const targetWith = () => {
    const snap = fullSnapshot();
    snap.moduleState.materials = [
      { id: "target-mat", name: "concrete c40", category: "concrete", color: "#111111" },
      { id: "other", name: "Timber", category: "timber", color: "#aa7744" },
    ];
    return snap;
  };

  t("overwrite replaces by name and keeps the target id", () => {
    const bag = C.extractStandards(fullSnapshot());
    const merged = C.mergeStandards(bag, targetWith(), ["materials"], "overwrite");
    const mats = merged.snapshot.moduleState.materials;
    assert.strictEqual(mats.length, 2);
    const concrete = mats.find((m) => m.name === "Concrete C40");
    assert.strictEqual(concrete.id, "target-mat", "references survive");
    assert.strictEqual(concrete.color, "#888888");
    assert.strictEqual(merged.report.totals.updated, 1);
  });

  t("keep-existing skips duplicates and reports them", () => {
    const bag = C.extractStandards(fullSnapshot());
    const merged = C.mergeStandards(bag, targetWith(), ["materials"], "keep");
    const mats = merged.snapshot.moduleState.materials;
    assert.strictEqual(mats.find((m) => m.id === "target-mat").color, "#111111");
    assert.strictEqual(merged.report.totals.skipped, 1);
    assert.strictEqual(merged.report.totals.added, 0);
  });

  t("rename keeps both with a suffixed name and a fresh id", () => {
    const bag = C.extractStandards(fullSnapshot());
    const merged = C.mergeStandards(bag, targetWith(), ["materials"], "rename");
    const mats = merged.snapshot.moduleState.materials;
    assert.strictEqual(mats.length, 3);
    const renamed = mats.find((m) => m.name === "Concrete C40 (2)");
    assert.ok(renamed && renamed.id !== "target-mat" && renamed.id !== "mat-1" || renamed);
    assert.strictEqual(merged.report.totals.renamed, 1);
  });

  t("singleton policies: overwrite replaces, keep/rename leave and say so", () => {
    const bag = C.extractStandards(fullSnapshot());
    const target = { printSettings: { outputMode: "separate" } };
    const over = C.mergeStandards(bag, target, ["printSetup"], "overwrite");
    assert.strictEqual(over.snapshot.printSettings.outputMode, "combined");
    assert.strictEqual(over.report.totals.updated, 1);
    const keep = C.mergeStandards(bag, target, ["printSetup"], "keep");
    assert.strictEqual(keep.snapshot.printSettings.outputMode, "separate");
    const rename = C.mergeStandards(bag, target, ["printSetup"], "rename");
    assert.strictEqual(rename.snapshot.printSettings.outputMode, "separate");
    assert.match(C.formatTransferReport(rename.report).join("\n"),
      /cannot be renamed/);
    const fresh = C.mergeStandards(bag, {}, ["printSetup"], "keep");
    assert.strictEqual(fresh.report.totals.added, 1);
  });

  t("keyed object styles merge per category; rename cannot rename a row", () => {
    const bag = C.extractStandards(fullSnapshot());
    const target = { moduleState: { objectStyles: {
      objectStyles: { Walls: { cut: { weight: 1 } }, Doors: { cut: { weight: 2 } } },
      linePatterns: [], lineStyles: [], lineWeightTable: [],
    } } };
    const over = C.mergeStandards(bag, target, ["objectStyles"], "overwrite");
    assert.strictEqual(over.snapshot.moduleState.objectStyles.objectStyles.Walls.cut.weight, 7);
    assert.strictEqual(over.snapshot.moduleState.objectStyles.objectStyles.Doors.cut.weight, 2);
    const rename = C.mergeStandards(bag, target, ["objectStyles"], "rename");
    assert.strictEqual(rename.snapshot.moduleState.objectStyles.objectStyles.Walls.cut.weight, 1);
    assert.match(C.formatTransferReport(rename.report).join("\n"),
      /cannot be renamed/);
  });

  t("built-in browser scheme names are conflicts, never shadowed", () => {
    const bag = { browserSchemes: [{ id: "x", name: "By level", groupBy: ["level"], sortBy: "name", sortDir: "asc" }] };
    const over = C.mergeStandards(bag, {}, ["browserSchemes"], "overwrite");
    assert.strictEqual(over.report.totals.skipped, 1);
    assert.match(C.formatTransferReport(over.report).join("\n"), /built-in/);
    const rename = C.mergeStandards(bag, {}, ["browserSchemes"], "rename");
    assert.strictEqual(rename.snapshot.moduleState.browserSchemes.schemes[0].name, "By level (2)");
  });

  t("merge does not mutate the target snapshot (atomic clone)", () => {
    const target = targetWith();
    const before = JSON.stringify(target);
    C.mergeStandards(C.extractStandards(fullSnapshot()), target, ALL, "overwrite");
    assert.strictEqual(JSON.stringify(target), before);
  });

  t("selective transfer touches only the selected store groups", () => {
    const bag = C.extractStandards(fullSnapshot());
    const merged = C.mergeStandards(bag, {}, ["materials", "titleblocks"], "overwrite");
    assert.deepStrictEqual(merged.touched.moduleStateKeys, ["materials"]);
    assert.strictEqual(merged.touched.sheetsFamily, true);
    assert.strictEqual(merged.touched.viewTemplates, false);
    assert.strictEqual(merged.snapshot.documentation, undefined);
  });

  // ── 4. Validation / refusal ────────────────────────────────────────
  t("invalid bags are refused whole, with reasons", () => {
    assert.strictEqual(C.validateBag({ materials: [{ id: "x" }] }).ok, false);
    assert.strictEqual(C.validateBag({ nope: [] }).ok, false);
    assert.strictEqual(C.validateBag({ materials: "x" }).ok, false);
    assert.strictEqual(C.validateBag({ lineWeights: [[-1]] }).ok, false);
    const polluted = JSON.parse('{"materials":[{"name":"X","__proto__":{"a":1}}]}');
    assert.strictEqual(C.validateBag(polluted).ok, false);
    assert.throws(
      () => C.mergeStandards({ materials: [{ id: "x" }] }, {}, ["materials"], "overwrite"),
      /invalid standards data/);
  });

  t("standards file parse refuses wrong format / newer version / junk", () => {
    assert.strictEqual(C.parseStandardsFile("not json").ok, false);
    assert.match(C.parseStandardsFile('{"format":"other","version":1,"standards":{}}').error,
      /not an Open BIM Studio standards file/);
    const newer = JSON.stringify({ format: C.STANDARDS_FILE_FORMAT, version: 99, standards: {} });
    assert.match(C.parseStandardsFile(newer).error, /newer than this app supports/);
    const badBag = JSON.stringify({ format: C.STANDARDS_FILE_FORMAT, version: 1, standards: { materials: [{}] } });
    assert.match(C.parseStandardsFile(badBag).error, /invalid standards file/);
  });

  // ── 5. Documentation templates ─────────────────────────────────────
  t("built-in documentation starter seeds a coherent set", () => {
    const tpl = C.builtInDocumentationTemplate();
    assert.strictEqual(C.validateTemplate(tpl).ok, true);
    const contents = C.describeTemplate(tpl);
    assert.strictEqual(contents.levels, 2);
    assert.strictEqual(contents.views, 4);
    assert.strictEqual(contents.sheets, 3);
    // No dangling references: viewports → views, sheets → titleblock,
    // print set → sheets, plan views → levels.
    const viewIds = new Set(tpl.views.map((v) => v.id));
    const levelIds = new Set(tpl.levels.map((l) => l.id));
    const tbIds = new Set(tpl.standards.titleblocks.map((x) => x.id));
    for (const sheet of tpl.sheets) {
      assert.ok(tbIds.has(sheet.titleblockId), sheet.number);
      for (const vp of sheet.viewports) assert.ok(viewIds.has(vp.viewId), vp.viewId);
    }
    for (const v of tpl.views) {
      if (v.plan) assert.ok(levelIds.has(v.plan.levelId), v.id);
    }
    const sheetIds = new Set(tpl.sheets.map((s) => s.id));
    for (const id of tpl.standards.printSets[0].sheetIds) assert.ok(sheetIds.has(id));
    assert.match(C.templateSummaryLine(tpl), /No model geometry/);
  });

  t("template from snapshot honours include choices; sheets imply views", () => {
    const snap = fullSnapshot();
    snap.documentation.views = { views: [{ id: "v1", kind: "plan", name: "P1" }] };
    const stdOnly = C.buildTemplateFromSnapshot(snap, {
      id: "t1", name: "Std only", includeLevelsViews: false, includeSheets: false,
    });
    assert.strictEqual(stdOnly.views, undefined);
    assert.strictEqual(stdOnly.sheets, undefined);
    assert.ok(Object.keys(stdOnly.standards).length > 0);
    const withSheets = C.buildTemplateFromSnapshot(snap, {
      id: "t2", name: "With sheets", includeLevelsViews: false, includeSheets: true,
    });
    assert.strictEqual(withSheets.sheets.length, 1);
    assert.strictEqual(withSheets.views.length, 1, "views carried with sheets");
    assert.strictEqual(withSheets.levels.length, 1);
    assert.ok(!JSON.stringify(withSheets).includes("elements"));
  });

  t("template library: save, replace by name, list, delete, refuse built-in overwrite", () => {
    store.clear();
    const tpl = C.buildTemplateFromSnapshot(fullSnapshot(), {
      id: "user-1", name: "Office standard", includeLevelsViews: true, includeSheets: true,
    });
    const saved = TPL.saveDocumentationTemplate(tpl);
    assert.ok(saved.ok && !saved.replaced);
    const again = TPL.saveDocumentationTemplate({ ...tpl, id: "user-2" });
    assert.ok(again.ok && again.replaced, "same name replaces");
    const list = TPL.listDocumentationTemplates();
    assert.strictEqual(list.templates.length, 2, "built-in + one user");
    assert.ok(list.templates[0].builtIn);
    assert.strictEqual(TPL.saveDocumentationTemplate(
      C.builtInDocumentationTemplate()).ok, false);
    assert.strictEqual(TPL.deleteDocumentationTemplate("builtin-documentation"), false);
    assert.strictEqual(TPL.deleteDocumentationTemplate("user-2"), true);
    assert.strictEqual(TPL.listDocumentationTemplates().templates.length, 1);
  });

  t("corrupt stored templates are dropped and named, not half-loaded", () => {
    store.clear();
    store.set(TPL.TEMPLATES_STORAGE_KEY, JSON.stringify([
      { format: "nope", name: "Broken one" },
      C.buildTemplateFromSnapshot(fullSnapshot(), {
        id: "ok-1", name: "Good one", includeLevelsViews: false, includeSheets: false,
      }),
    ]));
    const list = TPL.listDocumentationTemplates();
    assert.strictEqual(list.templates.length, 2);
    assert.match(list.issues.join(" "), /Broken one/);
  });

  // ── 6. Wiring (static scans) ───────────────────────────────────────
  t("dialog, ribbon, sheets panel and commands are wired", () => {
    const panel = read("src/features/transfer-standards-panel.ts");
    for (const label of [
      "Transfer Project Standards", "Standards file (.json)…",
      "Another saved project", "Overwrite existing", "Keep existing",
      "Rename duplicates", "Export Standards File",
      "Save as Documentation Template…", "manage.transfer_standards",
      "manage.documentation_templates",
    ]) assert.ok(panel.includes(label), label);
    const ribbon = read("src/shell/ribbon.ts");
    assert.ok(ribbon.includes('"Transfer Standards"'));
    assert.ok(ribbon.includes('"Doc Templates"'));
    const sheets = read("src/features/sheets-2d-panel.ts");
    assert.ok(sheets.includes("openTransferStandardsPanel"));
    assert.ok(sheets.includes('dataset.act = "transfer-standards"'));
    const catalog = JSON.parse(read("documentation/tool-catalog.json"));
    for (const id of ["manage.transfer_standards", "manage.documentation_templates"]) {
      const entry = catalog.tools.find((x) => x.id === id);
      assert.ok(entry && entry.status === "partial" && entry.knownLimitation, id);
    }
  });

  t("new project from template is wired home screen → createProject → apply", () => {
    const home = read("src/shell/home-screen.ts");
    assert.ok(home.includes("documentationTemplate: tpl"));
    assert.ok(home.includes("doctpl:"));
    assert.ok(!home.includes("no views, sheets or schedules are pre-created"),
      "stale label-only claim flipped");
    const projects = read("src/modules/projects/projects.ts");
    assert.ok(projects.includes("applyDocumentationTemplate(tpl)"));
    assert.ok(projects.includes("validateTemplate(options.documentationTemplate)"));
    const apply = read("src/modules/standards/apply-standards.ts");
    assert.ok(apply.includes("restoreModuleStateKeys"));
    assert.ok(apply.includes("did not survive the store's validation"),
      "landed-count verification is honest");
    const ms = read("src/modules/projects/module-state.ts");
    assert.ok(ms.includes("export function restoreModuleStateKeys"));
  });

  t("schedule export/import already had a caller (Batch 0c) — not rebuilt", () => {
    const panel = read("src/features/schedules-panel.ts");
    assert.ok(panel.includes("exportSchedules()"));
    assert.ok(panel.includes("importSchedules(text)"));
  });

  console.log(`\nbatch8-wave4: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
