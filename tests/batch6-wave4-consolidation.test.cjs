/**
 * Batch 6 Wave 4 — consolidation + honesty.
 *
 * Behavioural for the pure sheet-render-core (bundled from the real
 * TypeScript); static pins where the surface is DOM/PDF-bound
 * (canonical panel, facade, composer, PDF, batch plotter, catalog,
 * maturity). The pins exist so the consolidation cannot quietly
 * regress: a second panel UI, a DOM-serialized SVG export, a private
 * margin, or an unmarked placeholder in the batch plot each fail here.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

async function main() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch6w4-"));
  const entry = `
    export * as core from "./src/modules/sheets/sheet-render-core";
    export * as furniture from "./src/modules/sheets/sheet-furniture";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
  });
  const B = require(path.join(out, "bundle.cjs"));
  const C = B.core, F = B.furniture;

  const sheet = (over = {}) => ({
    size: "A1", orientation: "landscape", viewports: [], ...over,
  });

  // ── Render core geometry ──────────────────────────────────────────
  t("core: one 6mm border/titleblock geometry for every drawer", () => {
    const lay = C.sheetRenderLayout(sheet(), { layout: "bottom-band" });
    assert.strictEqual(C.SHEET_BORDER_MARGIN_MM, 6);
    assert.strictEqual(lay.sheetW, 841);
    assert.strictEqual(lay.sheetH, 594);
    assert.deepStrictEqual(lay.border, { x: 6, y: 6, width: 829, height: 582 });
    assert.strictEqual(lay.titleblock.rect.x, 6, "titleblock starts at the border");
    assert.strictEqual(lay.titleblock.rect.width, 829);
    assert.strictEqual(lay.drawingBottom, lay.titleblock.rect.y - 2);
    assert.strictEqual(lay.revisionTable.margin, 6);
    assert.strictEqual(lay.revisionTable.layout, "bottom-band");
    // Same numbers sheet-furniture computes at margin 6 — the historic
    // live/PDF geometry, now also the composer's (was 10mm there).
    const geo = F.titleblockLayout(841, 594, { layout: "bottom-band" }, 6);
    assert.deepStrictEqual(lay.titleblock.rect, geo.rect);
  });

  t("core: portrait + compact + right-strip drawing areas", () => {
    const portrait = C.sheetRenderLayout(
      sheet({ orientation: "portrait" }), { layout: "compact" });
    assert.strictEqual(portrait.sheetW, 594);
    assert.strictEqual(portrait.sheetH, 841);
    assert.strictEqual(portrait.titleblock.rect.x + portrait.titleblock.rect.width, 588);
    const strip = C.sheetRenderLayout(sheet(), { layout: "right-strip" });
    assert.strictEqual(strip.drawingRight, strip.titleblock.rect.x - 2);
    assert.strictEqual(strip.drawingBottom, 594 - 6);
  });

  t("core: north arrow placement incl. right-strip clamp + collision", () => {
    const lay = C.sheetRenderLayout(sheet(), { layout: "bottom-band" });
    assert.strictEqual(lay.northArrow.r, 8);
    assert.strictEqual(lay.northArrow.cx, 841 - 6 - 8 - 2);
    assert.strictEqual(lay.northArrow.visible, true);
    const strip = C.sheetRenderLayout(sheet(), { layout: "right-strip" });
    assert.ok(strip.northArrow.cx <= strip.drawingRight - 10,
      "arrow clears the right-strip titleblock");
    const blocked = C.sheetRenderLayout(
      sheet({ viewports: [{ x: 780, y: 6, width: 55, height: 60 }] }),
      { layout: "bottom-band" });
    assert.strictEqual(blocked.northArrow.visible, false, "collision hides the arrow");
  });

  t("core: placeholder watermark + missing/empty text are shared", () => {
    assert.strictEqual(C.sheetRenderLayout(sheet(), undefined).placeholder, null);
    const wm = C.sheetRenderLayout(sheet({ placeholder: true }), undefined).placeholder;
    assert.strictEqual(wm.text, "PLACEHOLDER");
    assert.strictEqual(wm.cx, 841 / 2);
    assert.strictEqual(wm.cy, 594 / 2);
    assert.strictEqual(wm.angleDeg, -24);
    assert.strictEqual(wm.opacity, 0.35);
    assert.strictEqual(C.missingViewportText("v1"), "View missing: v1");
    assert.strictEqual(C.emptyViewportText("Plan"), "Plan — empty view");
  });

  t("core: caption clamps to drawing bottom, never over titleblock", () => {
    const lay = C.sheetRenderLayout(sheet(), { layout: "bottom-band" });
    const cap = C.sheetCaptionLayout({ y: lay.drawingBottom - 4, height: 10 }, lay);
    assert.ok(cap.titleY <= lay.drawingBottom - 1, `titleY ${cap.titleY}`);
    assert.ok(cap.barBaselineY <= lay.drawingBottom);
    const roomy = C.sheetCaptionLayout({ y: 20, height: 100 }, lay);
    assert.strictEqual(roomy.titleY, 123.2);
    assert.strictEqual(roomy.clamped, false);
  });

  t("core: titleblock field pitch tightens to the block", () => {
    const lay = C.sheetRenderLayout(sheet(), { layout: "bottom-band" });
    const few = C.titleblockFieldPitch(lay.titleblock, 4);
    assert.strictEqual(few.perCol, 2);
    assert.strictEqual(few.pitch, lay.titleblock.fields.rowPitch);
    const many = C.titleblockFieldPitch(lay.titleblock, 40);
    assert.strictEqual(many.perCol, 20);
    assert.ok(many.pitch >= 3.4 && many.pitch < lay.titleblock.fields.rowPitch);
  });

  // ── One panel ─────────────────────────────────────────────────────
  const facade = read("src/features/sheets-panel.ts");
  const panel = read("src/features/sheets-2d-panel.ts");

  t("sheets-panel is a delegating facade, no second UI", () => {
    for (const needle of [
      "export function setupSheetsPanel", "export function toggleSheetsPanel",
      "export function isSheetsPanelVisible", "export function setVisible",
      "toggleSheets2dPanel()", "openSheets2dPanel()", "closeSheets2dPanel()",
      "isSheets2dPanelVisible()",
    ]) assert.ok(facade.includes(needle), needle);
    for (const banned of ["innerHTML", "createElement", "obs-sheets__toolbar", "data-act="]) {
      assert.ok(!facade.includes(banned), `facade must not carry UI: ${banned}`);
    }
    assert.ok(facade.split("\n").length < 80, "facade stays small");
  });

  t("canonical panel carries the retired panel's controls", () => {
    for (const needle of [
      'mkBtn("Default Set"', 'mkBtn("CAD Layouts"', 'mkBtn("Publish PDF"',
      'mkBtn("Publish All"', 'mkBtn("Export SVG"', 'mkBtn("Sheet Properties"',
      "paperSizeSelect", "paperOrientSelect", "setSheetPaper(",
      "createDefaultSheetSet()", "PAPER_SIZES",
      "obs-sheets__row--cad", "openCadLayout(target)",
      "cadLayoutPaperLabel(layout, cadDoc.doc.pageSetups)",
      "getCurrentCadDoc()",
    ]) assert.ok(panel.includes(needle), needle);
    // Publish semantics: active confirms placeholders, all skips+named.
    assert.ok(panel.includes("confirmPlaceholderExport"), "active publish confirms placeholder");
    assert.ok(panel.includes("Skipped placeholder(s)"), "publish all names skipped placeholders");
  });

  t("Export SVG composes, never serializes the live DOM", () => {
    assert.ok(panel.includes("await exportSheetSvg(sheet.id)"), "composer export");
    assert.ok(!panel.includes("XMLSerializer"), "no DOM serialization");
    assert.ok(!panel.includes("cloneNode(true)"), "no cloned-DOM export");
  });

  t("boot/service/ribbon/palette all open the same panel", () => {
    const main = read("src/main.ts");
    assert.ok(main.includes('step("sheets-panel", () => setupSheetsPanel())'));
    assert.ok(main.includes('step("sheets-2d-panel", () => setupSheets2dPanel())'));
    assert.ok(panel.includes('registerService("sheetsPanel"'), "service key");
    assert.ok(panel.includes("(ctx.features as any).sheetsPanel = (ctx.features as any).sheets2dPanel"),
      "feature alias is the same facade object");
    const boot = read("src/features/workspace-boot.ts");
    assert.ok(boot.includes('reg("sheets2dPanel",    "Sheets")'), "one workspace registration");
    assert.ok(!boot.includes('reg("sheetsPanel"'), "no duplicate workspace entry");
    const palette = read("src/features/command-palette.ts");
    assert.ok(palette.includes('["sheetsPanel", "Sheets", ""]'), "palette Toggle Sheets");
    const ribbon = read("src/shell/ribbon.ts");
    assert.ok(ribbon.includes("toggleSheetsPanel()"), "ribbon delegates via facade");
    assert.ok(!ribbon.includes("Sheets 2D"), "one ribbon name: Sheets");
    assert.ok(!read("src/shell/file-menu.ts").includes('"Sheets 2D"'), "one file-menu name");
  });

  // ── Shared renderer geometry ──────────────────────────────────────
  const composer = read("src/modules/sheets/sheet-composer.ts");
  const pdf = read("src/modules/export/sheet-pdf.ts");
  const batch = read("src/modules/export/batch-plotter.ts");

  t("all four renderers draw from sheet-render-core", () => {
    for (const [name, src] of [
      ["panel", panel], ["composer", composer], ["pdf", pdf], ["batch", batch],
    ]) {
      assert.ok(src.includes("sheet-render-core"), `${name} imports the core`);
      assert.ok(src.includes("sheetRenderLayout("), `${name} resolves core layout`);
      assert.ok(!src.includes("titleblockLayout("),
        `${name} does not re-derive titleblock geometry`);
      assert.ok(src.includes("sheetCaptionLayout("), `${name} caption clamp`);
      assert.ok(src.includes("missingViewportText("), `${name} missing-view text`);
      assert.ok(src.includes("emptyViewportText("), `${name} empty-view text`);
    }
    assert.ok(!composer.includes("MARGIN_MM = 10"), "composer 10mm margin retired");
    assert.ok(!pdf.includes("sheetHMm - 6"), "PDF caption no longer clamps to page margin");
    assert.ok(panel.includes("titleblockFieldPitch(geo, rows.length)"));
    assert.ok(composer.includes("titleblockFieldPitch(geo, rows.length)"));
    assert.ok(pdf.includes("titleblockFieldPitch(geo, rows.length)"));
  });

  t("batch plotter: shared transform, bound rows, placeholder honesty", () => {
    assert.ok(batch.includes("computeViewportTransform(vp, sheet, view, base)"),
      "batch draws at the fitted scale like every other surface");
    assert.ok(batch.includes("buildAnnotationLayer(view.id, scaleDenom"),
      "annotations at effective scale");
    assert.ok(batch.includes("titleblockRows("), "enterprise values are bound rows");
    assert.ok(batch.includes("drawPlaceholderWatermark(page, renderLayout"),
      "explicit placeholder plots watermarked");
    assert.ok(batch.includes("listSheets().filter((sh) => !sh.placeholder)"),
      "plot-everything excludes placeholders");
    assert.ok(batch.includes("buildSheetListRows(sheets, defaultSheetList())"),
      "cover index follows the Default Sheet List");
    assert.ok(batch.includes("drawNorthArrow(page, sheet"), "north arrow");
    assert.ok(batch.includes("drawSheetAnnotations(page, sheet"), "notes/clouds/sheet lists");
    assert.ok(batch.includes("drawRevisionTable(page, sheet"), "revision table");
    const batchPanel = read("src/features/batch-plot-panel.ts");
    assert.ok(batchPanel.includes("[Placeholder — plots marked PLACEHOLDER]"),
      "batch panel marks placeholders");
    assert.ok(batchPanel.includes("${s.placeholder ? '' : ' checked'}"),
      "placeholders unchecked by default in batch panel");
  });

  // ── Commands / catalog / maturity ─────────────────────────────────
  t("palette commands registered once, catalogued, no duplicates", () => {
    const cmds = read("src/features/sheet-index-command.ts");
    for (const id of ["sheets.sheet-list", "sheets.titleblock-types", "sheets.cad-layouts"]) {
      assert.strictEqual(cmds.split(`id: "${id}"`).length - 1, 1, `${id} once`);
    }
    const catalog = JSON.parse(read("documentation/tool-catalog.json"));
    const ids = catalog.tools.map((x) => x.id);
    assert.strictEqual(new Set(ids).size, ids.length, "no duplicate catalog ids");
    for (const id of [
      "sheets.sheet-list", "sheets.titleblock-types", "sheets.cad-layouts",
      "panel.sheetsPanel.toggle", "sheets.write-index", "export.batch_plot_pdf",
      "annotate.revisions.panel",
    ]) {
      const entry = catalog.tools.find((x) => x.id === id);
      assert.ok(entry, `catalog has ${id}`);
      assert.strictEqual(entry.status, "partial", `${id} honestly partial`);
      assert.ok(entry.knownLimitation, `${id} names its limitation`);
      assert.ok(entry.tests.length > 0, `${id} lists tests`);
    }
  });

  t("maturity + docs tell the Batch 6 truth", () => {
    const maturity = read("src/features/feature-maturity.ts");
    assert.ok(maturity.includes("Batch 6 (Waves 1-4): ONE canonical Sheets panel"));
    assert.ok(maturity.includes("sheet-render-core"));
    assert.ok(maturity.includes("enterprise transmittal block keeps distinct geometry"));
    assert.ok(maturity.includes("Batch 6 Wave 3: revision numbering schemes"));
    const master = read("documentation/MASTER_TOOL_CATALOG.md");
    assert.ok(master.includes("canonical; src/features/sheets-panel.ts is a delegating facade"));
    assert.ok(master.includes("sheet-render-core.ts"));
    const docs = read("docs/04-documentation.md");
    assert.ok(docs.includes("One canonical **Sheets** panel"));
    assert.ok(docs.includes("Publish All"));
  });

  console.log(`\nbatch6-wave4: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
