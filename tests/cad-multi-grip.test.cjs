/*
 * Multi-grip stretch: several grips made hot, then a drag on any one of them
 * moves them all (AutoCAD's multi-grip edit). The drag applies the same mode to
 * each hot grip's own entity through applyGripMode, which is what this pins.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "multigrip-"));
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

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("two hot grips on two objects both stretch", () => {
  const a = line(0, 0, 10, 0), b = line(0, 5, 10, 5);
  const ga = M.entityGrips(a), gb = M.entityGrips(b);
  assert.ok(ga.length && gb.length, "a LINE should carry grips");
  const ra = Sel.applyGripMode(a, "stretch", ga[1], null, { x: 10, y: 3 }, 1, 0.001);
  const rb = Sel.applyGripMode(b, "stretch", gb[1], null, { x: 10, y: 8 }, 1, 0.001);
  assert.ok(ra && rb, "both stretches should produce an entity");
  assert.strictEqual(ra.entity.end.y, 3);
  assert.strictEqual(rb.entity.end.y, 8);
  // The pre-drag entities are untouched, so one undo can restore both.
  assert.strictEqual(a.end.y, 0);
  assert.strictEqual(b.end.y, 5);
});

t("a multi-grip move carries every entity by the same displacement", () => {
  const a = line(0, 0, 10, 0), b = line(0, 5, 10, 5);
  const base = { x: 0, y: 0 }, to = { x: 2, y: 3 };
  const ra = Sel.applyGripMode(a, "move", base, null, to, 0, 0.001);
  const rb = Sel.applyGripMode(b, "move", base, null, to, 0, 0.001);
  assert.ok(ra && rb, "move should apply to both");
  assert.deepStrictEqual([ra.entity.start.x, ra.entity.start.y], [2, 3]);
  assert.deepStrictEqual([rb.entity.start.x, rb.entity.start.y], [2, 8]);
});

t("the drag carries the other hot grips", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/const hotGrips = new Set<string>\(\);/.test(cad), "no hot-grip set");
  assert.ok(/extra: \{ i: number; gi: number; orig: DxfEntity \}\[\];/.test(cad), "GripDrag does not carry the hot grips");
  assert.ok(/for \(const k of hotGrips\)/.test(cad), "the drag does not collect the hot grips");
  assert.ok(/for \(const x of gripDrag\.extra\) \{[\s\S]{0,700}Sel11\.applyGripMode\(/.test(cad),
    "the move handler does not apply the mode to the extra grips");
});

t("Shift+click makes a grip hot without dragging, and Esc clears them", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/if \(ev\.shiftKey\) \{\s*if \(hotGrips\.has\(gkey\)\) hotGrips\.delete\(gkey\); else hotGrips\.add\(gkey\);/.test(cad),
    "Shift+click does not toggle a hot grip");
  assert.ok(/hotGrips\.clear\(\);\s*\n\s*\}/.test(cad) || /hotGrips\.clear\(\);/.test(cad), "Esc does not clear the hot grips");
  assert.ok(/drawGrip\(g\.x, g\.y, hot \? "#22c55e" : isHot \? "#ef4444" : "#3b82f6"\)/.test(cad),
    "hot grips are not drawn differently");
});

t("the whole drag is one undo action and says how many objects it touched", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/const moved: \{ before: DxfEntity; after: DxfEntity \}\[\] = \[\];/.test(cad), "the commit does not collect the moved entities");
  assert.ok(/withAssociativeDims\(moved\.map\(\(p\) => p\.before\), moved\.map\(\(p\) => p\.after\)\)/.test(cad),
    "the commit does not build one undo action from every moved entity");
  assert.ok(/Grip edit: \$\{moved\.length\} objects updated \(Ctrl\+Z to undo\)\./.test(cad), "no multi-object result line");
});

console.log(`cad-multi-grip: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
