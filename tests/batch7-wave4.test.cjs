/**
 * Batch 7 Wave 4 — schedule placement, splitting, export, images,
 * consolidation (audit 67 remainder, 69).
 *
 * Behavioural on the pure modules (schedule-split, schedule-export,
 * schedule-fields, schedule-sheet-layout, schedule-writeback,
 * schedule-builder — compiled from the real TypeScript); static
 * scans where the surface is DOM-bound (panel dialogs, sheets
 * picker, schedules-ui facade, PDF/SVG image rendering).
 *
 * Load-bearing pins: a split part repeats its group header marked
 * "(continued)", grand totals print on the last part only, a part
 * past a shrunken run is honestly empty, CSV marks group/subtotal
 * rows and quotes properly, the .xlsx is a real OOXML package with
 * numeric cells, a javascript: image reference is refused, and the
 * old Element Schedule modal no longer exists as a second UI.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch7w4-"));
execSync(
  `npx tsc src/modules/schedules/schedule-split.ts src/modules/schedules/schedule-export.ts ` +
    `src/modules/schedules/schedule-fields.ts src/modules/schedules/schedule-sheet-layout.ts ` +
    `src/modules/schedules/schedule-writeback.ts src/modules/schedules/schedule-builder.ts ` +
    `--outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: ROOT, stdio: "inherit" },
);
const find = (n) => {
  const w = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = w(p); if (r) return r; }
      else if (f.name === n) return p;
    }
  };
  return w(out);
};
const split = require(find("schedule-split.js"));
const exp = require(find("schedule-export.js"));
const fields = require(find("schedule-fields.js"));
const layout = require(find("schedule-sheet-layout.js"));
const wb = require(find("schedule-writeback.js"));
const builder = require(find("schedule-builder.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const ta = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const defn = {
  id: "sch-door", name: "Door Schedule", category: "IFCDOOR", levelName: null,
  grouping: [{ key: "level", subtotal: true }],
  columns: [
    { key: "mark", header: "Mark", format: "text", width: 90 },
    { key: "level", header: "Level", format: "text", width: 110 },
    { key: "area", header: "Area", format: "area", unit: "m²", width: 90 },
    { key: "image", header: "Image", format: "image", width: 90 },
    { key: "secret", header: "Secret", format: "text", hidden: true },
  ],
};
const dataRow = (mark, level, area, image = null) => ({
  id: `authored:${mark}`, source: "authored",
  values: { mark, level, area, image, secret: "hidden-value" },
  groupPath: [level], depth: 0,
  link: { kind: "authored", authoredId: mark },
});
const groupHeader = (level) => ({
  id: `group:${level}`, source: "mixed", values: { level },
  groupPath: [level], depth: 0, subtotal: true,
});
const groupFooter = (level, area) => ({
  id: `subtotal:${level}`, source: "mixed",
  values: { level: `Subtotal · ${level}` }, subtotalValues: { area },
  groupPath: [level], depth: 0, subtotal: true,
});
const rows = [
  groupHeader("Level 0"),
  dataRow("D1", "Level 0", 2, PNG),
  dataRow("D2, \"quoted\"", "Level 0", 3),
  groupFooter("Level 0", 5),
  groupHeader("Level 1"),
  dataRow("D3", "Level 1", 4),
  dataRow("D4", "Level 1", 1),
  groupFooter("Level 1", 5),
];
const run = { definition: defn, rows, totals: { area: 10 }, generatedAt: 0 };

// ── Split planning ───────────────────────────────────────────────────
t("split plan: rows-per-part and part-count, refusals honest", () => {
  const byRows = split.planScheduleSplit(4, { rowsPerPart: 3 });
  assert.strictEqual(byRows.ok, true);
  assert.deepStrictEqual(
    byRows.parts.map((p) => [p.index, p.count, p.start, p.rowsPerPart]),
    [[1, 2, 0, 3], [2, 2, 3, 3]],
  );
  const byParts = split.planScheduleSplit(5, { parts: 2 });
  assert.deepStrictEqual(byParts.parts.map((p) => p.start), [0, 3]);
  assert.strictEqual(split.planScheduleSplit(1, { parts: 2 }).ok, false);
  assert.strictEqual(split.planScheduleSplit(4, { rowsPerPart: 4 }).ok, false);
  assert.strictEqual(split.planScheduleSplit(4, { parts: 5 }).ok, false);
  assert.strictEqual(split.schedulePartTitle("Doors", byRows.parts[1]), "Doors (2 of 2)");
});

t("split slice: mid-group part repeats header (continued), footer rides along", () => {
  const parts = split.planScheduleSplit(4, { rowsPerPart: 3 }).parts;
  const p1 = split.sliceSchedulePart(defn, rows, parts[0]);
  assert.deepStrictEqual(
    p1.map((r) => r.id),
    ["group:Level 0", "authored:D1", 'authored:D2, "quoted"', "subtotal:Level 0", "group:Level 1", "authored:D3"],
  );
  const p2 = split.sliceSchedulePart(defn, rows, parts[1]);
  assert.strictEqual(p2[0].values.level, "Level 1 (continued)");
  assert.deepStrictEqual(p2.slice(1).map((r) => r.id), ["authored:D4", "subtotal:Level 1"]);
});

t("split slice: clean group start keeps original header, no (continued)", () => {
  const parts = split.planScheduleSplit(4, { rowsPerPart: 2 }).parts;
  const p2 = split.sliceSchedulePart(defn, rows, parts[1]);
  assert.strictEqual(p2[0].id, "group:Level 1");
  assert.ok(!JSON.stringify(p2).includes("(continued)"));
});

t("split slice: part past a shrunken run is empty (honest placeholder upstream)", () => {
  const part = { index: 3, count: 3, start: 8, rowsPerPart: 4 };
  assert.deepStrictEqual(split.sliceSchedulePart(defn, rows, part), []);
});

// ── Layout: part title, totals, image ────────────────────────────────
t("layout: part title override + totals only when showTotals", () => {
  const part = { index: 1, count: 2, start: 0, rowsPerPart: 3 };
  const sliced = split.sliceSchedulePart(defn, rows, part);
  const noTotals = layout.layoutScheduleTable(
    { ...defn, showTotals: false }, { rows: sliced, totals: run.totals },
    undefined, { title: "Door Schedule (1 of 2)" },
  );
  assert.strictEqual(noTotals.title, "Door Schedule (1 of 2)");
  assert.strictEqual(noTotals.hasTotals, false);
  const withTotals = layout.layoutScheduleTable(defn, run);
  assert.strictEqual(withTotals.hasTotals, true);
  assert.ok(withTotals.totalsCells[0].includes("Grand total (4 rows)"));
});

t("layout: image column fixed width, taller rows, imageCells, no ref text", () => {
  const lay = layout.layoutScheduleTable(defn, run);
  const imgCol = lay.cols.find((c) => c.key === "image");
  assert.strictEqual(imgCol.widthMM, layout.SCHEDULE_IMAGE_COL_MM);
  assert.strictEqual(imgCol.numeric, false);
  const d1 = lay.rows.find((r) => r.cells[0] === "D1");
  assert.strictEqual(d1.heightMM, layout.SCHEDULE_IMAGE_ROW_H_MM);
  assert.strictEqual(d1.imageCells[3], PNG);
  assert.strictEqual(d1.cells[3], "");
  const scene = layout.buildScheduleSceneFromRun(defn, run);
  const images = Object.values(scene.layers).flat().filter((e) => e.kind === "image");
  assert.strictEqual(images.length, 1);
  assert.strictEqual(images[0].href, PNG);
  assert.ok(images[0].w > 0 && images[0].h > 0);
});

t("layout: empty split part states the reason", () => {
  const lay = layout.layoutScheduleTable(
    defn, { rows: [], totals: {} }, undefined,
    { title: "Door Schedule (3 of 3)", emptyMessage: "Part 3 of 3 has no rows." },
  );
  assert.strictEqual(lay.rows[0].cells[0], "Part 3 of 3 has no rows.");
});

// ── Image field resolution + write-back ──────────────────────────────
t("image field: image/photo/thumbnail, sanitized, blank when absent", () => {
  assert.strictEqual(fields.resolveImageValue([{ photo: "https://x.test/a.jpg" }]), "https://x.test/a.jpg");
  assert.strictEqual(fields.resolveImageValue([{ Thumbnail: PNG }]), PNG);
  assert.strictEqual(fields.resolveImageValue([{ image: "javascript:alert(1)" }]), null);
  assert.strictEqual(fields.resolveImageValue([{ image: "file:///etc/passwd" }]), null);
  assert.strictEqual(fields.resolveImageValue([{}]), null);
  const values = {};
  fields.attachImageColumns(values, defn.columns, [{ properties: undefined, image: PNG }]);
  assert.strictEqual(values.image, PNG);
  assert.ok(builder.listColumnTemplates().some((c) => c.key === "image" && c.format === "image"));
  assert.strictEqual(builder.getColumnTemplate("image").format, "image");
});

t("image write-back: editable, writes properties.image, refuses non-image", () => {
  const col = { key: "image", header: "Image", format: "image" };
  const row = dataRow("D1", "Level 0", 2);
  assert.strictEqual(wb.cellEditability(defn, row, col).editable, true);
  const el = { id: "d1", name: "Door", properties: {} };
  assert.strictEqual(wb.applyAuthoredCellEdit(el, "image", "https://x.test/d.png").ok, true);
  assert.strictEqual(el.properties.image, "https://x.test/d.png");
  const bad = wb.applyAuthoredCellEdit(el, "image", "javascript:alert(1)");
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(el.properties.image, "https://x.test/d.png", "refusal changes nothing");
  assert.strictEqual(wb.applyAuthoredCellEdit(el, "image", "").ok, true);
  assert.ok(!("image" in el.properties));
});

// ── CSV export ───────────────────────────────────────────────────────
t("csv: title, headers with units, marked group/subtotal/total, quoting, hidden dropped", () => {
  const csv = exp.scheduleRunToCsv(defn, run);
  assert.ok(csv.startsWith("﻿Door Schedule\r\n"));
  assert.ok(csv.includes("Row,Mark,Level,Area (m²),Image"));
  assert.ok(!csv.includes("Secret") && !csv.includes("hidden-value"));
  assert.ok(csv.includes("Group,,Level 0,,"));
  assert.ok(csv.includes(',"D2, ""quoted""",Level 0,3.000,'));
  assert.ok(csv.includes("Subtotal,,Subtotal · Level 0,5.000,"));
  assert.ok(csv.includes("Grand total,Grand total (4 rows),,10.000,"));
  assert.ok(csv.includes(PNG), "image reference exports as text");
});

// ── Excel export ─────────────────────────────────────────────────────
ta("xlsx: real OOXML package, numeric cells, marked rows, frozen header", async () => {
  const bytes = exp.scheduleRunToXlsx(defn, run);
  assert.strictEqual(bytes[0], 0x50); // PK zip
  assert.strictEqual(bytes[1], 0x4b);
  const JSZip = require(path.join(ROOT, "node_modules/jszip"));
  const zip = await JSZip.loadAsync(bytes);
  for (const name of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml",
    "xl/_rels/workbook.xml.rels", "xl/worksheets/sheet1.xml", "xl/styles.xml"]) {
    assert.ok(zip.file(name), `missing ${name}`);
  }
  const sheet = await zip.file("xl/worksheets/sheet1.xml").async("string");
  assert.ok(sheet.includes("Door Schedule"));
  assert.ok(sheet.includes("Area (m²)"));
  assert.ok(sheet.includes("<v>2</v>"), "raw numeric cell");
  assert.ok(sheet.includes("<v>10</v>"), "grand total numeric");
  assert.ok(sheet.includes("Subtotal") && sheet.includes("Grand total"));
  assert.ok(sheet.includes('state="frozen"'));
  assert.ok(!sheet.includes("hidden-value"));
  const workbook = await zip.file("xl/workbook.xml").async("string");
  assert.ok(workbook.includes('name="Door Schedule"'));
  assert.strictEqual(exp.scheduleExportFilename("Door Schedule", "xlsx"), "Door-Schedule.xlsx");
  assert.strictEqual(exp.xlsxColumnName(27), "AB");
});

// ── Static scans: DOM surfaces ───────────────────────────────────────
t("panel: sheet picker, sized 1:1 placement, split + export buttons, image cell", () => {
  const panel = read("src/features/schedules-panel.ts");
  assert.ok(panel.includes("openPlaceDialog") && panel.includes("＋ New sheet…"));
  assert.ok(panel.includes("findFreeViewportSpot"));
  assert.ok(panel.includes('fitMode: "scale"'));
  assert.ok(!panel.includes("width: 300,\n    height: 200"), "fixed 300x200 first-sheet drop is gone");
  assert.ok(panel.includes('"Split…"') && panel.includes("planScheduleSplit"));
  assert.ok(panel.includes('"Export CSV"') && panel.includes('"Export Excel"'));
  assert.ok(panel.includes("scheduleRunToCsv") && panel.includes("scheduleRunToXlsx"));
  assert.ok(panel.includes("(image could not load)") && panel.includes("(no image)"));
  assert.ok(panel.includes("ensureScheduleView"));
});

t("sheets panel: saved schedules in picker, schedule fitMode, no stale scene cache", () => {
  const sheets = read("src/features/sheets-2d-panel.ts");
  assert.ok(sheets.includes("schedule-def:"));
  assert.ok(sheets.includes('isLegend || isSchedule ? { fitMode: "scale" as const }'));
  assert.ok(sheets.includes('viewDef.kind !== "schedule"'));
});

t("consolidation: schedules-ui delegates, no second modal table", () => {
  const ui = read("src/features/schedules-ui.ts");
  assert.ok(ui.includes("toggleSchedules") && ui.includes("isSchedulesVisible"));
  assert.ok(!ui.includes("obs-schedule-body"), "old modal table removed");
  assert.ok(!ui.includes("Total Area / Length"));
  const main = read("src/main.ts");
  assert.ok(main.includes("setupSchedulesUI"), "entry point preserved");
});

t("image rendering: SVG <image>, PDF embed + stated placeholder", () => {
  assert.ok(read("src/modules/views/renderers/svg.ts").includes('case "image"'));
  const pdf = read("src/modules/export/pdf.ts");
  assert.ok(pdf.includes("embedSceneImages") && pdf.includes("[image:"));
  assert.ok(read("src/modules/export/sheet-pdf.ts").includes("embedSceneImages(doc, scene)"));
  assert.ok(read("src/modules/export/batch-plotter.ts").includes("embedSceneImages(doc, scene)"));
});

t("generator view: part slice from current run, totals last part only", () => {
  const gen = read("src/modules/views/generators/schedule.ts");
  assert.ok(gen.includes("sliceSchedulePart"));
  assert.ok(gen.includes("showTotals: false"));
  assert.ok(gen.includes("Re-split it from the Schedules panel"));
});

t("generator: zero takeoff never overwrites polygon area (authored areas)", () => {
  const gen = read("src/modules/schedules/schedule-generator.ts");
  assert.ok(gen.includes("t.area > 0 || values.area === undefined"));
});

t("ai create_schedule: kind/key/embedded/material exposed", () => {
  const ai = read("src/features/ai-tools.ts");
  assert.ok(ai.includes('enum: ["standard", "key", "material"]'));
  assert.ok(ai.includes("keySchedule: args.keySchedule"));
  assert.ok(ai.includes("materialTakeoff: args.materialTakeoff"));
});

(async () => {
  // ta() above is async; give it a tick to settle before reporting.
  await new Promise((r) => setTimeout(r, 50));
  console.log(`\nbatch7-wave4: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
