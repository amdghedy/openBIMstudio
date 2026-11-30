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
  assert(rd("src/features/plan-view-panel.ts").includes("length ${fmtLength(len)}  angle"));
  assert(rd("src/features/plan-view-panel.ts").includes("(+${fmtLength(l.elevation)})"));
  assert(rd("src/features/constraint-tools.ts").includes("Distance locked (${fmtLength(d)}"));
});
console.log(`units-live-readouts: ${n} passed`);
