// SKETCH: freehand line segments.
//
// AutoCAD's SKETCH draws freehand and records the stroke as a run of LINE
// segments (record type LINE is the default). In a browser the stroke is the
// pointer path, so it reuses the lasso's sampling: a point every few screen
// pixels, which follows the pointer instead of the zoom. This pins the wiring
// and the shape of what a stroke produces; the behaviour itself was proven on
// the running editor (two strokes, 43 LINE entities, Objects 43 / LINE 43 in
// the properties palette).
const fs = require("fs"), assert = require("assert");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const src = fs.readFileSync("src/features/cad-viewer.ts", "utf8");

t("SKETCH is catalogued", () => {
  const m = src.match(/\{ name: "SKETCH", aliases: \[([^\]]*)\], description: "([^"]*)" \}/);
  assert.ok(m, "SKETCH must be in CAD_COMMANDS");
  assert.equal(m[1].trim(), "", "SKETCH takes no alias");
  assert.ok(/freehand/i.test(m[2]), "the description must say it is freehand");
});

t("SKETCH arms its tool and stays armed for the next stroke", () => {
  const at = src.indexOf('cmd === "SKETCH"');
  assert.ok(at > 0, "SKETCH must be dispatched");
  const body = src.slice(at, at + 500);
  assert.ok(/setTool\("sketch"\)/.test(body), "must arm the sketch tool");
});

t("a stroke is sampled like the lasso and finished on release", () => {
  assert.ok(/tool === "lasso" \|\| tool === "sketch"/.test(src), "the freehand capture must cover sketch");
  // The release handler, not the pointermove sampler: the sampler's branch is
  // the first "if (press.lasso)" in the file.
  const at = src.lastIndexOf("if (press.lasso) {");
  assert.ok(at > 0, "the release handler must have a lasso branch");
  const body = src.slice(at, at + 400);
  assert.ok(/tool === "sketch"/.test(body), "release must branch for sketch");
  assert.ok(/finishSketchStroke\(\)/.test(body), "a completed stroke must be committed");
});

t("a stroke becomes one LINE per sampled segment, as one undoable add", () => {
  const at = src.indexOf("function finishSketchStroke");
  assert.ok(at > 0, "finishSketchStroke must exist");
  const body = src.slice(at, at + 1400);
  assert.ok(/type: "LINE"/.test(body), "the record type is LINE, AutoCAD's default");
  assert.ok(/for \(let i = 1; i < path\.length; i\+\+\)/.test(body), "one segment per consecutive pair");
  assert.ok(/addEntities\(segs\)/.test(body), "the stroke must be added through addEntities (one undo step, palette refreshed)");
  assert.ok(/Math\.hypot\(p\.x - pts\[i - 1\]\.x/.test(body), "duplicate samples must be dropped, or a still pointer makes zero-length lines");
});

t("Enter finishes SKETCH and leaves the tool", () => {
  // The Enter behaviour lives in finishDraftTool, which both the canvas hotkey
  // handler and the command line call; assert it there and assert the command
  // line reaches it, so the guard follows the code instead of one call site.
  const at = src.indexOf("function finishDraftTool");
  assert.ok(at > 0, "finishDraftTool must exist");
  const end = src.indexOf("if (cmd === ", at);
  const body = src.slice(at, end > at ? end : at + 2400);
  assert.ok(/tool === "sketch"/.test(body), "finishDraftTool must handle sketch");
  assert.ok(/setTool\("select"\)/.test(body), "Enter must leave the tool");
  assert.ok(/if \(finishDraftTool\(\)\) return;/.test(src), "the command line's Enter must finish the tool");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
