/**
 * Batch 8 Wave 1 — PDF output + print setup (audit 70/72).
 *
 * Behavioural on the pure print-setup core, the sheets store
 * (print sets/settings persistence) and pdf-output against real
 * pdf-lib documents (bookmarks, colour conversion, fit/zoom applied
 * to actual content streams); static scans for the dialog/panel
 * wiring and the project-document save/restore path.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { const r = f(); if (r && r.then) return r.then(() => { pass++; console.log("  PASS " + n); }, (e) => { fail++; console.log("  FAIL " + n + ": " + e.message); }); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

async function main() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch8w1-"));
  const entry = `
    export * as printSetup from "./src/modules/sheets/print-setup";
    export * as sheets from "./src/modules/sheets/sheets";
    export * as pdfOutput from "./src/modules/export/pdf-output";
    export * as zipStore from "./src/modules/export/zip-store";
    export * as pdflib from "pdf-lib";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
  });
  const B = require(path.join(out, "bundle.cjs"));
  const P = B.printSetup, S = B.sheets, O = B.pdfOutput, L = B.pdflib;

  const sheet = (id, number, name, placeholder) => ({
    id, number, name, size: "A1", orientation: "landscape",
    viewports: [], placeholder: !!placeholder, createdAt: 0, updatedAt: 0,
  });

  // ── Naming tokens ──────────────────────────────────────────────────
  t("naming: tokens expand, blank tokens collapse separators", () => {
    const ctx = { sheetNumber: "A-101", sheetName: "Floor Plan", project: "Tower", revision: "C02", date: "2026-12-21", index: 3 };
    assert.strictEqual(P.pdfFileName("{sheetNumber} - {sheetName}", ctx), "A-101 - Floor Plan.pdf");
    assert.strictEqual(P.pdfFileName("{project}_{sheetNumber}_Rev{revision}_{date}", ctx), "Tower_A-101_RevC02_2026-12-21.pdf");
    assert.strictEqual(P.pdfFileName("{project} - {sheetNumber}", { ...ctx, project: "" }), "A-101.pdf");
    assert.strictEqual(P.pdfFileName("{sheetNumber} - {sheetName} - {revision}", { ...ctx, revision: "" }), "A-101 - Floor Plan.pdf");
    assert.strictEqual(P.pdfFileName("{index} {sheetNumber}", ctx), "3 A-101.pdf");
    assert.strictEqual(P.pdfFileName("{sheetNumber}.pdf", ctx), "A-101.pdf");
  });
  t("naming: sanitisation (separators, reserved chars, device names, empty)", () => {
    assert.strictEqual(P.sanitizeFileName('A/B\\C:D*E?F"G<H>I|J'), "A-B-C-D-E-F-G-H-I-J");
    assert.strictEqual(P.sanitizeFileName("  ..name..  "), "name");
    assert.strictEqual(P.sanitizeFileName("CON"), "CON-file");
    assert.strictEqual(P.pdfFileName("{sheetName}", { sheetNumber: "A-9", sheetName: "///" }), "A-9.pdf");
    assert.strictEqual(P.pdfFileName("", {}), "sheet.pdf");
    assert.ok(P.sanitizeFileName("x".repeat(300)).length <= 150);
  });
  t("naming: unknown tokens named + expand to nothing; duplicates de-duplicated", () => {
    assert.deepStrictEqual(P.unknownFileNameTokens("{sheetNumber} {bogus} {alsoBad} {bogus}"), ["bogus", "alsoBad"]);
    assert.deepStrictEqual(P.unknownFileNameTokens("{sheetNumber} - {sheetName}"), []);
    assert.strictEqual(P.pdfFileName("{sheetNumber}{bogus}", { sheetNumber: "A-1" }), "A-1.pdf");
    assert.deepStrictEqual(
      P.uniqueFileNames(["A-101.pdf", "a-101.pdf", "A-101.pdf", "B.pdf"]),
      ["A-101.pdf", "a-101-2.pdf", "A-101-3.pdf", "B.pdf"],
    );
  });

  // ── Colour conversion ──────────────────────────────────────────────
  t("colour: convertRgb greyscale/B&W/colour", () => {
    assert.deepStrictEqual(P.convertRgb(1, 0, 0, "colour"), [1, 0, 0]);
    const [g] = P.convertRgb(1, 0, 0, "greyscale");
    assert.ok(Math.abs(g - 0.299) < 1e-9);
    assert.deepStrictEqual(P.convertRgb(0.97, 0.98, 0.99, "black-and-white"), [1, 1, 1]);
    assert.deepStrictEqual(P.convertRgb(0.06, 0.09, 0.16, "black-and-white"), [0, 0, 0]);
    assert.deepStrictEqual(P.convertRgb(0.94, 0.27, 0.27, "black-and-white"), [0, 0, 0]);
  });
  t("colour: content-stream operators convert, strings/hex untouched", () => {
    const src = "q 1 0 0 rg 0 0 1 RG 0.5 g 0.25 G 0 0 0 1 k (1 0 0 rg) Tj <312030> Tj 2 w 1 0 0 1 10 10 cm Q";
    const grey = P.convertContentStreamColours(src, "greyscale");
    assert.ok(grey.includes("0.299 g"), grey);
    assert.ok(grey.includes("0.114 G"), grey);
    assert.ok(grey.includes("0.5 g") && grey.includes("0.25 G"), grey);
    assert.ok(grey.includes("0 g"), grey); // CMYK black
    assert.ok(grey.includes("(1 0 0 rg) Tj"), "literal string rewritten!");
    assert.ok(grey.includes("<312030> Tj"), "hex string rewritten!");
    assert.ok(grey.includes("1 0 0 1 10 10 cm"), "cm matrix rewritten!");
    assert.ok(!/\brg\b|\bRG\b/.test(grey.replace("(1 0 0 rg)", "")), grey);
    const bw = P.convertContentStreamColours("0.97 0.98 0.99 rg 0.06 0.09 0.16 RG", "black-and-white");
    assert.strictEqual(bw, "1 g 0 G");
    assert.strictEqual(P.convertContentStreamColours(src, "colour"), src);
  });

  // ── Fit / zoom ─────────────────────────────────────────────────────
  t("fit/zoom: sheet true size, zoom centred, fit inside target paper", () => {
    const base = P.normalizePrintSettings(null);
    assert.deepStrictEqual(P.printPageTransform(base, { w: 841, h: 594 }),
      { pageWmm: 841, pageHmm: 594, scale: 1, txMm: 0, tyMm: 0 });
    const zoom = P.printPageTransform({ ...base, fitMode: "zoom", zoomPercent: 50 }, { w: 841, h: 594 });
    assert.strictEqual(zoom.scale, 0.5);
    assert.strictEqual(zoom.pageWmm, 841);
    assert.ok(Math.abs(zoom.txMm - 841 / 4) < 1e-9 && Math.abs(zoom.tyMm - 594 / 4) < 1e-9);
    const fit = P.printPageTransform({ ...base, fitMode: "fit", paperSize: "A3" }, { w: 841, h: 594 });
    assert.strictEqual(fit.pageWmm, 420); assert.strictEqual(fit.pageHmm, 297);
    assert.ok(fit.scale < 0.5 && fit.scale > 0.48, String(fit.scale));
    assert.ok(841 * fit.scale <= 420 - 10 + 1e-9 && 594 * fit.scale <= 297 - 10 + 1e-9);
    // Portrait sheet auto-fits portrait; explicit orientation wins.
    const fitP = P.printPageTransform({ ...base, fitMode: "fit", paperSize: "A4" }, { w: 594, h: 841 });
    assert.strictEqual(fitP.pageWmm, 210); assert.strictEqual(fitP.pageHmm, 297);
    const fitL = P.printPageTransform(
      { ...base, fitMode: "fit", paperSize: "A4", paperOrientation: "landscape" }, { w: 594, h: 841 });
    assert.strictEqual(fitL.pageWmm, 297);
  });
  t("settings normalisation: bad values default, zoom clamped", () => {
    const s = P.normalizePrintSettings({ colourMode: "sepia", zoomPercent: 9999, paperSize: "ZZ", fileNamePattern: "  " });
    assert.strictEqual(s.colourMode, "colour");
    assert.strictEqual(s.zoomPercent, 400);
    assert.strictEqual(s.paperSize, "A3");
    assert.strictEqual(s.fileNamePattern, P.DEFAULT_FILE_NAME_PATTERN);
    assert.strictEqual(P.normalizePrintSettings({ zoomPercent: 1 }).zoomPercent, 10);
  });

  // ── Range ──────────────────────────────────────────────────────────
  t("range: all excludes+named placeholders, selected explicit, current, missing named", () => {
    const all = [sheet("1", "A-101", "Plan"), sheet("2", "A-201", "Elev", true), sheet("3", "A-301", "Sect")];
    const rAll = P.resolvePrintRange("all", all, [], null);
    assert.deepStrictEqual(rAll.sheets.map((s) => s.id), ["1", "3"]);
    assert.deepStrictEqual(rAll.skippedPlaceholders.map((s) => s.id), ["2"]);
    const rSel = P.resolvePrintRange("selected", all, ["3", "2", "gone"], null);
    assert.deepStrictEqual(rSel.sheets.map((s) => s.id), ["2", "3"]); // sheet-list order
    assert.deepStrictEqual(rSel.missingIds, ["gone"]);
    const rCur = P.resolvePrintRange("current", all, [], "2");
    assert.deepStrictEqual(rCur.sheets.map((s) => s.id), ["2"]);
    assert.deepStrictEqual(P.resolvePrintRange("current", all, [], null).sheets, []);
  });

  // ── Print sets store + persistence ─────────────────────────────────
  t("print sets: CRUD, unique names, checked refusals", () => {
    S.loadSheetsFromProject([], []);
    const settings = { ...P.normalizePrintSettings(null), colourMode: "greyscale", outputMode: "separate" };
    const a = S.createPrintSet("Issued Set", ["s1", "s2"], settings);
    assert.strictEqual(a.ok, true);
    assert.strictEqual(S.createPrintSet("issued set", [], settings).ok, false);
    assert.strictEqual(S.createPrintSet("  ", [], settings).ok, false);
    assert.strictEqual(S.listPrintSets().length, 1);
    const renamed = S.updatePrintSetChecked(a.def.id, { name: "For Construction" });
    assert.strictEqual(renamed.ok, true);
    assert.strictEqual(S.getPrintSet(a.def.id).name, "For Construction");
    const updated = S.updatePrintSetChecked(a.def.id, { sheetIds: ["s9"] });
    assert.deepStrictEqual(updated.def.sheetIds, ["s9"]);
    assert.strictEqual(S.updatePrintSetChecked("nope", { name: "X" }).ok, false);
    assert.strictEqual(S.deletePrintSet(a.def.id).ok, true);
    assert.strictEqual(S.listPrintSets().length, 0);
    assert.strictEqual(S.deletePrintSet(a.def.id).ok, false);
  });
  t("persistence: sets+settings survive save snapshot → load round-trip, no cross-project leak", () => {
    S.loadSheetsFromProject([], []);
    S.createPrintSet("Set A", ["s1"], { ...P.normalizePrintSettings(null), colourMode: "black-and-white", fileNamePattern: "{project}-{sheetNumber}" });
    S.setPrintSettings({ ...P.normalizePrintSettings(null), fitMode: "fit", paperSize: "A4", zoomPercent: 75 });
    const snap = S.getSheetsForSave();
    assert.strictEqual(snap.printSets.length, 1);
    assert.strictEqual(snap.printSettings.paperSize, "A4");
    // Session mirror carries them too.
    const mirror = JSON.parse(store.get("obs.sheets.v1"));
    assert.strictEqual(mirror.printSets.length, 1);
    assert.strictEqual(mirror.printSettings.fitMode, "fit");
    // New project: cleared.
    S.loadSheetsFromProject([], []);
    assert.strictEqual(S.listPrintSets().length, 0);
    assert.strictEqual(S.getPrintSettings().fitMode, "sheet");
    // Reload the saved project: restored exactly.
    S.loadSheetsFromProject(snap.sheets, snap.titleblocks, snap.viewportTypes, snap.sheetLists, snap.printSets, snap.printSettings);
    assert.strictEqual(S.listPrintSets()[0].name, "Set A");
    assert.strictEqual(S.listPrintSets()[0].settings.colourMode, "black-and-white");
    assert.strictEqual(S.getPrintSettings().zoomPercent, 75);
    // Foreign/corrupt stored sets are dropped, not crashed on.
    S.loadSheetsFromProject([], [], undefined, undefined, [{ id: "x" }, null, { id: "y", name: "Ok", sheetIds: ["a", "a", 5] }], { colourMode: "bogus" });
    assert.deepStrictEqual(S.listPrintSets().map((s) => s.name), ["Ok"]);
    assert.deepStrictEqual(S.listPrintSets()[0].sheetIds, ["a"]);
    assert.strictEqual(S.getPrintSettings().colourMode, "colour");
  });

  // ── Real PDF: bookmarks + colour + fit ─────────────────────────────
  const makeDoc = async () => {
    const doc = await L.PDFDocument.create();
    const font = await doc.embedFont(L.StandardFonts.Helvetica);
    for (const title of ["A-101 - Floor Plan", "A-201 - Elevations"]) {
      const page = doc.addPage([841 * O.MM_TO_PT, 594 * O.MM_TO_PT]);
      page.drawRectangle({ x: 10, y: 10, width: 200, height: 100, color: L.rgb(1, 0, 0), borderColor: L.rgb(0, 0, 1), borderWidth: 2 });
      page.drawText(title, { x: 20, y: 20, font, size: 14, color: L.rgb(0, 0.5, 0) });
    }
    return doc;
  };
  const pageContent = (doc, i) => {
    const arr = doc.getPage(i).node.Contents();
    let text = "";
    const items = arr instanceof L.PDFArray ? Array.from({ length: arr.size() }, (_, k) => arr.lookup(k)) : [doc.context.lookup(arr)];
    for (const item of items) {
      if (item instanceof L.PDFRawStream) text += Buffer.from(L.decodePDFRawStream(item).decode()).toString("latin1");
      else if (item.getContentsString) text += item.getContentsString();
    }
    return text;
  };

  await t("pdf: bookmarks outline with one entry per sheet, UseOutlines", async () => {
    const doc = await makeDoc();
    O.addPdfBookmarks(doc, [
      { pageIndex: 0, title: "A-101 - Floor Plan" },
      { pageIndex: 1, title: "A-201 - Elevations" },
      { pageIndex: 9, title: "ghost" },
    ]);
    const bytes = await doc.save();
    const re = await L.PDFDocument.load(bytes);
    const outlinesRef = re.catalog.get(L.PDFName.of("Outlines"));
    assert.ok(outlinesRef, "no /Outlines in catalog");
    assert.strictEqual(String(re.catalog.get(L.PDFName.of("PageMode"))), "/UseOutlines");
    const outlines = re.context.lookup(outlinesRef);
    assert.strictEqual(outlines.get(L.PDFName.of("Count")).asNumber(), 2);
    let itemRef = outlines.get(L.PDFName.of("First"));
    const titles = [];
    while (itemRef) {
      const item = re.context.lookup(itemRef);
      titles.push(item.get(L.PDFName.of("Title")).decodeText());
      const dest = item.get(L.PDFName.of("Dest"));
      assert.ok(dest instanceof L.PDFArray && dest.size() === 5, "dest malformed");
      itemRef = item.get(L.PDFName.of("Next"));
    }
    assert.deepStrictEqual(titles, ["A-101 - Floor Plan", "A-201 - Elevations"]);
  });
  await t("pdf: greyscale + B&W actually rewrite vector colour operators", async () => {
    const grey = await makeDoc();
    O.applyPrintSettingsToPdf(grey, { ...P.normalizePrintSettings(null), colourMode: "greyscale" },
      [{ w: 841, h: 594 }, { w: 841, h: 594 }]);
    const greyBytes = await grey.save();
    const reGrey = await L.PDFDocument.load(greyBytes);
    const c0 = pageContent(reGrey, 0);
    assert.ok(!/\d rg\b|\d RG\b/.test(c0), "RGB operators survived greyscale: " + c0.slice(0, 200));
    assert.ok(c0.includes("0.299 g"), c0.slice(0, 300));
    const bw = await makeDoc();
    O.applyPrintSettingsToPdf(bw, { ...P.normalizePrintSettings(null), colourMode: "black-and-white" },
      [{ w: 841, h: 594 }, { w: 841, h: 594 }]);
    const reBw = await L.PDFDocument.load(await bw.save());
    const cb = pageContent(reBw, 0);
    assert.ok(!/\d rg\b|\d RG\b/.test(cb), cb.slice(0, 200));
    assert.ok(cb.includes("0 g") || cb.includes("0 G"), cb.slice(0, 300));
    // Colour mode leaves the stream alone.
    const col = await makeDoc();
    O.applyPrintSettingsToPdf(col, P.normalizePrintSettings(null), [{ w: 841, h: 594 }, { w: 841, h: 594 }]);
    const reCol = await L.PDFDocument.load(await col.save());
    assert.ok(pageContent(reCol, 0).includes("1 0 0 rg"));
  });
  await t("pdf: fit-to-A3 resizes page + wraps transform; zoom keeps paper", async () => {
    const fit = await makeDoc();
    O.applyPrintSettingsToPdf(fit,
      { ...P.normalizePrintSettings(null), fitMode: "fit", paperSize: "A3" },
      [{ w: 841, h: 594 }, { w: 841, h: 594 }]);
    const reFit = await L.PDFDocument.load(await fit.save());
    const size = reFit.getPage(0).getSize();
    assert.ok(Math.abs(size.width - 420 * O.MM_TO_PT) < 1, JSON.stringify(size));
    assert.ok(Math.abs(size.height - 297 * O.MM_TO_PT) < 1, JSON.stringify(size));
    assert.ok(/q 0\.48\d* 0 0 0\.48\d* [\d.]+ [\d.]+ cm/.test(pageContent(reFit, 0)),
      pageContent(reFit, 0).slice(0, 200));
    const zoom = await makeDoc();
    O.applyPrintSettingsToPdf(zoom,
      { ...P.normalizePrintSettings(null), fitMode: "zoom", zoomPercent: 50 },
      [{ w: 841, h: 594 }, { w: 841, h: 594 }]);
    const reZoom = await L.PDFDocument.load(await zoom.save());
    const zs = reZoom.getPage(0).getSize();
    assert.ok(Math.abs(zs.width - 841 * O.MM_TO_PT) < 1, JSON.stringify(zs));
    assert.ok(pageContent(reZoom, 0).includes("q 0.500000 0 0 0.500000"));
  });
  t("zip: separate PDFs pack into one valid stored ZIP", () => {
    const zip = B.zipStore.zipStore([
      { name: "A-101 - Floor Plan.pdf", data: new TextEncoder().encode("%PDF-one") },
      { name: "A-201 - Elevations.pdf", data: new TextEncoder().encode("%PDF-two") },
    ]);
    const text = Buffer.from(zip).toString("latin1");
    assert.ok(text.startsWith("PK\x03\x04"));
    assert.ok(text.includes("A-101 - Floor Plan.pdf") && text.includes("A-201 - Elevations.pdf"));
    assert.ok(text.includes("PK\x05\x06"));
  });

  // ── Wiring scans ───────────────────────────────────────────────────
  t("wiring: project document carries printSets/printSettings both ways", () => {
    const projects = read("src/modules/projects/projects.ts");
    // Save + create flushes, plus the Batch 8 Wave 4 template-seeding
    // flush in createProject (seeded print sets land in the document).
    assert.strictEqual((projects.match(/current\.printSets = snap\.printSets;/g) || []).length, 3);
    assert.strictEqual((projects.match(/current\.printSettings = snap\.printSettings;/g) || []).length, 3);
    assert.ok(projects.includes("doc.printSets, doc.printSettings"));
    const types = read("src/modules/projects/types.ts");
    assert.ok(types.includes("printSets?: PrintSetDef[]") && types.includes("printSettings?: PrintSettingsDef"));
  });
  t("wiring: dialogs expose the controls; no fake identity defaults return", () => {
    const panel = read("src/features/print-setup-panel.ts");
    for (const label of ["Print Setup", "Saved print set", "Apply", "Save as new…", "Rename…", "Delete",
      "All sheets", "Selected sheets", "Current sheet", "Publish PDF",
      "Combined PDF (bookmarked)", "Separate PDF per sheet (one ZIP)",
      "Greyscale", "Black &amp; white", "Fit to paper", "Zoom %", "File name pattern", "Preview ("]) {
      assert.ok(panel.includes(label), `print-setup-panel missing "${label}"`);
    }
    const batch = read("src/features/batch-plot-panel.ts");
    for (const label of ["Print Setup", "Apply print set", "Save as print set…", "printSettings"]) {
      assert.ok(batch.includes(label), `batch-plot-panel missing "${label}"`);
    }
    // Identity seeds from Project Info, blank when unset — never invented.
    assert.ok(batch.includes("seedProjectName = project?.name ?? \"\""));
    assert.ok(!/Acme|Example (Project|Client)|Lorem/i.test(batch + read("src/modules/export/batch-plotter.ts")));
    const sheetsPanel = read("src/features/sheets-2d-panel.ts");
    assert.ok(sheetsPanel.includes('mkBtn("Print Setup"'));
    assert.ok(sheetsPanel.includes("openPrintSetupPanel(currentSheetId)"));
  });
  t("wiring: combined pipelines bookmark; separate pipelines zip", () => {
    const sheetPdf = read("src/modules/export/sheet-pdf.ts");
    assert.ok(sheetPdf.includes("addPdfBookmarks(fonts.doc, sheets.map"));
    assert.ok(sheetPdf.includes("downloadPdfZip(files, zipName)"));
    assert.ok(sheetPdf.includes("applyPrintSettingsToPdf"));
    const batch = read("src/modules/export/batch-plotter.ts");
    assert.ok(batch.includes("addPdfBookmarks(fonts.doc, bookmarks)"));
    assert.ok(batch.includes("generateBatchPlotSeparate"));
    assert.ok(batch.includes("downloadPdfZip(files, zipName)"));
    assert.ok(batch.includes('"Cover - Drawing Register"'));
  });
  t("class cross-check: every naming token is documented in the dialog + maturity", () => {
    const panel = read("src/features/print-setup-panel.ts");
    assert.ok(panel.includes("FILE_NAME_TOKENS.map"), "dialog must list tokens from the registry");
    const maturity = read("src/features/feature-maturity.ts");
    for (const tok of P.FILE_NAME_TOKENS) {
      assert.ok(maturity.includes(`{${tok}}`), `feature-maturity missing {${tok}}`);
    }
    assert.ok(!maturity.includes("no sheet-set print setup persistence"),
      "stale Batch 6 limitation still claims no print setup persistence");
  });

  t("boot regression: command registry is TDZ-safe for top-level registerCommand", () => {
    const palette = read("src/features/command-palette.ts");
    assert.ok(palette.includes("openbimstudio.commandRegistry"), "registry must be lazily created (circular-import TDZ blanked the app in Batch 8)");
    assert.ok(!/const (commands|duplicateIds) =/.test(palette), "module-level registry const/wrapper reintroduces the TDZ boot failure");
    assert.ok(palette.includes("commandRegistry().commands.set"), "registerCommand must reach the lazy registry directly");
  });

  console.log(`\nbatch8-wave1-print: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
