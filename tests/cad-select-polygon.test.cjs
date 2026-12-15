/*
 * WP / CP: AutoCAD's window-polygon and crossing-polygon selection.
 * A closed polygon picked point by point selects what is fully inside it (WP)
 * or what it touches (CP). The containment engine is the lasso one, so this
 * pins both the engine's window/crossing split and the wiring at the prompt.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "selpoly-"));
execSync(
  `npx tsc src/modules/cad-viewer/cad-selection-a11.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --moduleResolution node${process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : ""}`,
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; }
    else if (f.name === n) return p;
  }
};
const Sel = require(find(out, "cad-selection-a11.js"));
const M = require(find(out, "viewer-math.js"));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const line = (x1, y1, x2, y2) => ({ type: "LINE", layer: "0", start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const entities = [
  line(1, 1, 2, 2), // fully inside the square below
  line(4, 4, 6, 4), // starts inside, ends outside: touches the boundary
  line(9, 9, 10, 9), // outside
];
const idx = M.buildIndex(entities, { minX: -1, minY: -1, maxX: 11, maxY: 11 });
const square = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 }];

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("WP selects only what is fully inside the polygon", () => {
  const ids = Sel.selectByLasso(idx, entities, square, "window");
  assert.deepStrictEqual(ids, [0], `got ${JSON.stringify(ids)}`);
});

t("CP also selects what the polygon boundary touches", () => {
  const ids = Sel.selectByLasso(idx, entities, square, "crossing");
  assert.deepStrictEqual(ids, [0, 1], `got ${JSON.stringify(ids)}`);
});

t("an open polygon (fewer than 3 points) selects nothing", () => {
  assert.deepStrictEqual(Sel.selectByLasso(idx, entities, [{ x: 0, y: 0 }, { x: 5, y: 5 }], "window"), []);
});

t("the prompt vocabulary carries WP and CP", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/t === "WP" \|\| t === "WINDOWPOLYGON"\) return "window-polygon"/.test(cad), "WP is not in the select vocabulary");
  assert.ok(/t === "CP" \|\| t === "CROSSINGPOLYGON"\) return "crossing-polygon"/.test(cad), "CP is not in the select vocabulary");
  assert.ok(/\| "window-polygon" \| "crossing-polygon";/.test(cad), "the option type does not carry the polygon modes");
});

t("WP and CP collect points and select by containment on Enter", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/let selectPolyMode: "window" \| "crossing" \| null = null;/.test(cad), "no polygon mode state");
  assert.ok(/what === "window-polygon" \|\| what === "crossing-polygon"/.test(cad), "the prompt does not branch on WP/CP");
  assert.ok(/const polyMode = selectPolyMode;/.test(cad), "finishFence does not read the polygon mode");
  assert.ok(/Sel11\.selectByLasso\(idx, ents, fencePts, polyMode, pickable\)/.test(cad),
    "the polygon selection does not go through selectByLasso");
  assert.ok(/Window polygon selected \$\{ids\.length\} object\(s\) \(fully inside\)/.test(cad), "no WP result line");
  assert.ok(/Crossing polygon selected \$\{ids\.length\} object\(s\) \(any touch\)/.test(cad), "no CP result line");
});

t("the prompt asks for polygon points, and Esc clears the mode", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/Specify next polygon point or \[Enter to close\]:/.test(cad), "the polygon prompt is missing");
  assert.ok(/Specify first polygon point \(\$\{selectPolyMode === "window" \? "WP" : "CP"\}\):/.test(cad),
    "the first polygon prompt does not name the mode");
  const reset = cad.slice(cad.indexOf("function resetDrawingSession"), cad.indexOf("function resetDrawingSession") + 4000);
  assert.ok(/selectPolyMode = null;/.test(reset), "Esc does not clear the polygon mode");
});

console.log(`cad-select-polygon: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
