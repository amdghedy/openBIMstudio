/* Live drawing readouts must follow the project's length unit (ft-in for US projects), not a hard-coded " m". */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const files = ["src/features/authoring.ts", "src/features/plan-view-panel.ts", "src/features/constraint-tools.ts"];
// Patterns of the converted readouts: a number formatted with toFixed(...) followed by a literal " m" unit.
const HARD = [
  /\$\{len\.toFixed\(\d\)\} m/, /\$\{d\.toFixed\(\d\)\} m/, /\$\{level\.toFixed\(\d\)\} m/,
  /Math\.hypot\(x2 - x1, z2 - z1\)\.toFixed\(2\)\} m/, /l\.elevation\.toFixed\(2\)\} m/,
  /Number\(c\.value\)\.toFixed\(3\)\} m/, /sw\.startOffset \?\? 0\)\.toFixed\(2\)\} m/,
];
t("converted files import the unit formatter", () => { for (const f of files) assert(/import \{[^}]*fmtLength[^}]*\} from "\.\.\/core\/units"/.test(rd(f)), f); });
t("the drawing-tool readouts no longer hard-code metres", () => {
  const all = files.map(rd).join("\n");
  for (const re of HARD) assert(!re.test(all), "hard-coded metres is back: " + re);
});
t("wall/line drag readout, plan footer and level list use fmtLength", () => {
  assert(rd("src/features/authoring.ts").includes("${fmtLength(len)}  ·  ${ang.toFixed(1)}°"));
  // The words around the numbers are translated (i18n), the numbers are not:
  // the readout must still go through fmtLength, so pin the formatter and the
  // two labels rather than the exact sentence.
  const footer = rd("src/features/plan-view-panel.ts");
  assert(footer.includes('domT("length")} ${fmtLength(len)}'));
  assert(footer.includes('domT("angle")} ${angleDeg('));
  assert(rd("src/features/plan-view-panel.ts").includes("(+${fmtLength(l.elevation)})"));
  assert(rd("src/features/constraint-tools.ts").includes("Distance locked (${fmtLength(d)}"));
});
t("plan canvas level tag and level chip follow the project length unit", () => {
  // The level's elevation is drawn once, by the panel's tag line under the
  // extents - the generator no longer puts a second copy on the geometry - so
  // the unit-formatted elevation is pinned where it now lives.
  assert(rd("src/features/plan-view-panel.ts").includes("(+${fmtLength(plan.level.elevation)})"));
  assert(!/levelElevation\.toFixed\(2\)\} m/.test(rd("src/modules/drawings/plan-generator.ts")));
  const chip = rd("src/features/level-chip.ts");
  assert(/sign \+ fmtLength\(v\)/.test(chip) && !/toFixed\(2\) \+ " m"/.test(chip));
});
t("ribbon Level input converts metres to the project unit and back", () => {
  const r = rd("src/shell/ribbon.ts");
  assert(/units\.lengthToDisplay\(m\)/.test(r) && /units\.lengthFromDisplay\(v\)/.test(r));
  assert(r.includes("Current level elevation (${units.lengthUnitSuffix()})") && !r.includes('"Current level elevation (m)"'));
  assert(/units\.onChange\(refresh\)/.test(r));
});
t("plan View Range inputs convert metres to the project length unit", () => {
  const p = rd("src/features/plan-view-panel.ts");
  assert(/units\.lengthToDisplay\(valueM\)/.test(p) && /units\.lengthFromDisplay\(v\)/.test(p));
  for (const l of ["Cut Plane", "Bottom", "Top", "View Depth"]) assert(p.includes(`row("${l}", lenNum(`), l);
  // The label is a dictionary string in its own node and the unit suffix still
  // comes from the project units.
  assert(p.includes("}), sfx)"));
  assert(/import \{ t as i18nT \} from "\.\.\/core\/i18n"/.test(p));
  assert(!/row\("Cut Plane", num\(/.test(p));
});
console.log(`units-live-readouts: ${n} passed`);
