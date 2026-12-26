/**
 * Batch 7 Wave 2 — schedule editor + formatting on sheets (audit 66, 67).
 *
 * Behavioural on the pure modules (schedule-editor, schedule-display,
 * schedule-sheet-layout, schedule-store, schedule-builder — compiled
 * from the real TypeScript); static scans where the surface is
 * DOM/generator bound (editor dialog, generator ordering).
 *
 * The load-bearing pins: panel and sheet evaluate conditional rules
 * through the one shared function; defaults reproduce the previous
 * cell text byte-for-byte; a filter that excludes everything is
 * never reported as "no elements".
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch7w2-"));
execSync(
  `npx tsc src/modules/schedules/schedule-editor.ts src/modules/schedules/schedule-display.ts ` +
    `src/modules/schedules/schedule-sheet-layout.ts src/modules/schedules/schedule-store.ts ` +
    `src/modules/schedules/schedule-builder.ts ` +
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
const ed = require(find("schedule-editor.js"));
const disp = require(find("schedule-display.js"));
const layout = require(find("schedule-sheet-layout.js"));
const store = require(find("schedule-store.js"));
const builder = require(find("schedule-builder.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

// ── Condition semantics (shared by filters + conditional rules) ─────
t("conditionMatches: every operator, panel semantics preserved", () => {
  const m = ed.conditionMatches;
  assert.strictEqual(m("eq", "Level 1", "level 1"), true, "eq is case-insensitive text");
  assert.strictEqual(m("eq", 60, "60"), true);
  assert.strictEqual(m("neq", "60", "30"), true);
  assert.strictEqual(m("contains", "Fire 60 min", "60"), true);
  assert.strictEqual(m("gt", 5, "3"), true);
  assert.strictEqual(m("gte", 3, 3), true);
  assert.strictEqual(m("lt", "2.5", 3), true);
  assert.strictEqual(m("lte", 3, 3), true);
  assert.strictEqual(m("gt", "abc", 3), false, "non-numeric never passes a numeric test");
  assert.strictEqual(m("gt", null, 3), false);
  assert.strictEqual(m("empty", null), true);
  assert.strictEqual(m("empty", ""), true);
  assert.strictEqual(m("empty", 0), false, "zero is a value, not empty");
  assert.strictEqual(m("notempty", "x"), true);
  assert.strictEqual(m("notempty", null), false);
});

// ── Filters (audit 66) ──────────────────────────────────────────────
t("filters: AND semantics, param fields, case-insensitive keys, excluded count", () => {
  const rows = [
    { values: { name: "D1", level: "Level 1", "param:FireRating": "60", area: 2 } },
    { values: { name: "D2", level: "Level 1", "param:FireRating": "30", area: 3 } },
    { values: { name: "D3", level: "Level 2", "param:FireRating": "60", area: 4 } },
    { values: { name: "D4", level: "Level 1", "param:FireRating": null, area: 5 } },
  ];
  const both = ed.applyScheduleFilters(rows, [
    { field: "Level", op: "eq", value: "Level 1" },
    { field: "param:FireRating", op: "eq", value: "60" },
  ]);
  assert.deepStrictEqual(both.rows.map((r) => r.values.name), ["D1"], "AND + param + case-insensitive");
  assert.strictEqual(both.excluded, 3);
  const numeric = ed.applyScheduleFilters(rows, [{ field: "area", op: "gte", value: 3 }]);
  assert.deepStrictEqual(numeric.rows.map((r) => r.values.name), ["D2", "D3", "D4"]);
  const empty = ed.applyScheduleFilters(rows, [{ field: "param:FireRating", op: "empty" }]);
  assert.deepStrictEqual(empty.rows.map((r) => r.values.name), ["D4"], "missing param is blank, filterable");
  const none = ed.applyScheduleFilters(rows, undefined);
  assert.strictEqual(none.rows.length, 4);
  assert.strictEqual(none.excluded, 0);
  const all = ed.applyScheduleFilters(rows, [{ field: "level", op: "eq", value: "Level 99" }]);
  assert.strictEqual(all.rows.length, 0);
  assert.strictEqual(all.excluded, 4, "excluded count drives the honest empty state");
});

// ── Conditional formatting evaluation ───────────────────────────────
t("conditionalCellStyle: cell rule, whole-row, every-cell, first match wins", () => {
  const values = { mark: "D1", fireRating: "60", lineCost: 9000 };
  const cell = [{ id: "a", column: "fireRating", op: "contains", value: "60", bg: "#fecaca", fg: "#991b1b" }];
  assert.deepStrictEqual(ed.conditionalCellStyle(cell, values, "fireRating"),
    { bg: "#fecaca", fg: "#991b1b" });
  assert.strictEqual(ed.conditionalCellStyle(cell, values, "mark"), null,
    "a cell rule does not leak to other columns");
  const whole = [{ id: "b", column: "lineCost", op: "gt", value: 5000, bg: "#fde68a", wholeRow: true }];
  assert.deepStrictEqual(ed.conditionalCellStyle(whole, values, "mark"), { bg: "#fde68a" },
    "whole-row colours every cell when the tested field matches");
  assert.strictEqual(
    ed.conditionalCellStyle(whole, { ...values, lineCost: 10 }, "mark"), null);
  const star = [{ id: "c", column: "*", op: "empty", bg: "#e5e7eb" }];
  assert.deepStrictEqual(ed.conditionalCellStyle(star, { mark: "" }, "mark"), { bg: "#e5e7eb" },
    '"*" tests each cell\'s own value');
  assert.strictEqual(ed.conditionalCellStyle(star, values, "mark"), null);
  const two = [...cell, { id: "d", column: "fireRating", op: "notempty", bg: "#bbf7d0" }];
  assert.strictEqual(ed.conditionalCellStyle(two, values, "fireRating").bg, "#fecaca",
    "first matching rule wins");
  assert.strictEqual(ed.conditionalCellStyle(undefined, values, "mark"), null);
  assert.strictEqual(ed.conditionalCellStyle([], values, "mark"), null);
});

t("parseScheduleColor: hex/rgb/rgba normalized for sheet renderers, junk refused", () => {
  assert.deepStrictEqual(ed.parseScheduleColor("#FCA5A5"), { color: "#fca5a5", opacity: 1 });
  assert.deepStrictEqual(ed.parseScheduleColor("#fca"), { color: "#ffccaa", opacity: 1 });
  assert.deepStrictEqual(ed.parseScheduleColor("rgba(239,68,68,.15)"),
    { color: "#ef4444", opacity: 0.15 }, "template tints survive to paper");
  assert.deepStrictEqual(ed.parseScheduleColor("rgb(1, 2, 3)"), { color: "#010203", opacity: 1 });
  assert.strictEqual(ed.parseScheduleColor("red"), null);
  assert.strictEqual(ed.parseScheduleColor("transparent"), null);
  assert.strictEqual(ed.parseScheduleColor(undefined), null);
  assert.strictEqual(ed.parseScheduleColor("url(javascript:x)"), null);
});

// ── Calculated fields ───────────────────────────────────────────────
t("makeCalculatedColumn: valid builds, invalid refused with reason, keys unique", () => {
  const ok = ed.makeCalculatedColumn({
    header: "Net area", expression: "[Area] * 0.85", unit: "m²", takenKeys: ["area"],
  });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.column.key, "calc:net-area");
  assert.strictEqual(ok.column.format, "formula");
  assert.strictEqual(ok.column.formula, "[Area] * 0.85");
  assert.strictEqual(ok.column.unit, "m²");
  const dupe = ed.makeCalculatedColumn({
    header: "Net area", expression: "1", takenKeys: ["calc:net-area"],
  });
  assert.strictEqual(dupe.column.key, "calc:net-area-2");
  const edit = ed.makeCalculatedColumn({
    header: "Renamed", expression: "[Qty] * 2", existingKey: "calc:net-area",
  });
  assert.strictEqual(edit.column.key, "calc:net-area", "editing keeps the key (filters/sort stay bound)");
  for (const bad of [
    { header: "", expression: "1" },
    { header: "X", expression: "  " },
    { header: "X", expression: "[Area] *" },
    { header: "X", expression: "[Area" },
    { header: "X", expression: "((1)" },
  ]) {
    const r = ed.makeCalculatedColumn(bad);
    assert.strictEqual(r.ok, false, JSON.stringify(bad));
    assert.ok(r.error.length > 3, "refusal carries a reason: " + r.error);
  }
});

// ── Per-column format: defaults byte-for-byte, overrides honoured ───
t("formatScheduleValue defaults are byte-for-byte the pre-Wave-2 output", () => {
  const f = disp.formatScheduleValue;
  const pin = [
    [{ format: "length", unit: "m" }, 3.81, "3.810"],
    [{ format: "area", unit: "m²" }, 12.5, "12.500"],
    [{ format: "volume", unit: "m³" }, 1.23456, "1.235"],
    [{ format: "number" }, 1.23456, "1.235"],
    [{ format: "formula", unit: "t" }, 2.5, "2.500"],
    [{ format: "count" }, 3.6, "4"],
    [{ format: "currency", unit: "$" }, 12.5, "12.50"],
    [{ format: "percent" }, 12.34, "12.3%"],
    [{ format: "text" }, "abc", "abc"],
    [{ format: "date" }, "2026-12-21", "2026-12-21"],
    [{ format: "length" }, null, ""],
    [{ format: "count" }, "abc", "abc"],
  ];
  for (const [col, v, want] of pin) assert.strictEqual(f(col, v), want, JSON.stringify(col));
  assert.strictEqual(disp.scheduleHeaderText({ header: "Width", format: "length", unit: "m" }), "Width (m)");
  assert.strictEqual(disp.scheduleHeaderText({ header: "Rate", format: "currency", unit: "$" }), "Rate ($)");
});

t("per-column decimals / prefix / suffix / unit label override", () => {
  const f = disp.formatScheduleValue;
  assert.strictEqual(f({ format: "area", unit: "m²", decimals: 1 }, 12.56), "12.6");
  assert.strictEqual(f({ format: "area", unit: "m²", decimals: 0 }, 12.56), "13");
  assert.strictEqual(f({ format: "currency", decimals: 0 }, 12.5), "13");
  assert.strictEqual(f({ format: "percent", decimals: 2 }, 12.345), "12.35%");
  assert.strictEqual(f({ format: "count", decimals: 2 }, 3), "3.00");
  assert.strictEqual(f({ format: "length", unit: "m", decimals: 9 }, 1.5), "1.500000",
    "decimals clamp to 6");
  assert.strictEqual(f({ format: "currency", prefix: "€" }, 12.5), "€12.50");
  assert.strictEqual(f({ format: "number", suffix: " kg" }, 2.5), "2.500 kg");
  assert.strictEqual(f({ format: "currency", prefix: "€" }, null), "",
    "empty cell stays empty — no dangling symbol");
  assert.strictEqual(f({ format: "text", prefix: "«", suffix: "»" }, "D1"), "«D1»");
  const US = { length: "ft-in", area: "ft2", volume: "ft3" };
  assert.strictEqual(f({ format: "length", unit: "m", decimals: 1 }, 3.81, US), `12'-6"`,
    "decimals do not apply to ft-in text");
  assert.strictEqual(
    disp.scheduleHeaderText({ header: "Area", format: "area", unit: "m²", unitOverride: "sqm" }),
    "Area (sqm)", "unit label override replaces the label");
  assert.strictEqual(
    disp.scheduleHeaderText({ header: "Area", format: "area", unit: "m²", unitOverride: "" }),
    "Area", "empty override hides the label");
  assert.strictEqual(f({ format: "area", unit: "m²", unitOverride: "sqm" }, 12.5), "12.500",
    "override is a label only — the value is not converted");
});

t("scheduleColumnAlign: override wins, defaults text-left / numeric-right", () => {
  assert.strictEqual(disp.scheduleColumnAlign({ format: "text" }), "left");
  assert.strictEqual(disp.scheduleColumnAlign({ format: "date" }), "left");
  assert.strictEqual(disp.scheduleColumnAlign({ format: "area" }), "right");
  assert.strictEqual(disp.scheduleColumnAlign({ format: "text", align: "center" }), "center");
  assert.strictEqual(disp.scheduleColumnAlign({ format: "area", align: "left" }), "left");
  assert.strictEqual(disp.scheduleColumnAlign({ format: "area", align: "sideways" }), "right",
    "junk alignment falls back to the default");
});

// ── Sheet layout: conditional fills, alignment, width, empty state ──
const sheetDef = {
  id: "s1", name: "Doors", category: "IFCDOOR", levelName: null, showTotals: true,
  columns: [
    { key: "mark", header: "Mark", format: "text", width: 120 },
    { key: "fireRating", header: "Fire rating", format: "text", width: 120 },
    { key: "lineCost", header: "Total", format: "currency", width: 120 },
  ],
  conditionalFormatting: [
    { id: "fire-60", column: "fireRating", op: "contains", value: "60",
      bg: "rgba(239,68,68,.15)", fg: "#fca5a5" },
    { id: "cost-top", column: "lineCost", op: "gt", value: 5000,
      bg: "rgba(245,158,11,.15)", fg: "#fbbf24", wholeRow: true },
  ],
};
const sheetRun = {
  rows: [
    { id: "r1", source: "authored", values: { mark: "D01", fireRating: "60", lineCost: 100 } },
    { id: "r2", source: "authored", values: { mark: "D02", fireRating: "30", lineCost: 9000 } },
    { id: "g1", source: "mixed", subtotal: true, depth: 0,
      values: { mark: "Subtotal" }, subtotalValues: { lineCost: 9100 } },
  ],
  totals: { lineCost: 9100 },
};

t("sheet layout carries conditional styles; subtotal rows unstyled like the panel", () => {
  const L = layout.layoutScheduleTable(sheetDef, sheetRun);
  assert.deepStrictEqual(L.rows[0].cellStyles[1], { bg: "rgba(239,68,68,.15)", fg: "#fca5a5" });
  assert.strictEqual(L.rows[0].cellStyles[0], undefined, "cell rule does not leak");
  assert.deepStrictEqual(L.rows[1].cellStyles[0], { bg: "rgba(245,158,11,.15)", fg: "#fbbf24" },
    "whole-row rule styles every cell");
  assert.deepStrictEqual(L.rows[1].cellStyles[2], { bg: "rgba(245,158,11,.15)", fg: "#fbbf24" });
  assert.strictEqual(L.rows[2].cellStyles, undefined, "subtotal rows carry no conditional style");
});

t("sheet scene draws conditional fills (hex + opacity) and text colours", () => {
  const scene = layout.buildScheduleSceneFromRun(sheetDef, sheetRun);
  const fills = scene.layers.project.filter((e) => e.kind === "polyline" && e.fill);
  const fire = fills.find((e) => e.fill.color === "#ef4444");
  assert.ok(fire, "fire-rating fill present as hex");
  assert.strictEqual(fire.fill.opacity, 0.15, "rgba tint keeps its opacity on paper");
  const cost = fills.filter((e) => e.fill.color === "#f59e0b");
  assert.strictEqual(cost.length, 3, "whole-row rule fills all three cells");
  const texts = scene.layers.symbols.filter((e) => e.kind === "text");
  assert.strictEqual(texts.find((e) => e.text === "60").color, "#fca5a5", "fg colour on sheet");
  assert.strictEqual(texts.find((e) => e.text === "D02").color, "#fbbf24");
  assert.strictEqual(texts.find((e) => e.text === "D01").color, "#111827", "unstyled cell keeps ink");
});

t("sheet: widthMM override honoured and clamped; alignment anchors", () => {
  const def = {
    ...sheetDef, conditionalFormatting: undefined,
    columns: [
      { key: "mark", header: "Mark", format: "text", widthMM: 42 },
      { key: "area", header: "Area", format: "area", unit: "m²", align: "center", widthMM: 500 },
      { key: "count", header: "Qty", format: "count", align: "left", widthMM: 2 },
    ],
  };
  const run = { rows: [{ id: "r", source: "authored", values: { mark: "D1", area: 2, count: 3 } }], totals: {} };
  const cols = layout.columnWidthsMM(def, run);
  assert.strictEqual(cols[0].widthMM, 42, "exact paper width");
  assert.strictEqual(cols[1].widthMM, 160, "clamped to printable max");
  assert.strictEqual(cols[2].widthMM, 8, "clamped to printable min");
  assert.strictEqual(cols[1].align, "center");
  const scene = layout.buildScheduleSceneFromRun(def, run);
  const texts = scene.layers.symbols.filter((e) => e.kind === "text");
  assert.strictEqual(texts.find((e) => e.text === "2.000").anchor, "middle", "centred numeric cell");
  assert.strictEqual(texts.find((e) => e.text === "3").anchor, "start", "left-aligned count");
  assert.strictEqual(texts.find((e) => e.text === "D1").anchor, "start", "default text alignment unchanged");
});

t("sheet: per-column format reaches cells, subtotals and grand total", () => {
  const def = {
    ...sheetDef, conditionalFormatting: undefined,
    columns: [
      { key: "mark", header: "Mark", format: "text" },
      { key: "lineCost", header: "Total", format: "currency", decimals: 0, prefix: "€", unitOverride: "" },
    ],
  };
  const L = layout.layoutScheduleTable(def, sheetRun);
  assert.strictEqual(L.cols[1].header, "Total", "unit label hidden");
  assert.strictEqual(L.rows[0].cells[1], "€100");
  assert.strictEqual(L.rows[2].cells[1], "€9100", "subtotal formatted the same");
  assert.strictEqual(L.totalsCells[1], "€9100", "grand total formatted the same");
});

t("sheet empty state distinguishes filtered-out from no elements", () => {
  const filtered = layout.layoutScheduleTable(
    { ...sheetDef, filters: [{ field: "level", op: "eq", value: "Level 99" }] },
    { rows: [], totals: {}, filteredOutCount: 7 },
  );
  assert.strictEqual(filtered.rows[0].cells[0], "0 rows — filters exclude everything (7 excluded).");
  const bare = layout.layoutScheduleTable(sheetDef, { rows: [], totals: {} });
  assert.strictEqual(bare.rows[0].cells[0], "No elements in this category.");
  const filteredButEmptyModel = layout.layoutScheduleTable(
    { ...sheetDef, filters: [{ field: "level", op: "eq", value: "Level 99" }] },
    { rows: [], totals: {}, filteredOutCount: 0 },
  );
  assert.strictEqual(filteredButEmptyModel.rows[0].cells[0], "No elements in this category.",
    "filters over an empty model are still honestly 'no elements'");
});

// ── Store sanitize (import / project restore) ───────────────────────
t("store normalize sanitizes editor state, drops malformed entries whole", () => {
  const good = store.normalizeStoredSchedule({
    name: "X", category: "IFCDOOR",
    columns: [
      { key: "mark", header: "Mark", format: "text", decimals: 99, align: "sideways",
        widthMM: -5, prefix: 42, hidden: "yes" },
      { key: "area", header: "Area", format: "area", decimals: 2, align: "center",
        widthMM: 30, prefix: "", unitOverride: "sqm", hidden: true },
    ],
    filters: [
      { field: "level", op: "eq", value: "Level 1" },
      { field: "param:FireRating", op: "contains", value: "60" },
      { field: "", op: "eq" },
      { field: "area", op: "between", value: 3 },
      "junk",
    ],
    conditionalFormatting: [
      { column: "fireRating", op: "contains", value: "60", bg: "#fecaca", wholeRow: true },
      { column: "x", op: "nope" },
    ],
    sortKeys: [
      { key: "level", dir: "asc" }, { key: "mark", dir: "desc" },
      { key: "area", dir: "sideways" },
    ],
    grouping: [
      { key: "level", subtotal: false, header: false },
      { key: "classification", bucket: "classificationGroup" },
      { key: "x", bucket: "evil" },
      { nope: true },
    ],
  });
  assert.deepStrictEqual(good.filters, [
    { field: "level", op: "eq", value: "Level 1" },
    { field: "param:FireRating", op: "contains", value: "60" },
  ]);
  assert.deepStrictEqual(good.conditionalFormatting, [
    { id: "rule-1", column: "fireRating", op: "contains", value: "60", bg: "#fecaca", wholeRow: true },
  ]);
  assert.deepStrictEqual(good.sortKeys, [
    { key: "level", dir: "asc" }, { key: "mark", dir: "desc" },
  ]);
  assert.deepStrictEqual(good.grouping, [
    { key: "level", subtotal: false, header: false },
    { key: "classification", bucket: "classificationGroup" },
    { key: "x" },
  ], "bucket/header/subtotal survive; junk bucket dropped, level kept");
  const [bad, okCol] = good.columns;
  assert.strictEqual(bad.decimals, 6, "decimals clamped");
  assert.strictEqual(bad.align, undefined);
  assert.strictEqual(bad.widthMM, undefined);
  assert.strictEqual(bad.prefix, undefined);
  assert.strictEqual(bad.hidden, undefined);
  assert.deepStrictEqual(
    { d: okCol.decimals, a: okCol.align, w: okCol.widthMM, u: okCol.unitOverride, h: okCol.hidden },
    { d: 2, a: "center", w: 30, u: "sqm", h: true });

  const malformed = store.normalizeStoredSchedule({
    name: "Y", category: null, columns: [],
    filters: "level=1", conditionalFormatting: 42, sortKeys: {}, grouping: "level",
  });
  assert.strictEqual(malformed.filters, undefined);
  assert.strictEqual(malformed.conditionalFormatting, undefined);
  assert.strictEqual(malformed.sortKeys, undefined);
  assert.strictEqual(malformed.grouping, undefined);
});

// ── Builder ─────────────────────────────────────────────────────────
t("builder: scheduleFilters land sanitized; legacy filters stay conditional rules", () => {
  const def = builder.buildSchedule({
    name: "Filtered doors", category: "IFCDOOR",
    scheduleFilters: [
      { field: "level", op: "eq", value: "Level 1" },
      { field: "area", op: "between", value: 3 },
    ],
    filters: [{ id: "r", column: "fireRating", op: "contains", value: "60", bg: "#fecaca" }],
  });
  assert.deepStrictEqual(def.filters, [{ field: "level", op: "eq", value: "Level 1" }]);
  assert.strictEqual(def.conditionalFormatting.length, 1);
  const plain = builder.buildSchedule({ name: "Plain", category: "IFCDOOR" });
  assert.strictEqual(plain.filters, undefined, "no filters = field absent, defaults govern");
});

// ── Wiring (static scans: generator / panel / AI) ───────────────────
t("generator: filters before sort/group/totals, formulas around them, param filter fields", () => {
  const gen = read("src/modules/schedules/schedule-generator.ts");
  const iFormula = gen.indexOf("evaluateFormulas(def, all, compiled)");
  const iFilter = gen.indexOf("applyScheduleFilters(all, def.filters)");
  const iSort = gen.indexOf("sortScheduleRows(all, sortKeys)");
  const iTotals = gen.indexOf("const numericCols = summableColumnKeys");
  const iGroup = gen.indexOf("buildGroupedRows(all, def.grouping");
  assert.ok(iFormula > 0 && iFormula < iFilter, "formulas evaluate before filtering (filter may test one)");
  assert.ok(iFilter < iSort && iFilter < iTotals && iFilter < iGroup,
    "filters apply before sorting, totals and grouping");
  assert.ok(gen.includes("evaluateFormulas(def, all, compiled);\n  }"),
    "formulas re-evaluate on the kept set so aggregates describe shown rows");
  assert.ok(gen.includes("filteredOutCount: filtered.excluded"), "run reports excluded count");
  assert.ok(gen.includes("paramColumnsFor(def)"), "param filter fields resolve on every source");
  assert.ok(gen.includes("values[col.header] = row.values[col.key]"),
    "formula [Header] references resolve (templates write [Qty]/[Total]/[Has Name])");
  assert.ok(gen.includes("aggregateKey(def, header)"), "aggregate [Header] resolves to its key");
  assert.ok(gen.includes("levels[level].header !== false"), "group header toggle honoured");
});

t("panel: editor dialog replaces prompt group-add; shared rule evaluation", () => {
  const panel = read("src/features/schedules-panel.ts");
  assert.ok(panel.includes("openEditorDialog"), "editor dialog exists");
  for (const section of ["filters", "sorting", "grouping", "calculated", "conditional"]) {
    assert.ok(panel.includes(`heading(\n    "${section}"`), section + " section present");
  }
  assert.ok(!panel.includes('"Add grouping level"'), "promptLine group-add retired");
  assert.ok(panel.includes("conditionalCellStyle("), "panel uses the shared evaluation");
  assert.ok(!panel.includes("function ruleMatches"), "no divergent local rule copy");
  assert.ok(panel.includes("makeCalculatedColumn"), "calculated fields validated before save");
  assert.ok(panel.includes("filters: filters.length ? filters : undefined"));
  assert.ok(panel.includes("sortKeys: sortKeys.length ? sortKeys : undefined"));
  assert.ok(panel.includes("grouping: grouping.length ? grouping : undefined"));
  assert.ok(panel.includes("conditionalFormatting: rules.length ? rules : undefined"));
  assert.ok(panel.includes('picker.type = "color"'), "colour pickers for rules");
  assert.ok(panel.includes("0 rows — filters exclude everything"),
    "panel empty state matches the sheet wording");
  assert.ok(panel.includes("scheduleColumnAlign(col)"), "panel alignment shares the resolver");
  // Fields dialog per-column format controls.
  for (const token of ["decSel", "alignSel", "unitInput", "prefixInput", "suffixInput",
    "widthInput", "hiddenBox"]) {
    assert.ok(panel.includes(token), "Fields format control " + token);
  }
});

t("AI create_schedule exposes row filters", () => {
  const ai = read("src/features/ai-tools.ts");
  assert.ok(ai.includes("scheduleFilters: Array.isArray(args.filters)"));
  assert.ok(ai.includes("eq/neq/gt/gte/lt/lte/contains/empty/notempty"));
});

console.log(`\n=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
