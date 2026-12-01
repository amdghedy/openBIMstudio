/* Zoom/size/bbox/room/roof/stairs toasts must use the project length unit, not a hard-coded m. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (f) => fs.readFileSync(path.join(__dirname, "..", "src/modules/bim-gaps", f + ".ts"), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const files = ["critical-workflow-pack-4","critical-workflow-pack-8","critical-workflow-pack-9","critical-workflow-pack-10","critical-workflow-pack-13","roof-ceiling-from-walls","stairs-between-levels"];
for (const f of files) t(f + " imports fmtLength", () => assert(/import \{ fmtLength \} from "\.\.\/\.\.\/core\/units";/.test(rd(f))));
t("no hard-coded metre suffix left in those toasts", () => {
  const bad = /(toFixed\(\d\)|request\.(width|depth)|placementZ|rise|runLen)\}? m[` ·]/;
  for (const f of files) for (const l of rd(f).split("\n")) if (/notify\(|`(Zoom|Size|BBox|Modelled|Created|Stairs)/.test(l)) assert(!bad.test(l), f + ": " + l.trim());
});
console.log(`units-toasts: ${n} passed`);
