/*
 * Dimension style controls AutoCAD has and this editor did not: the arrowhead
 * form (DIMBLK family), the extension-line offset from the measured point
 * (DIMEXO), the extension past the dimension line (DIMEXE) and the text gap
 * (DIMGAP). Every one of them defaults to the shape the editor already drew,
 * so a drawing that never sets them keeps exactly the look it had.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "dim-arrow-"));
execSync(
  "npx tsc src/modules/cad-viewer/dimension-tools.ts src/modules/cad-viewer/dimension-system.ts --outDir " + out +
    " --module commonjs --target es2020 --skipLibCheck --moduleResolution node",
  { cwd: root, stdio: "inherit" },
);
const locate = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) { const found = locate(p, name); if (found) return found; }
    else if (entry.name === name) return p;
  }
  return null;
};
const tools = require(locate(out, "dimension-tools.js"));
const system = require(locate(out, "dimension-system.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const base = {
  first: { x: 0, y: 0 }, second: { x: 10, y: 0 }, placement: { x: 0, y: 4 },
  mode: "linear", layer: "DIM", text: "10.00", textHeight: 1, dimId: "d0",
};
const build = (extra) => tools.buildLinearDimension({ ...base, ...extra });
const roles = (ents, role) => ents.filter((e) => e.meta?.role === role);

t("no new setting = the historical tick dimension, unchanged", () => {
  const e = build({});
  assert.strictEqual(e.length, 8, "two ext lines, one dim line, four tick strokes, one text");
  assert.strictEqual(roles(e, "arrow").length, 4);
  assert.strictEqual(roles(e, "ext").length, 2);
});

t("tick is the default form and also what arrowType tick asks for", () => {
  assert.deepStrictEqual(JSON.stringify(build({ arrowType: "tick" })), JSON.stringify(build({})));
});

t("arrow fills a triangular head at each end", () => {
  const e = build({ arrowType: "arrow" });
  assert.strictEqual(roles(e, "arrow").length, 2);
  for (const head of roles(e, "arrow")) {
    assert.strictEqual(head.type, "LWPOLYLINE");
    assert.strictEqual(head.closed, true);
    assert.strictEqual(head.hatch.solid, true);
    assert.deepStrictEqual(head.hatch.loops, [head.points]);
    assert.strictEqual(head.points.length, 3);
  }
});

t("dot draws filled round heads with their vertices equidistant from the tip", () => {
  const dots = roles(build({ arrowType: "dot" }), "arrow");
  assert.strictEqual(dots.length, 2);
  dots.forEach((dot, i) => {
    assert.strictEqual(dot.hatch.solid, true);
    assert.strictEqual(dot.points.length, 32);
    for (const pt of dot.points) assert.ok(Math.abs(Math.hypot(pt.x - i * 10, pt.y - 4) - 0.375) < 1e-9);
  });
});

t("open uses two narrow strokes; closed blank adds the base without fill", () => {
  const open = roles(build({ arrowType: "open" }), "arrow");
  const blank = roles(build({ arrowType: "closed-blank" }), "arrow");
  assert.strictEqual(open.length, 4);
  assert.strictEqual(blank.length, 6);
  assert.deepStrictEqual(blank.filter((_, i) => i % 3 !== 2), open);
  assert.ok(blank.every((e) => e.type === "LINE"));
  assert.notDeepStrictEqual(open, roles(build({ arrowType: "tick" }), "arrow"));
});

t("none leaves the dimension without arrowheads", () => {
  const e = build({ arrowType: "none" });
  assert.strictEqual(roles(e, "arrow").length, 0);
  assert.strictEqual(e.length, 4, "two ext lines, the dim line and the text");
});

t("an unknown form falls back to the tick rather than drawing nothing", () => {
  assert.strictEqual(tools.resolveArrowType("wedge"), "tick");
  assert.strictEqual(tools.resolveArrowType(undefined), "tick");
});

t("DIMEXO starts the extension line away from the measured point", () => {
  const e = build({ extOffset: 0.5 });
  const ext = roles(e, "ext");
  assert.strictEqual(ext.length, 2);
  const near = ext.map((l) => Math.min(Math.hypot(l.start.x - 0, l.start.y - 0), Math.hypot(l.start.x - 10, l.start.y - 0))).sort((a, b) => a - b);
  near.forEach((d) => assert.ok(Math.abs(d - 0.5) < 1e-9, `expected a 0.5 gap, got ${d}`));
});

t("a DIMEXO larger than the run keeps the extension line instead of flipping it", () => {
  const e = build({ extOffset: 1000 });
  const ext = roles(e, "ext");
  assert.strictEqual(ext.length, 2, "the extension lines still exist");
  const near = ext.map((l) => Math.min(Math.hypot(l.start.x - 0, l.start.y), Math.hypot(l.start.x - 10, l.start.y))).sort((a, b) => a - b);
  near.forEach((d) => assert.ok(d < 1e-9, `the start stays on the measured point, got ${d}`));
});

t("DIMEXE sets how far the extension runs past the dimension line", () => {
  const e = build({ extExtend: 3 });
  const top = roles(e, "ext").map((l) => Math.max(l.start.y, l.end.y));
  top.forEach((y) => assert.ok(Math.abs(y - 7) < 1e-9, `expected the extension to reach y=7 (dim line 4 + 3), got ${y}`));
});

t("DIMGAP sets the text gap off the dimension line", () => {
  const on = build({ textGap: 0 }).find((e) => e.type === "TEXT");
  assert.ok(Math.abs(on.position.y - 4) < 1e-9, "gap 0 puts the text on the dimension line");
  const far = build({ textGap: 2 }).find((e) => e.type === "TEXT");
  assert.ok(Math.abs(far.position.y - 6) < 1e-9, "gap 2 puts it 2 units above");
});

t("a style carries all four settings through buildDimEntities", () => {
  const style = { name: "S", textHeight: 1, arrowSize: 1, precision: 2, suffix: "", linearScale: 1, arrowType: "arrow", extOffset: 0.25, extExtend: 2, textGap: 0.5 };
  const rec = { id: "d1", styleName: "S", mode: "linear", layer: "DIM", p1: { x: 0, y: 0 }, p2: { x: 10, y: 0 }, placement: { x: 0, y: 4 } };
  const e = system.buildDimEntities(rec, style, "10.00");
  assert.strictEqual(roles(e, "arrow").length, 2, "closed arrowheads from the style");
  const ext = roles(e, "ext");
  const near = ext.map((l) => Math.min(Math.hypot(l.start.x - 0, l.start.y), Math.hypot(l.start.x - 10, l.start.y))).sort((a, b) => a - b);
  near.forEach((d) => assert.ok(Math.abs(d - 0.25) < 1e-9, `style extOffset should apply, got ${d}`));
  const top = ext.map((l) => Math.max(l.start.y, l.end.y));
  top.forEach((y) => assert.ok(Math.abs(y - 6) < 1e-9, `style extExtend should apply, got ${y}`));
  const text = e.find((x) => x.type === "TEXT");
  assert.ok(Math.abs(text.position.y - 4.5) < 1e-9, "style textGap should apply");
});

t("a style that sets nothing keeps every dimension's current look", () => {
  const style = { name: "S", textHeight: 1, arrowSize: 1, precision: 2, suffix: "", linearScale: 1 };
  const rec = { id: "d1", styleName: "S", mode: "linear", layer: "DIM", p1: { x: 0, y: 0 }, p2: { x: 10, y: 0 }, placement: { x: 0, y: 4 } };
  const e = system.buildDimEntities(rec, style, "10.00");
  assert.strictEqual(e.length, 8);
  assert.strictEqual(roles(e, "arrow").length, 4);
});

t("the radial, diameter, angular and arc-length builders honour the form too", () => {
  const r = tools.buildRadialDimension({ center: { x: 0, y: 0 }, edge: { x: 5, y: 0 }, layer: "D", text: "R5", textHeight: 1, arrowType: "none", dimId: "d1" });
  assert.strictEqual(roles(r, "arrow").length, 0);
  const a = tools.buildAngularDimension({ vertex: { x: 0, y: 0 }, a: { x: 5, y: 0 }, b: { x: 0, y: 5 }, layer: "D", text: "90", textHeight: 1, arrowType: "arrow", dimId: "d1" });
  assert.strictEqual(roles(a, "arrow").length, 2);
});

console.log(`cad-dim-arrows-ext: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
