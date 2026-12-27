/**
 * Batch 6 Wave 1 — titleblock families/types/logos (audit 53), Project
 * Info + per-sheet parameters (54), placeholder sheets + unique sheet
 * numbering (55).
 *
 * Behavioural where modules are pure/store-level (sheets store,
 * sheet-furniture resolution + layout geometry, project-info registry,
 * register/index — bundled from the real TypeScript); static scans where
 * the surface is DOM/PDF-bound (panels, SVG composer, PDF, batch plotter).
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

// Stores persist to localStorage; stub before requiring the bundle.
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

async function main() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch6w1-"));
  const entry = `
    export * as sheets from "./src/modules/sheets/sheets";
    export * as furniture from "./src/modules/sheets/sheet-furniture";
    export * as registry from "./src/modules/projects/project-info-context";
    export * as register from "./src/modules/sheets/sheet-register";
    export * as index from "./src/modules/sheets/sheet-index";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
  });
  const { sheets: S, furniture: F, registry: R, register: REG, index: IDX } =
    require(path.join(out, "bundle.cjs"));

  const reset = () => { S.loadSheetsFromProject([], []); R.setProjectInfoContext(null); };
  reset();

  // ── Titleblock library seeding ──────────────────────────────────────
  t("library seeds Standard bottom-band, Right Strip, Compact and Studio Strip types", () => {
    const tbs = S.listTitleblocks();
    assert.strictEqual(tbs.length, 4);
    assert.deepStrictEqual(
      tbs.map((x) => x.layout).sort(), ["bottom-band", "compact", "right-strip", "studio-strip"]);
    assert.ok(tbs.every((x) => x.family === "Standard"));
    assert.ok(tbs[0].fields.some((f) => f.key === "client" && f.source === "project.client"));
    assert.ok(tbs[0].fields.some((f) => f.source === "sheet.parameter.drawnBy"));
  });
  t("seeding is idempotent and never reassigns existing sheets", () => {
    const s = S.createSheet({ number: "A-101", name: "Plans" });
    const before = s.titleblockId;
    S.ensureTitleblockLibrary();
    assert.strictEqual(S.listTitleblocks().length, 4);
    assert.strictEqual(S.getSheet(s.id).titleblockId, before);
  });

  // ── Unique numbering ────────────────────────────────────────────────
  t("createSheet auto-uniquifies an explicit duplicate (case-insensitive)", () => {
    const dup = S.createSheet({ number: "a-101", name: "Copy" });
    assert.strictEqual(dup.number, "a-101-2");
    const dup2 = S.createSheet({ number: " A-101 ", name: "Copy 2" });
    assert.strictEqual(dup2.number, "A-101-3");
  });
  t("validateSheetNumber refuses blank and duplicate, allows own number", () => {
    const s = S.listSheets().find((x) => x.number === "A-101");
    assert.strictEqual(S.validateSheetNumber("").ok, false);
    assert.strictEqual(S.validateSheetNumber("a-101").ok, false);
    assert.strictEqual(S.validateSheetNumber("A-101", s.id).ok, true);
    assert.strictEqual(S.validateSheetNumber("A-999").ok, true);
  });
  t("updateSheetChecked refuses a duplicate renumber; updateSheet does not apply it", () => {
    const s = S.createSheet({ number: "A-201", name: "Elevations" });
    const r = S.updateSheetChecked(s.id, { number: "A-101" });
    assert.strictEqual(r.ok, false);
    assert.ok(/already used/.test(r.error));
    assert.strictEqual(S.getSheet(s.id).number, "A-201");
    assert.strictEqual(S.updateSheet(s.id, { number: "a-101" }), false);
    assert.strictEqual(S.getSheet(s.id).number, "A-201");
    assert.strictEqual(S.updateSheetChecked(s.id, { number: " A-202 " }).ok, true);
    assert.strictEqual(S.getSheet(s.id).number, "A-202");
  });
  t("default sheet set never duplicates existing numbers", () => {
    reset();
    S.createSheet({ number: "A-101", name: "Existing" });
    // createDefaultSheetSet only runs on an empty store; the numbering
    // guarantee for its explicit numbers is createSheet's uniquifier.
    for (const n of ["A-001", "A-101", "A-201", "S-101"]) S.createSheet({ number: n });
    const numbers = S.listSheets().map((x) => x.number.toLowerCase());
    assert.strictEqual(new Set(numbers).size, numbers.length);
  });
  t("legacy duplicate numbers are repaired on load, data kept", () => {
    const mk = (id, number) => ({
      id, number, name: id, size: "A1", orientation: "landscape",
      viewports: [], createdAt: 0, updatedAt: 0,
    });
    S.loadSheetsFromProject([mk("s1", "A-101"), mk("s2", "a-101"), mk("s3", "")], []);
    const numbers = S.listSheets().map((x) => x.number.toLowerCase());
    assert.strictEqual(new Set(numbers).size, 3);
    assert.ok(numbers.includes("a-101"));
  });

  // ── Placeholder sheets ──────────────────────────────────────────────
  t("placeholder sheet reserves a number, converts to a real sheet", () => {
    reset();
    const ph = S.createPlaceholderSheet({ number: "A-401", name: "Future Details" });
    assert.strictEqual(ph.placeholder, true);
    assert.strictEqual(ph.viewports.length, 0);
    assert.strictEqual(S.validateSheetNumber("A-401").ok, false, "number reserved");
    assert.strictEqual(S.setSheetPlaceholder(ph.id, false), true);
    assert.ok(!S.getSheet(ph.id).placeholder);
    assert.strictEqual(S.setSheetPlaceholder(ph.id, true), true);
    assert.strictEqual(S.getSheet(ph.id).placeholder, true);
  });
  t("placeholder is marked in identity, rows, register and index", () => {
    const ph = S.listSheets().find((x) => x.placeholder);
    assert.ok(F.sheetIdentityText(ph).includes("(Placeholder)"));
    const tb = S.getTitleblock(ph.titleblockId);
    const rows = F.titleblockRows(tb, ph, "2026-12-21", []);
    assert.strictEqual(rows.find((r) => r.label === "Status").value, "Placeholder");
    const reg = REG.buildDrawingRegister([ph])[0];
    assert.strictEqual(reg.placeholder, true);
    assert.strictEqual(reg.status, "placeholder");
    assert.ok(reg.sheetName.includes("(Placeholder)"));
    const line = IDX.buildSheetIndexLines([ph])[0];
    assert.strictEqual(line.placeholder, true);
    assert.ok(line.text.includes("(PLACEHOLDER)"));
  });

  // ── Titleblock CRUD / assign / delete guard ─────────────────────────
  t("create/duplicate/assign/delete titleblock types", () => {
    reset();
    const sheet = S.createSheet({ number: "A-101", name: "Plans" });
    const custom = S.createTitleblock({
      name: "Consultant Strip", family: "Consultant", layout: "right-strip",
      cloneFromId: sheet.titleblockId,
    });
    assert.strictEqual(custom.family, "Consultant");
    assert.strictEqual(custom.layout, "right-strip");
    assert.ok(custom.fields.length > 0, "cloned fields");
    assert.strictEqual(S.assignTitleblock(sheet.id, custom.id).ok, true);
    assert.strictEqual(S.getSheet(sheet.id).titleblockId, custom.id);
    // In use → delete refused with the sheets named.
    const refused = S.deleteTitleblock(custom.id);
    assert.strictEqual(refused.ok, false);
    assert.ok(refused.error.includes("A-101"));
    const copy = S.duplicateTitleblock(custom.id, "Consultant Strip B");
    assert.ok(copy && copy.id !== custom.id && copy.name === "Consultant Strip B");
    assert.strictEqual(S.deleteTitleblock(copy.id).ok, true);
    assert.strictEqual(S.assignTitleblock(sheet.id, "missing").ok, false);
  });
  t("the last titleblock type cannot be deleted", () => {
    reset();
    // Delete the two unused seeded variants, then the last one refuses.
    const sheet = S.createSheet({ number: "A-101" });
    for (const tb of S.listTitleblocks()) {
      if (tb.id !== sheet.titleblockId) assert.strictEqual(S.deleteTitleblock(tb.id).ok, true);
    }
    assert.strictEqual(S.listTitleblocks().length, 1);
    assert.strictEqual(S.deleteTitleblock(sheet.titleblockId).ok, false);
  });

  // ── Deep cloning / persistence ──────────────────────────────────────
  t("save/load deep-clones sheets, parameters, fields and logo", () => {
    reset();
    const sheet = S.createSheet({
      number: "A-101", name: "Plans",
      parameters: { drawnBy: "AG", customNote: "check grid" },
    });
    const tb = S.createTitleblock({
      name: "Logo TB", logoDataUrl: "data:image/png;base64,iVBORw0KGgo=", logoName: "logo.png",
    });
    S.assignTitleblock(sheet.id, tb.id);
    const snap = S.getSheetsForSave();
    snap.sheets[0].parameters.drawnBy = "MUTATED";
    snap.titleblocks.find((x) => x.id === tb.id).fields[0].value = "MUTATED";
    assert.strictEqual(S.getSheet(sheet.id).parameters.drawnBy, "AG");
    assert.notStrictEqual(S.getTitleblock(tb.id).fields[0].value, "MUTATED");
    const clean = S.getSheetsForSave();
    S.loadSheetsFromProject(clean.sheets, clean.titleblocks);
    const back = S.getSheet(sheet.id);
    assert.strictEqual(back.parameters.customNote, "check grid");
    const backTb = S.getTitleblock(tb.id);
    assert.strictEqual(backTb.logoDataUrl, "data:image/png;base64,iVBORw0KGgo=");
    assert.strictEqual(backTb.logoName, "logo.png");
    // Mutating the loaded copy must not reach the saved snapshot.
    back.parameters.drawnBy = "X";
    assert.strictEqual(clean.sheets[0].parameters.drawnBy, "AG");
  });
  t("cloneSheet/cloneTitleblock are deep", () => {
    const sheet = S.listSheets()[0];
    const c = S.cloneSheet(sheet);
    c.parameters.drawnBy = "Y";
    assert.notStrictEqual(S.getSheet(sheet.id).parameters.drawnBy, "Y");
    const tb = S.listTitleblocks()[0];
    const ct = S.cloneTitleblock(tb);
    ct.fields[0].value = "Y";
    assert.notStrictEqual(S.getTitleblock(tb.id).fields[0].value, "Y");
  });

  // ── Per-sheet parameters ────────────────────────────────────────────
  t("updateSheetParameters merges, trims and deletes blanks", () => {
    const sheet = S.listSheets()[0];
    S.updateSheetParameters(sheet.id, { checkedBy: "  MK ", drawnBy: "" });
    const p = S.getSheet(sheet.id).parameters;
    assert.strictEqual(p.checkedBy, "MK");
    assert.ok(!("drawnBy" in p));
    assert.strictEqual(p.customNote, "check grid", "merge keeps other keys");
  });

  // ── Source resolution ───────────────────────────────────────────────
  const project = {
    name: "Tower A", projectNumber: "PK3-001", client: "ACME",
    phase: "Design", owner: "Studio",
  };
  t("bound fields print Project Info and sheet parameters", () => {
    reset();
    const sheet = S.createSheet({
      number: "A-101", name: "Plans",
      parameters: { drawnBy: "AG", checkedBy: "MK", date: "2026-12-01", status: "IFC" },
    });
    const tb = S.getTitleblock(sheet.titleblockId);
    const rows = F.titleblockRows(tb, sheet, "2026-12-21", ["1:100"], undefined, { project });
    const by = (label) => rows.find((r) => r.label === label)?.value;
    assert.strictEqual(by("Project"), "Tower A");
    assert.strictEqual(by("Project No."), "PK3-001");
    assert.strictEqual(by("Client"), "ACME");
    assert.strictEqual(by("Drawn"), "AG");
    assert.strictEqual(by("Checked"), "MK");
    assert.strictEqual(by("Date"), "2026-12-01");
    assert.strictEqual(by("Status"), "IFC");
    assert.strictEqual(by("Scale"), "1:100");
  });
  t("legacy fields (no source) bind by key; typed Project value wins", () => {
    const sheet = S.listSheets()[0];
    const legacy = {
      id: "legacy", name: "Legacy", size: "A1",
      fields: [
        { key: "project", label: "Project", value: "Typed Name" },
        { key: "client", label: "Client", value: "" },
        { key: "drawn_by", label: "Drawn", value: "OLD" },
        { key: "checked_by", label: "Checked", value: "" },
        { key: "date", label: "Date", value: "" },
        { key: "rev", label: "Rev", value: "2" },
      ],
    };
    S.updateSheetParameters(sheet.id, { drawnBy: "AG" });
    const rows = F.titleblockRows(legacy, S.getSheet(sheet.id), "2026-12-21", [], undefined,
      { project, revisionLabel: "C" });
    const by = (label) => rows.find((r) => r.label === label)?.value;
    assert.strictEqual(by("Project"), "Typed Name", "existing sheets keep printing");
    assert.strictEqual(by("Client"), "ACME");
    assert.strictEqual(by("Drawn"), "AG", "per-sheet parameter beats shared field");
    assert.strictEqual(by("Rev"), "C");
  });
  t("explicit sheet.number binding keeps the row; unbound identity rows drop", () => {
    const sheet = S.listSheets()[0];
    const tb = {
      id: "x", name: "X", size: "A1",
      fields: [
        { key: "sheet_no", label: "Sheet No.", value: "", source: "sheet.number" },
        { key: "sheet_name", label: "Sheet Name", value: "" },
        { key: "custom", label: "Note", value: "fallback", source: "sheet.parameter.missing" },
      ],
    };
    const rows = F.titleblockRows(tb, sheet, "2026-12-21", []);
    assert.strictEqual(rows.find((r) => r.label === "Sheet No.").value, sheet.number);
    assert.ok(!rows.some((r) => r.label === "Sheet Name"));
    assert.strictEqual(rows.find((r) => r.label === "Note").value, "fallback");
  });
  t("registry publishes Project Info to sheet surfaces", () => {
    let seen = null;
    const off = R.onProjectInfoContextChange((ctx) => { seen = ctx; });
    R.setProjectInfoContext(project);
    assert.strictEqual(R.getProjectInfoContext().client, "ACME");
    assert.strictEqual(seen.name, "Tower A");
    off();
    R.setProjectInfoContext(null);
    assert.deepStrictEqual(R.getProjectInfoContext(), {});
  });

  // ── Layout geometry ─────────────────────────────────────────────────
  t("titleblockLayout: bottom-band spans width, right-strip runs down, compact is small", () => {
    const band = F.titleblockLayout(841, 594, { layout: "bottom-band" }, 10);
    assert.strictEqual(band.rect.x, 10);
    assert.strictEqual(band.rect.width, 821);
    assert.strictEqual(band.rect.y + band.rect.height, 584);
    assert.ok(band.logo.width > 0 && band.fields.columns === 2);
    const strip = F.titleblockLayout(841, 594, { layout: "right-strip" }, 10);
    assert.strictEqual(strip.rect.y, 10);
    assert.strictEqual(strip.rect.height, 574);
    assert.ok(strip.drawingRight < strip.rect.x);
    assert.strictEqual(strip.fields.columns, 1);
    const compact = F.titleblockLayout(841, 594, { layout: "compact" }, 10);
    assert.strictEqual(compact.rect.width, 180);
    assert.strictEqual(compact.rect.height, 40);
    assert.strictEqual(compact.rect.x + compact.rect.width, 831);
    const legacy = F.titleblockLayout(841, 594, undefined, 10);
    assert.strictEqual(legacy.layout, "bottom-band", "absent layout = historic band");
  });

  // ── Static surface pins ─────────────────────────────────────────────
  const panel2d = read("src/features/sheets-2d-panel.ts");
  const panel = read("src/features/sheets-panel.ts");
  const composer = read("src/modules/sheets/sheet-composer.ts");
  const pdf = read("src/modules/export/sheet-pdf.ts");
  const plotter = read("src/modules/export/batch-plotter.ts");
  const projectInfo = read("src/features/project-info.ts");

  t("Sheets 2D panel: TB select/layout/logo/placeholder/properties UI", () => {
    for (const needle of [
      "assignTitleblock(sheet.id, tbSelect.value)",
      'mkBtn("+ Placeholder"',
      'mkBtn("Sheet Properties"',
      'mkBtn("New TB"', 'mkBtn("Duplicate TB"', 'mkBtn("Delete TB"',
      'mkBtn("Logo…"', 'mkBtn("Remove Logo"',
      "image/png,image/jpeg",
      "2 * 1024 * 1024",
      "validateSheetNumber(String(v ?? \"\"), sheet.id)",
      "[Placeholder]",
      "onProjectInfoContextChange",
      "confirmPlaceholderExport",
      "sheetRenderLayout(sheet, tbDefEarly",
      "getProjectInfoContext()",
    ]) assert.ok(panel2d.includes(needle), needle);
    assert.ok(!panel2d.includes(".slice(0, 3)"), "all titleblock rows print, not three");
  });
  t("second Sheets panel retired to a delegating facade (Wave 4)", () => {
    // The production list panel's controls live in the canonical
    // panel now; sheets-panel.ts only delegates (see Wave 4 test).
    for (const needle of [
      "toggleSheets2dPanel", "openSheets2dPanel", "isSheets2dPanelVisible",
    ]) assert.ok(panel.includes(needle), needle);
    assert.ok(!panel.includes("obs-sheets__toolbar"), "no duplicate panel UI");
    for (const needle of [
      "[Placeholder]", "validateSheetNumber(String(v ?? \"\"), sheet.id)",
      "createPlaceholderSheet",
    ]) assert.ok(panel2d.includes(needle), needle);
  });
  t("SVG composer draws layout geometry, logo image and placeholder mark", () => {
    for (const needle of [
      "sheetRenderLayout(sheet, tb",
      "<image href=",
      "layout.placeholder",
      "getProjectInfoContext()",
    ]) assert.ok(composer.includes(needle), needle);
  });
  t("PDF embeds PNG/JPEG logo, names unsupported logos, uses shared geometry", () => {
    for (const needle of [
      "drawTitleblockLogo", "embedPng", "embedJpg",
      "sheetRenderLayout(sheet, tb)",
      "getProjectInfoContext()",
    ]) assert.ok(pdf.includes(needle), needle);
  });
  t("batch plotter binds sheet parameters and marks placeholders", () => {
    for (const needle of [
      // Bound titleblock rows carry drawn/checked/etc. (Wave 4);
      // placeholder marking is the shared watermark + cover suffix.
      "titleblockRows(", "drawPlaceholderWatermark",
      '"PLACEHOLDER"', "drawTitleblockLogo", "(Placeholder)",
    ]) assert.ok(plotter.includes(needle), needle);
  });
  t("Project Info save republishes the registry", () => {
    assert.ok(projectInfo.includes("setProjectInfoContext(getCurrentProject())"));
  });

  console.log(`\n=== batch6-wave1: ${pass} passed, ${fail} failed ===`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
