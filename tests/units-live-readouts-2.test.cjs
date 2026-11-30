/* Camera bounds panel and the engine-ui hosted-opening readouts must follow the project length unit. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const cam = rd("src/features/camera-tools.ts"), eng = rd("src/features/engine-ui.ts");
t("both files import the unit formatter", () => {
  for (const s of [cam, eng]) assert(/import \{[^}]*fmtLength[^}]*\} from "\.\.\/core\/units"/.test(s));
});
t("camera bounds panel uses fmtLength", () => {
  assert(cam.includes("fmtLength(size.x)") && cam.includes("`Radius: ${fmtLength(sceneRadius)}"));
  assert(!/size\.x\.toFixed\(1\)\} ×/.test(cam), "hard-coded metres is back");
});
t("hosted-opening placement tables use fmtLength", () => {
  for (const frag of ["fmtLength(opening.s)", "fmtLength(opening.width)", "fmtLength(placement.zStart)", "fmtLength(placement.elevation)", "fmtLength(Number(a.offset ?? 0))", "fmtLength(L)"]) assert(eng.includes(frag), frag);
  for (const re of [/opening\.s\.toFixed\(2\)\} m/, /placement\.zStart\.toFixed\(2\)/, /placement\.elevation\.toFixed\(2\)\} m/, /\$\{L\.toFixed\(2\)\} m/]) assert(!re.test(eng), "hard-coded metres is back: " + re);
});
console.log(`units-live-readouts-2: ${n} passed`);
