/* Wall-workflow editing UI must follow the project's length unit (round 3):
   options-bar inputs, the Modify bar, level lists, the status bar and plan
   temp dims. These are source-pattern checks: they pin the converted call
   shapes, they do not execute the UI. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

const units = rd("src/core/units.ts");
t("units service exposes editable-input helpers", () => {
  for (const frag of ["lengthToDisplay(meters: number): number", "lengthFromDisplay(value: number): number", "lengthUnitSuffix(): string"])
    assert(units.includes(frag), frag);
});

const sb = rd("src/shell/status-bar.ts");
t("status bar Elev readout formats via the units service", () => {
  assert(sb.includes("Elev: ${units.formatLength(levelVal)}"));
  assert(!sb.includes("Elev: ${levelVal.toFixed(2)}m"), "hard-coded metres is back");
});

const sbe = rd("src/features/status-bar-extras.ts");
t("status-bar level chip formats via fmtLength", () => {
  assert(sbe.includes('fmtLength(active.elevation)'));
  assert(!/elevation\.toFixed\(2\)/.test(sbe), "hard-coded metres is back");
});

const po = rd("src/features/place-options.ts");
t("placement options bar converts length inputs and the level list", () => {
  assert(po.includes("units.lengthToDisplay(value)"));
  assert(po.includes("units.lengthFromDisplay(v)"));
  assert(po.includes("units.formatLength(l.elevation)"));
  assert(!po.includes("toFixed(2)} m)"), "hard-coded metres is back");
});

const mo = rd("src/features/modify-options.ts");
t("Modify bar converts its dimension fields", () => {
  assert(mo.includes("units.lengthToDisplay(value)"));
  assert(mo.includes("units.lengthFromDisplay(v)"));
  assert(!mo.includes("Units: metres"), "stale header is back");
  assert(!/\$\{(w|h)Label\} \(m\)/.test(mo), "hard-coded (m) label is back");
});

const ps = rd("src/features/property-schema.ts"), pp = rd("src/features/property-palette.ts");
t("level lists in the property panel format via the units service", () => {
  assert(ps.includes("fmtLength(l.elevation)"));
  assert(pp.includes("units.formatLength(l.elevation)"));
  assert(!pp.includes('elevation.toFixed(2) + " m"'), "hard-coded metres is back");
});

const au = rd("src/features/authoring.ts");
t("wall editor and level editor convert length fields", () => {
  assert(au.includes("units.lengthToDisplay(val)"));
  assert(au.includes("units.lengthFromDisplay(v)"));
  assert(au.includes("units.lengthToDisplay(lv.elevation)"));
});

const ptd = rd("src/features/plan-temp-dimensions.ts"), pvp = rd("src/features/plan-view-panel.ts");
t("plan temp dims follow the project unit via injected formatter", () => {
  assert(ptd.includes("setPlanTempDimUnits"));
  assert(pvp.includes("setPlanTempDimUnits((m) => units.formatLength(m), (raw) => units.parseLength(raw))"));
});

const ob = rd("src/features/options-bar.ts");
t("shell options bar converts its length fields", () => {
  assert(ob.includes("units.lengthToDisplay(Number(v))"));
  assert(ob.includes("units.lengthFromDisplay(raw)"));
  assert(ob.includes("LENGTH_KEYS"));
});

const ad = rd("src/features/accudraw.ts");
t("AccuDraw tooltip, deltas and typed distance follow the project unit", () => {
  assert(ad.includes("units.formatLength(dist)"));
  assert(ad.includes("units.lengthToDisplay(candidate.x - base.x)"));
  assert(ad.includes("units.lengthFromDisplay(dist)"));
  assert(ad.includes("units.lengthUnitSuffix()"));
  assert(!ad.includes("`${dist.toFixed(2)} m · ${angleStr}`"), "hard-coded metres is back");
});

t("selection temp dims format via the units service", () => {
  assert(/dimFmt\(v: number\)[\s\S]{0,140}units\.formatLength\(v\)/.test(au), "dimFmt must format via the units service");
});

t("element editor Elevation field follows the project unit", () => {
  assert(au.includes("units.lengthToDisplay(Number(el.params.elevation ?? 0))"));
  assert(!au.includes('field("Elevation (m)"'), "hard-coded (m) label is back");
});

t("property palette schema fields convert display, commit and unit suffix", () => {
  assert(pp.includes("displayUnitSuffix"));
  assert(pp.includes("units.formatArea(n0, { withUnit: false })"));
  assert(pp.includes("units.formatVolume(n0, { withUnit: false })"));
  assert(pp.includes("if (field.unit === \"m\") v = units.lengthFromDisplay(v);"));
});

console.log(`units-live-readouts-3: ${n} passed`);

