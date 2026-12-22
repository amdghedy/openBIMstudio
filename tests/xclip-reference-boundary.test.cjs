// XCLIP: an attached reference draws only inside its boundary.
//
// The boundary is a rectangle in world coordinates per reference, keyed by the
// reference's own layer prefix, and the paint path clips that reference's
// entities to it. What has to hold: a reference with no boundary paints as it
// always did (one length check, no canvas save), a clipped one paints inside
// the clip, OFF restores the whole reference, and DELETE forgets the boundary
// rather than leaving a switched-off one behind.
const fs = require("fs"), assert = require("assert"), path = require("path");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const root = path.resolve(__dirname, "..");
const viewer = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
const body = (from, to) => {
  const a = viewer.indexOf(from);
  assert.ok(a > 0, `${from} must exist`);
  const b = to ? viewer.indexOf(to, a) : a + 2400;
  assert.ok(b > a, `${to} must follow ${from}`);
  return viewer.slice(a, b);
};

t("XCLIP is catalogued and dispatched", () => {
  assert.ok(/\{ name: "XCLIP",/.test(viewer), "XCLIP must be in CAD_COMMANDS");
  assert.ok(viewer.includes('cmd === "XCLIP"'), "XCLIP must be dispatched");
});

t("the boundary is looked up by the reference's own layer prefix", () => {
  const at = viewer.indexOf("function xclipFor");
  assert.ok(at > 0, "xclipFor must exist");
  const lookup = viewer.slice(at, at + 700);
  assert.ok(/xclipBounds\.size/.test(lookup), "the common case must short-circuit on an empty map");
  assert.ok(/layer\.startsWith\(prefix\)/.test(lookup), "a reference owns the layers carrying its prefix");
  assert.ok(/if \(!clip\.on\) continue;/.test(lookup), "a boundary that is switched off must not clip");
});

t("a clipped reference paints inside the boundary and an unclipped one does not", () => {
  const paint = body("function paintEntities", "function paintGrid");
  assert.ok(/const clip = xclipFor\(String\(e\.layer \?\? ""\)\)/.test(paint), "the paint path must ask for the entity's boundary");
  assert.ok(/c\.clip\(\)/.test(paint), "the boundary must become a canvas clip");
  assert.ok(/c\.restore\(\)/.test(paint), "the clip must be lifted after the entity");
  assert.ok(/else \{\s*drawEntity\(c, e, v\);/.test(paint), "an unclipped entity must still be drawn exactly once");
});

t("the boundary is normalised, so the corners can be picked either way round", () => {
  const disp = body('cmd === "XCLIP"', 'if (cmd === "MEASUREGEOM"');
  assert.ok(/Math\.min\(p1\.x, p2\.x\)/.test(disp) && /Math\.max\(p1\.x, p2\.x\)/.test(disp), "x is normalised");
  assert.ok(/Math\.min\(p1\.y, p2\.y\)/.test(disp) && /Math\.max\(p1\.y, p2\.y\)/.test(disp), "y is normalised");
  assert.ok(/must not be on the same vertical or horizontal line/.test(disp), "a zero-area boundary is refused, not stored");
});

t("OFF keeps the boundary, DELETE forgets it", () => {
  const disp = body('cmd === "XCLIP"', 'if (cmd === "MEASUREGEOM"');
  assert.ok(/clip\.on = what === "ON"/.test(disp), "OFF must switch the same boundary off rather than delete it");
  assert.ok(/xclipBounds\.delete\(rec\.layerPrefix\)/.test(disp), "DELETE must forget the boundary");
  assert.ok(/draws whole again/.test(disp), "the message must say the reference draws whole again");
});

t("an unknown reference and an empty drawing are refused with the list", () => {
  const disp = body('cmd === "XCLIP"', 'if (cmd === "MEASUREGEOM"');
  assert.ok(/this drawing has no attached references/.test(disp), "no references must say so");
  assert.ok(/there is no attached reference/.test(disp), "an unknown name must be refused");
  assert.ok(/no boundary" : "no boundary/.test(disp) || /no boundary/.test(disp), "listing must say which references are clipped");
});

t("the two-pick boundary path exists for a reference with no corners typed", () => {
  const disp = body('cmd === "XCLIP"', 'if (cmd === "MEASUREGEOM"');
  assert.ok(/setTool\("xclip"\)/.test(disp), "XCLIP with no corners must ask for them");
  const click = body('case "xclip": {', 'case "dist": {');
  assert.ok(/xclipBounds\.set\(rec\.layerPrefix/.test(click), "the picks must store the boundary on the reference");
  assert.ok(/setTool\("select"\)/.test(click), "the tool must end once the boundary is taken");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
