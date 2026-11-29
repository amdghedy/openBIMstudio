// Schedule display units: US projects read ft-in / ft² / ft³; metric output is byte-identical to before; data stays SI.
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "schd-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* linked */ }
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
const run = (strict) => execSync(`npx tsc src/modules/schedules/schedule-display.ts src/modules/schedules/schedule-sheet-layout.ts --outDir ${out} --module commonjs --target es2020 --moduleResolution node --skipLibCheck${strict ? " --strict" : ""}${flag}`, { stdio: "pipe", cwd: root });
try { run(true); } catch { run(false); }
const find = (n) => { const w = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (f.name === "node_modules") continue; const r = w(p); if (r) return r; } else if (f.name === n) return p; } }; return w(out); };
const D = require(find("schedule-display.js")), L = require(find("schedule-sheet-layout.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const US = { length: "ft-in", area: "ft2", volume: "ft3" };
const col = (o) => ({ key: "k", header: "H", ...o });

t("metric default is unchanged (3 decimals, m / m² / m³ headers)", () => {
  assert.equal(D.formatScheduleValue(col({ format: "length", unit: "m" }), 3.81), "3.810");
  assert.equal(D.formatScheduleValue(col({ format: "area", unit: "m²" }), 12.5), "12.500");
  assert.equal(D.scheduleHeaderText(col({ header: "Width", format: "length", unit: "m" })), "Width (m)");
  assert.equal(D.scheduleHeaderText(col({ header: "Area", format: "area", unit: "m²" })), "Area (m²)");
  assert.equal(D.formatScheduleValue(col({ format: "currency" }), 12.5), "12.50");
  assert.equal(D.formatScheduleValue(col({ format: "count" }), 3.6), "4");
  assert.equal(D.formatScheduleValue(col({ format: "percent" }), 12.34), "12.3%");
  assert.equal(D.formatScheduleValue(col({ format: "text" }), "abc"), "abc");
  assert.equal(D.formatScheduleValue(col({ format: "length" }), null), "");
});
t("US: lengths in ft-in with no duplicate unit in the header", () => {
  assert.equal(D.formatScheduleValue(col({ format: "length", unit: "m" }), 3.81, US), `12'-6"`);
  assert.equal(D.formatScheduleValue(col({ format: "length", unit: "m" }), 0.9144, US), `3'-0"`);
  assert.equal(D.scheduleHeaderText(col({ header: "Width", format: "length", unit: "m" }), US), "Width");
});
t("US: areas and volumes in ft² / ft³", () => {
  assert.equal(D.formatScheduleValue(col({ format: "area", unit: "m²" }), 0.09290304, US), "1.000");
  assert.equal(D.formatScheduleValue(col({ format: "volume", unit: "m³" }), 0.028316846592, US), "1.000");
  assert.equal(D.scheduleHeaderText(col({ header: "Area", format: "area", unit: "m²" }), US), "Area (ft²)");
  assert.equal(D.scheduleHeaderText(col({ header: "Volume", format: "volume", unit: "m³" }), US), "Volume (ft³)");
});
t("decimal length units: mm, cm, in, ft", () => {
  const f = (u) => D.formatScheduleValue(col({ format: "length", unit: "m" }), 1.5, { length: u, area: "m2", volume: "m3" });
  assert.equal(f("mm"), "1500.000"); assert.equal(f("cm"), "150.000"); assert.equal(f("in"), "59.055"); assert.equal(f("ft"), "4.921");
  assert.equal(D.scheduleHeaderText(col({ header: "L", format: "length", unit: "m" }), { length: "mm", area: "m2", volume: "m3" }), "L (mm)");
});
t("formula columns are classed by their SI unit label", () => {
  assert.equal(D.scheduleQuantity(col({ format: "formula", unit: "m²" })), "area");
  assert.equal(D.formatScheduleValue(col({ format: "formula", unit: "m²" }), 0.09290304, US), "1.000");
  assert.equal(D.scheduleHeaderText(col({ header: "Net area", format: "formula", unit: "m²" }), US), "Net area (ft²)");
});
t("non-spatial columns are never converted (mass, currency, percent, unitless formula)", () => {
  assert.equal(D.formatScheduleValue(col({ format: "formula", unit: "t" }), 2.5, US), "2.500");
  assert.equal(D.scheduleHeaderText(col({ header: "Mass", format: "formula", unit: "t" }), US), "Mass (t)");
  assert.equal(D.formatScheduleValue(col({ format: "formula" }), 2.5, US), "2.500");
  assert.equal(D.formatScheduleValue(col({ format: "currency", unit: "$" }), 9, US), "9.00");
  assert.equal(D.scheduleHeaderText(col({ header: "Rate", format: "currency", unit: "$" }), US), "Rate ($)");
});
t("config mapping: unknown/hostile values fall back to metric metres", () => {
  assert.deepEqual(D.scheduleUnitsFromConfig({ length: "ft-in", area: "ft2", volume: "ft3" }), US);
  assert.deepEqual(D.scheduleUnitsFromConfig({ length: "furlong", area: "acre", volume: "gill" }), D.SCHEDULE_UNITS_METRIC);
  assert.deepEqual(D.scheduleUnitsFromConfig(null), D.SCHEDULE_UNITS_METRIC);
  assert.deepEqual(D.scheduleUnitsFromConfig({ length: "in", area: "in2", volume: "l" }), { length: "in", area: "m2", volume: "m3" });
});
t("garbage values never throw, and conversion never introduces NaN that metric would not show", () => {
  for (const v of [NaN, Infinity, "x", "", undefined, null]) {
    const metric = D.formatScheduleValue(col({ format: "length", unit: "m" }), v);
    const us = D.formatScheduleValue(col({ format: "length", unit: "m" }), v, US);
    assert.equal(us, metric, String(v));
  }
});
t("sheet layout: US units reach headers, rows, subtotals and the grand total; default layout unchanged", () => {
  const defn = { id: "s", name: "Walls", category: "wall", columns: [
    col({ key: "mark", header: "Mark", format: "text" }),
    col({ key: "length", header: "Length", format: "length", unit: "m" }),
    col({ key: "area", header: "Area", format: "area", unit: "m²" }),
    col({ key: "net", header: "Net", format: "formula", unit: "m²" }),
  ], showTotals: true };
  const run = {
    rows: [
      { values: { mark: "W1", length: 3.81, area: 0.09290304, net: 0.18580608 } },
      { subtotal: true, depth: 0, values: { mark: "Sub" }, subtotalValues: { length: 3.81, area: 0.09290304, net: 0.18580608 } },
    ],
    totals: { length: 3.81, area: 0.09290304, net: 0.18580608 },
  };
  const m = L.layoutScheduleTable(defn, run);
  assert.deepEqual(m.cols.map((c) => c.header), ["Mark", "Length (m)", "Area (m²)", "Net (m²)"]);
  assert.deepEqual(m.rows[0].cells, ["W1", "3.810", "0.093", "0.186"]);
  const u = L.layoutScheduleTable(defn, run, US);
  assert.deepEqual(u.cols.map((c) => c.header), ["Mark", "Length", "Area (ft²)", "Net (ft²)"]);
  assert.deepEqual(u.rows[0].cells, ["W1", `12'-6"`, "1.000", "2.000"]);
  assert.deepEqual(u.rows[1].cells, ["Sub", `12'-6"`, "1.000", "2.000"]);
  assert.deepEqual(u.totalsCells.slice(1), [`12'-6"`, "1.000", "2.000"]);
});
t("sheet scene builds with US units without throwing", () => {
  const defn = { id: "s", name: "W", category: "wall", columns: [col({ key: "length", header: "Length", format: "length", unit: "m" })], showTotals: true };
  const scene = L.buildScheduleSceneFromRun(defn, { rows: [{ values: { length: 3.81 } }], totals: { length: 3.81 } }, US);
  const texts = Object.values(scene.layers).flat().filter((e) => e.kind === "text").map((e) => e.text);
  assert.ok(texts.includes(`12'-6"`), JSON.stringify(texts));
});
console.log(`schedule-display: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
