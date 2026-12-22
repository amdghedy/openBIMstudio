// LAYON, CLAYER, CECOLOR, CELTSCALE and FILL: the layer and property commands
// a drafter types between drawing steps.
//
// Behaviour was proven on the running editor: CLAYER reports and rejects names,
// CECOLOR 1 put group 62 = 1 on the next line in the DXF, CELTSCALE 2.5 put
// group 48 = 2.5 on the next line, and FILL reported ON / OFF / OFF. These pin
// the wiring so a refactor cannot quietly drop it.
const fs = require("fs"), assert = require("assert");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const src = fs.readFileSync("src/features/cad-viewer.ts", "utf8");
const style = fs.readFileSync("src/features/cad-style-ui.ts", "utf8");

const catalogued = (name) => {
  const m = src.match(new RegExp('\\{ name: "' + name + '", aliases: \\[([^\\]]*)\\], description: "([^"]*)" \\}'));
  assert.ok(m, `${name} must be in CAD_COMMANDS`);
  return m;
};
const body = (needle, len = 900) => {
  const at = src.indexOf(needle);
  assert.ok(at > 0, `${needle} must be dispatched`);
  return src.slice(at, at + len);
};

t("all five are catalogued", () => {
  for (const n of ["LAYON", "CLAYER", "CECOLOR", "CELTSCALE", "FILL"]) catalogued(n);
});

t("LAYON turns every off layer on", () => {
  const b = body('cmd === "LAYON"', 500);
  assert.ok(/for \(const l of doc\.layers\) if \(l\.off\)/.test(b), "must walk the layers that are off");
  assert.ok(/l\.off = false/.test(b), "must turn them on");
  assert.ok(/showProps\(\)/.test(b), "the palette must be refreshed");
});

t("CLAYER sets, reports, lists and rejects an unknown layer", () => {
  const b = body('cmd === "CLAYER"', 800);
  assert.ok(/currentLayer = hit\.name/.test(b), "must set the current layer");
  assert.ok(/there is no layer/.test(b), "must refuse a name that does not exist");
  assert.ok(/want === "\?"/.test(b), "CLAYER ? must list the layers");
});

t("CECOLOR takes an ACI or BYLAYER and reaches new objects", () => {
  const b = body('cmd === "CECOLOR"', 700);
  assert.ok(/setCurrentColor\(n\)/.test(b), "must set the colour");
  assert.ok(/setCurrentColor\(undefined\)/.test(b), "BYLAYER must clear it");
  assert.ok(/n < 1 \|\| n > 255/.test(b), "must bound the ACI range");
  assert.ok(/if \(current\.color != null\) out\.color = current\.color;/.test(style), "newObjectProps must carry the colour");
});

t("CELTSCALE is a factor: set, carried by new objects, reported without a unit", () => {
  const b = body('cmd === "CELTSCALE"', 700);
  assert.ok(/setCurrentLtScale\(v\)/.test(b), "must set the scale");
  assert.ok(/v <= 0/.test(b), "must refuse zero or negative");
  assert.ok(/String\(v\)/.test(b), "the report carries no unit: a linetype scale is a factor");
  assert.ok(/if \(current\.ltScale != null\) out\.ltScale = current\.ltScale;/.test(style), "newObjectProps must carry ltScale");
});

t("FILL OFF keeps the boundary and drops the fill", () => {
  assert.ok(/let fillMode = true;/.test(src), "the toggle must start on");
  const b = body('cmd === "FILL"', 500);
  assert.ok(/fillMode = want === "ON"/.test(b), "must set the toggle");
  assert.ok(/if \(!fillMode\) \{/.test(src), "the hatch renderer must honour it");
  assert.ok(/!fillMode \|\| !segs\.some/.test(src), "a wide polyline falls back to its hairline when fills are off");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
