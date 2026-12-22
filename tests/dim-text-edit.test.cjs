// DIMEDIT / DIMTEDIT: the annotation's text, not its geometry.
//
// AutoCAD keeps the measurement and stores a text override beside it, so
// DIMEDIT H brings the measured value back. Text position, rotation and anchor
// are overrides too: the builders still compute the natural spot, and the
// record says when the user chose another one.
//
// The record -> geometry rebuild is proven on the running editor
// (tests/e2e/cad-dim-text-edit.spec.ts): the TEXT entity in the saved DXF
// carries the override, then the measurement again after Home. These pin the
// wiring and the shape of the change.
const fs = require("fs"), assert = require("assert"), path = require("path");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const root = path.resolve(__dirname, "..");
const viewer = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
const dims = fs.readFileSync(path.join(root, "src/modules/cad-viewer/dimension-system.ts"), "utf8");

t("the record can carry a text override, position, rotation and anchor", () => {
  for (const field of ["textOverride?: string", "textPos?: Pt", "textAngle?: number", 'textAlign?: "left" | "center" | "right"']) {
    assert.ok(dims.includes(field), `DimRecord must carry ${field}`);
  }
});

t("the builders place the natural text, then the overrides replace it", () => {
  const at = dims.indexOf("function applyTextOverrides");
  assert.ok(at > 0, "applyTextOverrides must exist");
  // The override pass grew a lookup of the drawn dimension line, so the slice
  // is bounded by the next declaration instead of a character count.
  const end = dims.indexOf("export function dimTextPlacement", at);
  const body = dims.slice(at, end > at ? end : at + 1600);
  assert.ok(/if \(e\.type !== "TEXT"\) return e;/.test(body), "only the text entity is touched");
  assert.ok(/out\.position = \{ x: rec\.textPos\.x, y: rec\.textPos\.y \}/.test(body), "DIMTEDIT moves the text");
  assert.ok(/out\.rotation = rec\.textAngle/.test(body), "DIMEDIT R rotates the text");
  assert.ok(/out\.align = rec\.textAlign/.test(body), "DIMTEDIT L/C/R re-anchors the text");
  assert.ok(/built = applyTextOverrides\(built, rec\);/.test(dims), "the pass must run on every build");
});

t("the label prefers the override, so the measurement survives it", () => {
  const at = viewer.indexOf("function dimLabelFor");
  assert.ok(at > 0, "dimLabelFor must exist");
  const body = viewer.slice(at, at + 400);
  assert.ok(/if \(rec\.textOverride != null\) return rec\.textOverride;/.test(body), "the override is returned before any measurement formatting");
});

t("both commands are catalogued and dispatched", () => {
  for (const n of ["DIMEDIT", "DIMTEDIT"]) {
    assert.ok(new RegExp('\\{ name: "' + n + '",').test(viewer), `${n} must be in CAD_COMMANDS`);
    assert.ok(viewer.includes(`cmd === "${n}"`), `${n} must be dispatched`);
  }
});

t("DIMEDIT Home clears every override, so the measured text comes back", () => {
  const at = viewer.indexOf('cmd === "DIMEDIT"');
  const body = viewer.slice(at, viewer.indexOf('if (cmd === "DIMTEDIT"', at));
  assert.ok(/delete rec\.textOverride/.test(body), "Home must drop the override");
  assert.ok(/delete rec\.textPos/.test(body) && /delete rec\.textAngle/.test(body), "Home must drop the position and angle");
  assert.ok(/not implemented in this engine/.test(body), "Oblique must say it is not supported rather than pretend");
});

t("a rebuild is one undoable replace of the dimension's own entities", () => {
  const at = viewer.indexOf("function rebuildDims");
  assert.ok(at > 0, "rebuildDims must exist");
  const body = viewer.slice(at, at + 900);
  assert.ok(/e\.meta\?\.dimId === id/.test(body), "it must take the entities tagged with that dimension");
  assert.ok(/commitDimRecord\(rec\)/.test(body), "it must rebuild from the record");
  assert.ok(/commitModify\(before, after\)/.test(body), "one undo step per dimension");
  assert.ok(/showProps\(\)/.test(body), "the palette must follow the change");
});

t("DIMTEDIT can also take a picked position", () => {
  assert.ok(/case "dimtext"/.test(viewer), "the pick tool must exist");
  assert.ok(/rec\.textPos = \{ x: p\.x, y: p\.y \}/.test(viewer), "the pick sets the text position");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
