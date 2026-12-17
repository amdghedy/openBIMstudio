/**
 * A block reference must draw, and fit, exactly like the same drawing with its
 * references expanded (#868, INSERT rendering).
 *
 * Three defects made the native path differ from the expanded one on the same
 * file at the same view:
 *
 *   1. the ZOOM EXTENTS trim sampled one box per reference, so far geometry
 *      packed inside a reference was 2% of the sample instead of 1.8% and the
 *      98th-percentile limit inflated to swallow the whole content box - the
 *      frame came out empty (scale 0.000109 instead of 0.06287 on his file);
 *   2. every child stroked at the reference's lineweight and alpha, because
 *      the child loop set only the colour;
 *   3. a kept reference drew its whole definition, sub-pixel geometry included,
 *      while the expanded path culls anything under 0.4 px on both axes.
 *
 * The first is behavioural and pinned here. The other two live in the draw
 * loop, which needs a canvas, so they are pinned by their source shape.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "block-ref-paint-"));
execSync(
  `npx tsc src/modules/cad-viewer/viewer-math.ts src/modules/drawings/block-refs.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const M = require(find(out, "viewer-math.js"));
const B = require(find(out, "block-refs.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

const L = (x1, y1, x2, y2, layer = "0") => ({ type: "LINE", layer, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const blk = (name, entities) => ({ name, base: { x: 0, y: 0, z: 0 }, entities, attdefs: [] });

// A reference whose definition holds 4 lines, placed at a known point.
const fourLines = [L(0, 0, 10, 0), L(10, 0, 10, 10), L(10, 10, 0, 10), L(0, 10, 0, 0)];
const blocks = { BOX4: blk("BOX4", fourLines) };
B.setActiveBlocks(blocks);

t("primitiveBoxes counts primitives, not references", () => {
  const ins = { type: "INSERT", layer: "0", name: "BOX4", position: { x: 100, y: 200, z: 0 }, scale: { x: 1, y: 1, z: 1 }, rotation: 0 };
  const boxes = M.primitiveBoxes([ins]);
  assert.strictEqual(boxes.length, 4, "one box per resolved line, got " + boxes.length);
  // and they land where the reference places them, not at the definition's origin
  assert.strictEqual(Math.min(...boxes.map((b) => b.minX)), 100);
  assert.strictEqual(Math.min(...boxes.map((b) => b.minY)), 200);
});

t("the fit is identical whether the far geometry is top level or inside a reference", () => {
  // The shape of his file: a tight drawing plus far geometry, 1.8% of the
  // primitives. Expanded, every primitive is top level; native, the far ones
  // sit inside one reference.
  const near = [];
  for (let i = 0; i < 200; i++) near.push(L(607340 + i * 30, 807120 + i * 25, 607350 + i * 30, 807130 + i * 25, "LH-HARD"));
  const farDef = [L(0, 0, 1216440, 1624310), L(0, 0, 2432840, 3248620)];
  const farBlocks = { FAR: blk("FAR", farDef) };
  const expanded = [...near, ...farDef.map((e) => ({ ...e, start: { x: e.start.x, y: e.start.y }, end: { x: e.end.x, y: e.end.y } }))];
  B.setActiveBlocks(farBlocks);
  const nativeList = [...near, { type: "INSERT", layer: "0", name: "FAR", position: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, rotation: 0 }];
  const expView = M.fitViewToGeometry(M.primitiveBoxes(expanded), 1010, 403, 0.06, 0, null, true);
  const natView = M.fitViewToGeometry(M.primitiveBoxes(nativeList), 1010, 403, 0.06, 0, null, true);
  assert.ok(expView && natView, "both fits return a view");
  assert.strictEqual(natView.scale, expView.scale, "same scale: " + natView.scale + " vs " + expView.scale);
  assert.strictEqual(natView.cx, expView.cx);
  assert.strictEqual(natView.cy, expView.cy);
  // and the sample really is the same size, which is what made the old rule diverge
  assert.strictEqual(M.primitiveBoxes(nativeList).length, M.primitiveBoxes(expanded).length);
});

t("the reference-level sample is the mechanism: fewer boxes, a different limit", () => {
  // The rule counts boxes, so replacing 202 primitives with 201 references (one
  // reference carrying two of them) changes the sample the percentile is taken
  // over. That is the whole defect: same drawing, different answer.
  const near = [];
  for (let i = 0; i < 200; i++) near.push(L(607340 + i * 30, 807120 + i * 25, 607350 + i * 30, 807130 + i * 25, "LH-HARD"));
  const farBlocks = { FAR: blk("FAR", [L(0, 0, 1216440, 1624310), L(0, 0, 2432840, 3248620)]) };
  B.setActiveBlocks(farBlocks);
  const nativeList = [...near, { type: "INSERT", layer: "0", name: "FAR", position: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, rotation: 0 }];
  const refBoxes = nativeList.map((e) => M.entityBBox(e));
  const primBoxes = M.primitiveBoxes(nativeList);
  assert.strictEqual(refBoxes.length, 201);
  assert.strictEqual(primBoxes.length, 202);
  const limitOf = (boxes) => {
    const cx = boxes.map((b) => (b.minX + b.maxX) / 2), cy = boxes.map((b) => (b.minY + b.maxY) / 2);
    const med = (a) => a.slice().sort((p, q) => p - q)[Math.floor(a.length / 2)];
    const mx = med(cx), my = med(cy);
    const d = boxes.map((b) => Math.hypot((b.minX + b.maxX) / 2 - mx, (b.minY + b.maxY) / 2 - my)).sort((p, q) => p - q);
    return d[Math.floor(d.length * 0.98)] * 1.05;
  };
  assert.notStrictEqual(limitOf(refBoxes), limitOf(primBoxes), "the two samples give different limits");
});

t("a layer-0 child takes the reference's layer", () => {
  const refBlocks = { WITH0: blk("WITH0", [L(0, 0, 5, 0, "0"), L(0, 5, 5, 5, "KEEP")]) };
  const ins = { type: "INSERT", layer: "GR-XREF", name: "WITH0", position: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, rotation: 0 };
  const kids = B.resolveInsert(refBlocks, ins);
  const layers = kids.map((k) => k.layer).sort();
  assert.deepStrictEqual(layers, ["GR-XREF", "KEEP"], "layer 0 inherited, the child's own layer kept: " + JSON.stringify(layers));
});

t("the child loop draws a child like an expanded entity", () => {
  const src = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  const at = src.indexOf("case \"INSERT\": {");
  assert.ok(at > 0, "INSERT case present in drawEntity");
  const loop = src.slice(at, at + 2600);
  assert.ok(/c\.lineWidth\s*=/.test(loop), "sets the child's lineweight");
  assert.ok(/c\.globalAlpha\s*=\s*alphaOf\(k\)/.test(loop), "sets the child's alpha");
  assert.ok(/entityBBox\(k\)/.test(loop) && /0\.4/.test(loop), "applies the same sub-pixel cull the expanded path applies");
});

console.log(`\n${pass} passed, ${fail} failed`);
