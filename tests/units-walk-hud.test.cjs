/* The walk-mode HUD must show position/eye/raise in the project length unit, not a hard-coded m. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const s = fs.readFileSync(path.join(__dirname, "..", "src/features/walk-mode.ts"), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
t("walk-mode imports the unit formatter", () => assert(/import \{ fmtLength \} from "\.\.\/core\/units";/.test(s)));
t("HUD position, eye height and raise use fmtLength", () => {
  assert(s.includes("Eye ${g(state.pos.y)}") && s.includes("const g = (n: number) => fmtLength(n)"));
  assert(s.includes("RAISED +${fmtLength(state.lift)}"));
});
t("no hard-coded metres left in the HUD", () => {
  assert(!/\$\{f\(state\.pos\.[xyz]\)\} m/.test(s), "X/Z/Eye m is back");
  assert(!/state\.lift\.toFixed\(2\)\} m/.test(s), "RAISED m is back");
});
console.log(`units-walk-hud: ${n} passed`);
