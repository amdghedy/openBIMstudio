// The Material Takeoff template must BE a material takeoff.
//
// The Schedules panel decides whether to offer the Wall layers toggle from
// definitionKind(def), which reads def.kind. The template named "Material
// Takeoff" set neither kind nor materialTakeoff, so a user who picked it from
// the Templates list got a standard schedule: no layers toggle, and therefore
// no way to reach the layer rows the takeoff books. Only a schedule built
// through New -> Kind: Material takeoff could show them.
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(root, "src/modules/schedules/schedule-templates.ts"), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const block = (() => {
  const i = src.indexOf('T("tpl-material"');
  return i < 0 ? "" : src.slice(i, src.indexOf('T("tpl-cost-summary"', i));
})();

t("the Material Takeoff template exists", () => assert.ok(block.length > 0));
t("it declares kind: material", () => assert.ok(/kind:\s*"material"/.test(block),
  "definitionKind() reads def.kind, so the template must set it"));
t("it declares a materialTakeoff config", () => assert.ok(/materialTakeoff:\s*\{[^}]*includeLayers:/.test(block),
  "the layers toggle reads materialTakeoff.includeLayers"));
t("it does not turn layer rows on by default", () => assert.ok(/includeLayers:\s*false/.test(block),
  "layer rows are detail; a template must not silently add them"));
t("the wall schedule template stays a standard element schedule", () => {
  const i = src.indexOf('T("tpl-wall"');
  const wallBlock = src.slice(i, src.indexOf('T("tpl-', i + 10));
  assert.ok(!/kind:\s*"material"/.test(wallBlock), "a wall schedule is not a material takeoff");
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exitCode = fail ? 1 : 0;
