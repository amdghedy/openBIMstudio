// An image reference always draws something that says what it is.
//
// The verifier's case: one IMAGE, inverted clip (280 = 1, 290 = 0), a raster
// supplied, and no file name in the drawing. The canvas showed the frame and
// its diagonals and nothing else - no name, no note - while IMAGELIST said
// "(inverted clipping not previewed)". A frame that shows nothing and says
// nothing is the one outcome a reference must never produce.
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const src = fs.readFileSync(path.join(root, "src", "features", "cad-viewer.ts"), "utf8");
const gen = fs.readFileSync(path.join(root, "scripts", "make-image-fixture.mjs"), "utf8");
const fixture = fs.readFileSync(path.join(root, "tests", "fixtures", "invert-noname.dxf"), "utf8");

console.log("== an image frame always says something ==");

t("the label no longer depends on the file name resolving", () => {
  assert.ok(/const label = e\.file \? \(e\.file\.split/.test(src), "the label must fall back instead of being skipped when there is no file name");
  assert.ok(/\(image, no file name in the drawing\)/.test(src), "the fallback must say what the frame is");
});

t("the inverted-clip note sits with the label, not inside a file-name guard", () => {
  const caseBody = src.slice(src.indexOf('case "IMAGE": {'), src.indexOf('case "TABLE": {'));
  const guard = caseBody.indexOf("if (e.file) {");
  assert.strictEqual(guard, -1, "the label and the note must not be gated on e.file");
  assert.ok(/if \(invertedClip\) \{/.test(caseBody), "the note must still be conditional on an inverted clip");
  assert.ok(/Inverted clipping not previewed/.test(caseBody), "the note text stays");
});

t("the fixture reproduces the case: inverted clip, no file name", () => {
  assert.ok(/invert-noname/.test(gen), "the generator must offer the case");
  assert.ok(/const FILE = mode === "invert-noname" \? "" : /.test(gen), "the fixture carries no file name");
  assert.ok(/\n290\n0\n/.test(fixture), "group 290 = 0 is the inverted clip");
  assert.ok(/\n280\n1\n/.test(fixture), "group 280 = 1 is clipping on");
  assert.ok(/\nIMAGE\n/.test(fixture), "the fixture holds an IMAGE");
});

console.log(`\nimage-frame-says-something: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
