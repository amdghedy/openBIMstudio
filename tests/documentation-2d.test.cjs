/**
 * 2D documentation: sheet persistence, scale consistency, dimension units,
 * UNITS-dialog mapping. Every delivered documentation capability is asserted
 * against its real implementation — no mocks, no skipped paths.
 *
 * The modules under test are compiled with the PROJECT's own TypeScript
 * settings (strict, bundler resolution, ESNext — see tsconfig.json) via a
 * temporary tsconfig that extends it. The old ad-hoc invocation
 * (`--module commonjs --target es2020`, no strict) stopped typechecking
 * the growing transitive import graph — ranks 1–3 added safeLoad /
 * recovery / worksharing imports — and reported dozens of false
 * TS2339/TS1343 errors that the real project build does not have; both
 * this suite and test:project-file already fail on live main (d048fef)
 * for that reason. The emitted ESM is loaded with dynamic import().
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { pathToFileURL } = require("url");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-doc2d-"));
const tsconfigPath = path.join(out, "tsconfig.doc2d.json");
fs.writeFileSync(tsconfigPath, JSON.stringify({
  extends: path.join(root, "tsconfig.json"),
  // The project tsconfig sets noEmit + allowImportingTsExtensions; both
  // must be overridden to emit the JS this test loads.
  compilerOptions: { noEmit: false, allowImportingTsExtensions: false, outDir: out },
  include: [
    "src/modules/sheets/sheets.ts",
    "src/modules/views/sheet-layout.ts",
    "src/modules/views/scene.ts",
    "src/modules/views/annotations.ts",
    "src/modules/views/dimension-engine.ts",
    "src/modules/views/references.ts",
    "src/modules/cad-viewer/viewer-math.ts",
    "src/modules/drawings/cad-styles.ts",
    "src/modules/drawings/hatch-patterns.ts",
    // Ambient declarations (import.meta.hot/env) the full project build
    // picks up from src/; the subset must include them explicitly.
    "src/vite-env.d.ts",
  ].map((f) => path.join(root, f)),
}));

try {
  execSync("npx tsc -p " + tsconfigPath, { cwd: root, stdio: "inherit" });
} catch (e) {
  console.error("tsc failed");
  process.exit(1);
}

// Plain Node ESM cannot resolve the extensionless relative imports the
// codebase uses under bundler resolution (`from "./references"`). The emit
// above keeps those specifiers verbatim, so rewrite them to the emitted
// `.js` files they name — specifier text only, no code changes.
const rewriteEsmSpecifiers = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) { rewriteEsmSpecifiers(p); continue; }
    if (!entry.name.endsWith(".js")) continue;
    const text = fs.readFileSync(p, "utf8");
    const rewritten = text.replace(/(from\s+|import\s*\(\s*|import\s+)(["'])(\.[^"']*)\2/g, (m, pre, q, spec) => {
      if (/\.[a-zA-Z0-9]+$/.test(spec)) return m; // already has an extension
      const base = path.join(path.dirname(p), spec);
      const target = fs.existsSync(base + ".js") ? spec + ".js"
        : fs.existsSync(path.join(base, "index.js")) ? spec + "/index.js" : null;
      return target ? pre + q + target + q : m;
    });
    if (rewritten !== text) fs.writeFileSync(p, rewritten);
  }
};
rewriteEsmSpecifiers(out);

const locate = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) { const found = locate(p, name); if (found) return found; }
    else if (entry.name === name) return p;
  }
  return null;
};
const req = async (name) => {
  const p = locate(out, name);
  assert.ok(p, name + " not produced by tsc");
  return import(pathToFileURL(p).href);
};

let pass = 0, fail = 0;
const t = (n, f) => {
  try { f(); pass++; console.log("  PASS " + n); }
  catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
};
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

async function main() {
// ── Sheet store: persistence round-trip + annotations + undo snapshots ──
const sheets = await req("sheets.js");
sheets.bootSheetsStore(); // node: no localStorage → safe default titleblock path

t("project round-trip: sheets, viewports, titleblocks survive save→load", () => {
  const s = sheets.createSheet({ number: "T-100", name: "Roundtrip", size: "A3", orientation: "portrait" });
  sheets.addViewport(s.id, { viewId: "plan-level-1", viewType: "plan", x: 10, y: 12, width: 300, height: 200, scale: "1:50", title: "Plan" });
  const ann = sheets.addSheetAnnotation(s.id, { text: "General note", x: 14, y: 16 });
  sheets.updateSheetAnnotation(s.id, ann.id, { text: "Edited note", x: 20 });
  const snap = sheets.getSheetsForSave();
  assert.ok(snap.sheets.length >= 1 && snap.titleblocks.length >= 1);
  sheets.loadSheetsFromProject(undefined, undefined);
  assert.strictEqual(sheets.listSheets().length, 0, "store cleared before reload");
  sheets.loadSheetsFromProject(snap.sheets, snap.titleblocks);
  const back = sheets.getSheet(s.id);
  assert.ok(back, "sheet restored");
  assert.strictEqual(back.number, "T-100");
  assert.strictEqual(back.size, "A3");
  assert.strictEqual(back.orientation, "portrait");
  assert.strictEqual(back.viewports.length, 1);
  assert.strictEqual(back.viewports[0].scale, "1:50");
  assert.strictEqual(back.annotations.length, 1);
  assert.strictEqual(back.annotations[0].text, "Edited note");
  assert.strictEqual(back.annotations[0].x, 20);
  assert.ok(sheets.getTitleblock(back.titleblockId), "titleblock restored and linked");
});

t("titleblock field edit round-trips through updateTitleblock", () => {
  const s = sheets.createSheet({ number: "T-101", name: "TB" });
  const tbId = s.titleblockId;
  const before = sheets.getTitleblock(tbId);
  sheets.updateTitleblock(tbId, { fields: before.fields.map((f) => (f.key === "project" ? { ...f, value: "Tower A" } : f)) });
  const snap = sheets.getSheetsForSave();
  sheets.loadSheetsFromProject(snap.sheets, snap.titleblocks);
  const after = sheets.getTitleblock(tbId);
  assert.strictEqual(after.fields.find((f) => f.key === "project").value, "Tower A");
});

t("undo helpers: replaceSheet / insertSheet restore exact snapshots", () => {
  const s = sheets.createSheet({ number: "T-102", name: "Undo" });
  sheets.addViewport(s.id, { viewId: "v", viewType: "plan", x: 1, y: 2, width: 50, height: 40, scale: "1:100", title: "P" });
  const snapshot = sheets.cloneSheet(sheets.getSheet(s.id));
  sheets.removeViewport(s.id, sheets.getSheet(s.id).viewports[0].id);
  assert.strictEqual(sheets.getSheet(s.id).viewports.length, 0);
  assert.ok(sheets.replaceSheet(s.id, snapshot), "replaceSheet applied");
  assert.strictEqual(sheets.getSheet(s.id).viewports.length, 1, "viewport restored by replaceSheet");
  sheets.deleteSheet(s.id);
  assert.ok(!sheets.getSheet(s.id), "deleted");
  sheets.insertSheet(snapshot);
  assert.strictEqual(sheets.getSheet(s.id).viewports.length, 1, "insertSheet restores the deleted sheet");
});

t("sheet annotation removal is reflected in the saved payload", () => {
  const s = sheets.createSheet({ number: "T-103", name: "Ann" });
  const a1 = sheets.addSheetAnnotation(s.id, { text: "keep", x: 1, y: 1 });
  const a2 = sheets.addSheetAnnotation(s.id, { text: "drop", x: 2, y: 2 });
  assert.ok(sheets.removeSheetAnnotation(s.id, a2.id));
  assert.strictEqual(sheets.getSheet(s.id).annotations.length, 1);
  assert.strictEqual(sheets.getSheet(s.id).annotations[0].id, a1.id);
  assert.ok(!sheets.removeSheetAnnotation(s.id, "missing-id"), "unknown id rejected");
});

// ── Scale consistency: the annotation-scale invariant at multiple viewport scales ──
const layout = await req("sheet-layout.js");
const sceneM = await req("scene.js");

const mkView = (scale) => ({
  id: "v1", kind: "plan", name: "V", scale, discipline: "COORD", crop: null,
  plan: { levelId: "l0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.4, bottomDepth: 1.2, viewDepth: 4 },
  createdAt: 0, updatedAt: 0,
});
const mkSheet = () => ({
  id: "s1", number: "A-001", name: "S", size: "A1", orientation: "landscape",
  viewports: [], createdAt: 0, updatedAt: 0,
});
const mkScene = () => {
  const sc = sceneM.emptyScene();
  sc.bounds = { minX: 0, minZ: 0, maxX: 20, maxZ: 10 };
  return sc;
};

for (const declared of ["1:50", "1:100", "1:200"]) {
  t("invariant @ declared view scale " + declared + ": paperToWorld(x, effective) prints at x mm", () => {
    const sheet = mkSheet();
    // Batch 1: scale-mode holds the VIEW's scale; the viewport string is
    // a placement-time copy of it.
    const view = mkView(layout.parseScale(declared));
    const scene = mkScene();
    const vp = { id: "vp", viewId: "v1", viewType: "plan", x: 20, y: 20, width: 400, height: 250, scale: declared, title: "T", fitMode: "scale" };
    const tf = layout.computeViewportTransform(vp, sheet, view, scene);
    const denom = layout.parseScale(declared);
    assert.strictEqual(tf.scaleDenom, denom, "declared scale honored");
    assert.strictEqual(layout.effectiveViewportScale(vp, sheet, view, scene), tf.scaleDenom);
    // A 2.5 mm annotation built at the EFFECTIVE scale must print 2.5 mm.
    const world = sceneM.paperToWorld(2.5, tf.scaleDenom);
    assert.ok(approx(layout.onPaperMm(world, tf), 2.5), "on-paper " + layout.onPaperMm(world, tf));
  });
}

t("invariant @ content-fit viewport: recomputed scaleDenom still prints 2.5 mm", () => {
  const sheet = mkSheet();
  const view = mkView(100);
  const scene = mkScene();
  const vp = { id: "vp2", viewId: "v1", viewType: "plan", x: 20, y: 20, width: 500, height: 150, scale: "1:100", title: "T" };
  const tf = layout.computeViewportTransform(vp, sheet, view, scene);
  assert.ok(tf.scaleDenom !== 100, "content-fit recomputed the scale (got " + tf.scaleDenom + ")");
  assert.strictEqual(tf.fitMode, "content");
  const world = sceneM.paperToWorld(2.5, tf.scaleDenom);
  assert.ok(approx(layout.onPaperMm(world, tf), 2.5), "on-paper " + layout.onPaperMm(world, tf));
  // The same annotation built at the VIEW scale (the old behaviour) would NOT print 2.5 mm.
  const wrongWorld = sceneM.paperToWorld(2.5, view.scale);
  assert.ok(Math.abs(layout.onPaperMm(wrongWorld, tf) - 2.5) > 0.01, "view-scale build diverges on paper");
});

t("stale viewport scale copy is ignored: the view's scale wins (Batch 1)", () => {
  // Flipped deliberately in Batch 1: there is no UI to pin a viewport to
  // a scale different from its view — the viewport string is copied at
  // placement and goes stale when the view's scale changes, so
  // scale-mode must hold ViewDef.scale.
  const sheet = mkSheet();
  const view = mkView(100);
  const scene = mkScene();
  const vp = { id: "vp3", viewId: "v1", viewType: "plan", x: 20, y: 20, width: 400, height: 250, scale: "1:500", title: "T", fitMode: "scale" };
  const tf = layout.computeViewportTransform(vp, sheet, view, scene);
  assert.strictEqual(tf.scaleDenom, 100, "view scale wins over the stale viewport copy");
  const world = sceneM.paperToWorld(2.5, tf.scaleDenom);
  assert.ok(approx(layout.onPaperMm(world, tf), 2.5));
});

t("the Sheets panel Fit control's two modes: content fits the drawing, paper scale holds the view scale", () => {
  const sheet = mkSheet();
  const view = mkView(100);
  const scene = mkScene();
  const base = { id: "vp4", viewId: "v1", viewType: "plan", x: 20, y: 20, width: 400, height: 250, title: "T" };
  const content = layout.computeViewportTransform({ ...base }, sheet, view, scene);
  const paper = layout.computeViewportTransform({ ...base, fitMode: "scale" }, sheet, view, scene);
  assert.strictEqual(content.fitMode, "content", "content is the default");
  assert.strictEqual(paper.fitMode, "scale", "fitMode scale is honoured");
  assert.strictEqual(paper.scaleDenom, 100, "paper-scale mode holds the view's 1:100");
  assert.ok(content.scaleDenom !== 100, "content mode recomputes the scale (" + content.scaleDenom + ")");
  assert.ok(content.viewBox.w < paper.viewBox.w, "content mode shows a tighter window than the paper window");
});

t("formatScale renders canonical 1:N text", () => {
  assert.strictEqual(layout.formatScale(100), "1:100");
  assert.strictEqual(layout.formatScale(142.4), "1:142");
});

// ── Dimension units: metric + imperial ──
const ann = await req("annotations.js");
const eng = await req("dimension-engine.js");

t("formatDimensionValue: mm legacy no-suffix behaviour kept", () => {
  assert.strictEqual(eng.formatDimensionValue(4.2, { unit: "mm", precision: 0 }), "4200");
  assert.strictEqual(eng.formatDimensionValue(0.125, { unit: "mm", precision: 0 }), "125");
});
t("formatDimensionValue: m precision 3", () => {
  // Batch 5 Wave 1: cm/m carry their suffix on every surface (the
  // Plan Workspace always printed it; the sheet now agrees), mm
  // keeps the no-suffix drawing convention.
  assert.strictEqual(eng.formatDimensionValue(4.2, { unit: "m", precision: 3 }), "4.200 m");
});
t("formatDimensionValue: cm conversion", () => {
  assert.strictEqual(eng.formatDimensionValue(4.2, { unit: "cm", precision: 1 }), "420.0 cm");
});
t("formatDimensionValue: decimal feet with prime suffix", () => {
  assert.strictEqual(eng.formatDimensionValue(3.048, { unit: "ft", precision: 2 }), "10.00'");
  assert.strictEqual(eng.formatDimensionValue(0.3048, { unit: "ft", precision: 1 }), "1.0'");
});
t("formatDimensionValue: decimal inches with double-prime suffix", () => {
  assert.strictEqual(eng.formatDimensionValue(0.0254, { unit: "in", precision: 1 }), "1.0\"");
  assert.strictEqual(eng.formatDimensionValue(0.0508, { unit: "in", precision: 2 }), "2.00\"");
});
t("default styles include an imperial style", () => {
  assert.ok(ann.DEFAULT_DIM_STYLES.some((s) => s.unit === "ft"), "imperial style present");
  assert.ok(ann.DEFAULT_DIM_STYLES.every((s) => ["mm", "cm", "m", "ft", "in"].includes(s.unit)));
});

// ── UNITS dialog mapping (CAD drafting workspace) ──
const M = await req("viewer-math.js");

t("UNITS: Length Type → display unit mapping", () => {
  assert.strictEqual(M.displayUnitForLengthType("Decimal"), "drawing");
  assert.strictEqual(M.displayUnitForLengthType("Architectural"), "ft");
  assert.strictEqual(M.displayUnitForLengthType("Engineering"), "in");
});
t("UNITS: display unit → Length Type round-trip", () => {
  assert.strictEqual(M.lengthTypeForDisplayUnit(M.displayUnitForLengthType("Architectural")), "Architectural");
  assert.strictEqual(M.lengthTypeForDisplayUnit(M.displayUnitForLengthType("Engineering")), "Engineering");
  assert.strictEqual(M.lengthTypeForDisplayUnit(M.displayUnitForLengthType("Decimal")), "Decimal");
});
t("UNITS: precision label → coordinate digits", () => {
  assert.strictEqual(M.coordDigitsForPrecisionLabel("0.0000"), 4);
  assert.strictEqual(M.coordDigitsForPrecisionLabel("0.00"), 2);
  assert.strictEqual(M.coordDigitsForPrecisionLabel("0.000000"), 6);
  assert.strictEqual(M.coordDigitsForPrecisionLabel("garbage"), 4, "unparseable keeps the default");
});
t("CAD units: convertLength + unitLabel across mm/cm/m/in/ft", () => {
  assert.ok(approx(M.convertLength(1, "m", "mm"), 1000), "m→mm");
  assert.ok(approx(M.convertLength(1, "m", "ft"), 1 / 0.3048, 1e-9), "m→ft");
  assert.ok(approx(M.convertLength(1, "in", "mm"), 25.4), "in→mm");
  assert.strictEqual(M.unitLabel("m", "drawing"), "m");
  assert.strictEqual(M.unitLabel(undefined, "drawing"), "units");
});

console.log(`\ndocumentation-2d: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
