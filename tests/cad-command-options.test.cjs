/**
 * A command prompt owns its option letters.
 *
 * Typing ZOOM and then E at the prompt used to end the ZOOM prompt, resolve E
 * as a command of its own and run ERASE ("ERASE - E - found"). On a real
 * drawing that deletes objects from a keystroke that meant "zoom to extents".
 * While a command is waiting for an option, the next line is that option and is
 * never dispatched as a command.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

t("the option table maps E to extents, never to erase", () => {
  const body = src.match(/export function cadZoomOption\(option: string\)[\s\S]*?\n\}/);
  assert.ok(body, "cadZoomOption not found");
  const code = body[0];
  assert.ok(/o === "E" \|\| o === "EXTENTS"/.test(code), "E must mean EXTENTS at the ZOOM prompt");
  assert.ok(/o === "A" \|\| o === "ALL"/.test(code), "A must mean ALL");
  assert.ok(/o === "W" \|\| o === "WINDOW"/.test(code), "W must mean WINDOW");
  assert.ok(/o === "P" \|\| o === "PREVIOUS"/.test(code), "P must mean PREVIOUS");
  assert.ok(/o === "IN"/.test(code) && /o === "OUT"/.test(code), "IN and OUT must be options");
  assert.ok(/o === "L" \|\| o === "LEFT"/.test(code), "L must mean LEFT");
  assert.ok(/o === "R" \|\| o === "RIGHT"/.test(code), "R must mean RIGHT");
  assert.ok(/o === "M" \|\| o === "MID"/.test(code), "M must mean MID");
  assert.ok(/o === "T" \|\| o === "TOP"/.test(code), "T must mean TOP");
  assert.ok(/o === "B" \|\| o === "BOTTOM"/.test(code), "B must mean BOTTOM");
  assert.ok(/return null;/.test(code), "an unknown letter must be refused");
});

t("the prompt's answer is consumed before any command dispatch", () => {
  const i = src.indexOf("if (pendingOption) {");
  assert.ok(i > 0, "the pending-option consumer is missing");
  const consumer = src.slice(i, i + 700);
  assert.ok(/pendingOption = null;/.test(consumer), "the prompt must close once answered");
  assert.ok(/want\.accept\(option\)/.test(consumer), "the answer must go to the command that asked");
  assert.ok(/return;/.test(consumer), "the answer must not fall through to dispatch");
  // The consumer must sit above the command dispatch chain, i.e. before the
  // first `if (cmd === ...)` comparison in the same handler.
  const dispatchAt = src.indexOf('if (cmd === "L" || cmd === "LINE"', i);
  assert.ok(dispatchAt > i, "the consumer must run before the command dispatch");
  assert.ok(i < dispatchAt, "the consumer must be the first thing the handler does with the line");
});

t("ZOOM with no option on the line asks for one", () => {
  const body = src.match(/if \(cmd === "Z" \|\| cmd === "ZOOM"\) \{[\s\S]*?\n    \}/);
  assert.ok(body, "the ZOOM branch not found");
  assert.ok(/ZOOM: specify option/.test(body[0]), "ZOOM must prompt for its option");
  assert.ok(/pendingOption = \{/.test(body[0]), "ZOOM must register the pending option");
  assert.ok(/runZoomOption\(option\)/.test(body[0]), "the answer must go through the shared option handler");
});


t("A runs ZOOM ALL, the untrimmed box, not the trimmed extents", () => {
  const body = src.match(/function runZoomOption\(option: string\)[\s\S]*?\n  \}/);
  assert.ok(body, "runZoomOption not found");
  assert.ok(/what === "all"\) \{ zoomAll\(\);/.test(body[0]), "ALL must run zoomAll, which keeps the far geometry");
  assert.ok(/what === "extents"\) \{ zoomExtents\(\);/.test(body[0]), "E must run zoomExtents, which trims the outliers");
  assert.ok(!/o === "E" \|\| o === "EXTENTS" \|\| o === "A"/.test(src), "ALL must not be folded into EXTENTS");
});

t("a scale factor is a number, and only a number", () => {
  const body = src.match(/export function cadZoomScaleFactor\(option: string\)[\s\S]*?\n\}/);
  assert.ok(body, "cadZoomScaleFactor not found");
  assert.ok(/match\(/.test(body[0]), "the factor must be matched, not parsed loosely");
});

t("both the typed option and the prompt run the same handler", () => {
  assert.ok(/pendingOption = \{ cmd: "ZOOM", accept: \(option: string\) => runZoomOption\(option\) \};/.test(src),
    "the prompt must call the shared handler");
  assert.ok(/if \(sub && runZoomOption\(sub\)\) return;/.test(src),
    "the inline form must call the same handler");
});


t("C, O and S are ZOOM options too, and each one does its own thing", () => {
  const table = src.match(/export function cadZoomOption\(option: string\)[\s\S]*?\n\}/);
  assert.ok(table, "cadZoomOption not found");
  assert.ok(/o === "C" \|\| o === "CENTER"/.test(table[0]), "C must mean Center");
  assert.ok(/o === "O" \|\| o === "OBJECT"/.test(table[0]), "O must mean Object");
  assert.ok(/o === "S" \|\| o === "SCALE"/.test(table[0]), "S must mean Scale");
  const body = src.match(/function runZoomOption\(option: string\)[\s\S]*?\n  \}/);
  assert.ok(body, "runZoomOption not found");
  assert.ok(/what === "center"\) \{[\s\S]{0,200}setTool\("zoomcenter"\)/.test(body[0]),
    "Center must ask for a point and set the view centre on it");
  assert.ok(/what === "object"\) \{[\s\S]{0,300}setTool\("zoomobject"\)/.test(body[0]),
    "Object must ask for the object to frame");
  assert.ok(/what === "object"\) \{[\s\S]{0,120}if \(idx && sel\.size\) \{ zoomToBox\(M\.bboxOfSet\(idx, sel\)\)/.test(body[0]),
    "an existing selection is the object set, as in AutoCAD");
  assert.ok(/what === "scale"\) \{ askZoomScale\(\)/.test(body[0]),
    "Scale must ask for a factor, with Reference available");
  // Reference is two lengths: the factor is new / reference.
  const ref = src.match(/function askZoomScaleReference\(\)[\s\S]*?\n  \}/);
  assert.ok(ref, "askZoomScaleReference not found");
  assert.ok(/zoomByFactor\(next \/ ref\)/.test(ref[0]), "Reference must scale by new / reference");
});

t("D is Dynamic, the live resize drag", () => {
  const table = src.match(/export function cadZoomOption\(option: string\)[\s\S]*?\n\}/);
  assert.ok(table && /o === "D" \|\| o === "DYNAMIC"/.test(table[0]), "D must mean Dynamic");
  const body = src.match(/function runZoomOption\(option: string\)[\s\S]*?\n  \}/);
  assert.ok(body && /what === "dynamic"\) \{[\s\S]{0,200}setTool\("zoomdynamic"\)/.test(body[0]),
    "Dynamic must enter the drag tool");
  // The drag changes the scale live and commits on release.
  assert.ok(/tool === "zoomdynamic"\) \{[\s\S]{0,200}dynStart = \{ y: sp\.y, scale: view\.scale \}/.test(src),
    "the drag records the scale it started from");
  assert.ok(/if \(dynStart\) \{[\s\S]{0,200}view = \{ \.\.\.view, scale: dynStart\.scale \* f \}/.test(src),
    "the drag resizes the view live");
  assert.ok(/_ZOOM _DYNAMIC/.test(src), "the drag says what it did");
});

t("the ZOOM prompt lists every option it now takes", () => {
  assert.ok(src.includes("ZOOM: specify option [All/Extents/Previous/Window/In/Out/Left/Right/Mid/Top/Bottom/Center/Dynamic/Object/Scale/scale factor]:"),
    "the prompt must name the options the handler accepts");
});

t("ZOOM Center and Object are pick tools with their own prompts", () => {
  assert.ok(/case "zoomcenter":/.test(src) && /case "zoomobject":/.test(src),
    "the status bar must prompt for the point and the object");
  assert.ok(/tool === "zoomcenter"\) \{[\s\S]{0,400}view = \{ \.\.\.view, cx: at\.x, cy: at\.y \}/.test(src),
    "Center must move the view centre to the picked point without changing the zoom");
  assert.ok(/tool === "zoomobject"\) \{[\s\S]{0,400}zoomToBox\(box\)/.test(src),
    "Object must frame the picked object");
});

console.log(`\ncad-command-options: ${pass} passed, ${fail} failed`);
