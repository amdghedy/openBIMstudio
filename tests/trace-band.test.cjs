// TRACE geometry and its wiring into the drawing engine.
// Run: node tests/trace-band.test.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
let pass = 0;
let fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n    " + (e && e.message)); }
};

// The module is TypeScript; run it through node's type stripper so the test
// needs no build step (the same approach as the other geometry tests).
const tmp = path.join(require("node:os").tmpdir(), "trace-band-probe.mjs");
fs.writeFileSync(tmp, `
import { traceBand, polygonArea } from ${JSON.stringify(path.join(root, "src/modules/cad-viewer/trace-band.ts"))};
const out = {
  straight: traceBand([{x:0,y:0},{x:10,y:0}], 2),
  straightArea: polygonArea(traceBand([{x:0,y:0},{x:10,y:0}], 2)),
  l: traceBand([{x:0,y:0},{x:10,y:0},{x:10,y:10}], 2),
  lArea: polygonArea(traceBand([{x:0,y:0},{x:10,y:0},{x:10,y:10}], 2)),
  spike: traceBand([{x:0,y:0},{x:10,y:0},{x:0.01,y:0.01}], 2),
  single: traceBand([{x:1,y:1}], 2),
  zeroWidth: traceBand([{x:0,y:0},{x:10,y:0}], 0),
  dup: traceBand([{x:0,y:0},{x:0,y:0}], 2),
};
console.log(JSON.stringify(out));
`);
const g = JSON.parse(execFileSync(process.execPath, ["--experimental-strip-types", tmp], { encoding: "utf8" }).trim());

t("a straight trace is a band of the asked width", () => {
  assert.equal(g.straight.length, 4);
  const ys = [...new Set(g.straight.map((p) => Math.round(p.y * 1e6) / 1e6))].sort((a, b) => a - b);
  assert.deepEqual(ys, [-1, 1], "width 2 must sit at y = -1 and +1");
  assert.equal(Math.abs(g.straightArea), 20, "10 long x 2 wide = 20 sq units");
});

t("a right-angle trace miters the corner square", () => {
  assert.equal(Math.abs(g.lArea), 40, "10+8 length x 2 wide + the 2x2 corner = 40");
  const has = (x, y) => g.l.some((p) => Math.abs(p.x - x) < 1e-9 && Math.abs(p.y - y) < 1e-9);
  assert.ok(has(9, 1), "inner corner at 9,1");
  assert.ok(has(11, -1), "outer corner mitred out to 11,-1");
});

t("a doubling-back path is clamped, not spiked to infinity", () => {
  const max = Math.max(...g.spike.map((p) => Math.hypot(p.x, p.y)));
  assert.ok(max <= 10 + 4 * 2 + 1e-6, `miter must be capped at 4 widths, got radius ${max}`);
});

t("degenerate input makes no band", () => {
  assert.deepEqual(g.single, []);
  assert.deepEqual(g.zeroWidth, []);
  assert.deepEqual(g.dup, []);
});

t("TRACE is a command and emits a filled band", () => {
  const src = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(/\{ name: "TRACE",/.test(src), "TRACE must be in the command table");
  assert.ok(/tool === "trace" && pts\.length >= 2/.test(src), "TRACE must finish into a band");
  assert.ok(/TraceBand\.traceBand\(/.test(src), "the band geometry must come from trace-band.ts");
  const finish = src.slice(src.indexOf('tool === "trace" && pts.length >= 2'), src.indexOf('tool === "trace" && pts.length >= 2') + 900);
  assert.ok(/hatch: \{ solid: true/.test(finish), "the band must be filled, not outlined");
  assert.ok(/loops: \[band\.map/.test(finish), "the fill must carry its loops: the DXF writer reads hatch.loops and throws without them");
  assert.ok(/traceWidth/.test(src), "TRACE must carry a settable width");
});

t("CHANGE moves the selection to a change point and takes properties", () => {
  const src = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(/\{ name: "CHANGE",/.test(src), "CHANGE must be in the command table");
  const i = src.indexOf('cmd === "CHANGE"');
  assert.ok(i > 0, "CHANGE must be dispatched");
  // The whole CHANGE branch, up to the next command handler: a fixed character
  // window silently stops covering the branch when anything inside it grows.
  const next = src.indexOf('if (cmd === "', i + 10);
  const body = src.slice(i, next > i ? next : i + 2000);
  assert.ok(/setTool\("move"\)/.test(body), "the point form must move the selection");
  assert.ok(/chpropSelection\(/.test(body), "the Properties form must reuse the CHPROP patch");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
