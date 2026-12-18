/*
 * A patterned hatch must never look like a solid fill (#893), and the work it
 * costs must be bounded by the scene, not by the number of hatches (#896).
 *
 * Two shapes: lines when the pattern is at least a pixel apart, a light 10%
 * tone when it is not; and one line budget per render shared by every hatch, so
 * a sheet full of dense hatches cannot multiply a per-hatch cap into an
 * unbounded amount of work.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "hatch-density-"));
execSync(
  "npx tsc src/modules/cad-viewer/viewer-math.ts --outDir " + out + " --module commonjs --target es2020 --skipLibCheck --moduleResolution node",
  { cwd: root, stdio: "inherit" },
);
const find = (d, n) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { const r = find(p, n); if (r) return r; } else if (e.name === n) return p; } };
const M = require(find(out, "viewer-math.js"));

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };

t("the light tone is 0.10, far below the 0.35 that read as a solid fill", () => {
  assert.strictEqual(M.HATCH_UNDERLAY_ALPHA, 0.1);
  assert.strictEqual(M.hatchUnderlayAlpha(3), 0.1);
  assert.strictEqual(M.hatchUnderlayAlpha(0.2), 0.1);
  assert.strictEqual(M.hatchUnderlayAlpha(0), 0);
  assert.strictEqual(M.hatchUnderlayAlpha(Number.NaN), 0);
});

t("lines are drawn from one pixel apart and stand down below that", () => {
  assert.strictEqual(M.HATCH_LINE_MIN_PX, 1);
  assert.strictEqual(M.hatchDrawsLines(4), true);
  assert.strictEqual(M.hatchDrawsLines(1), true);
  assert.strictEqual(M.hatchDrawsLines(0.99), false, "a sub-pixel pattern is a tone, not lines");
  assert.strictEqual(M.hatchDrawsLines(Number.NaN), false);
});

t("one hatch is capped and thinned, never dropped", () => {
  assert.strictEqual(M.HATCH_MAX_SEGMENTS, 4000);
  assert.strictEqual(M.hatchLineStride(1200, 0.5), 1);
  assert.strictEqual(M.hatchLineStride(1200, 0.1), 3);
  assert.strictEqual(M.hatchLineStride(1200, 0), 1);
  const box = { minX: 0, minY: 0, maxX: 4000, maxY: 3000 };
  const fam = M.hatchFamilies("ANSI31", 45, 1)[0];
  const rad = (fam.angle * Math.PI) / 180;
  const f = { angle: rad, base: [0, 0], offset: [-Math.sin(rad) * fam.spacing, Math.cos(rad) * fam.spacing], dashes: [] };
  assert.ok(M.hatchPatternLineSegments(box, [f]).length > 100, "a normal hatch draws lines");
  const stride = M.hatchLineStride(Math.hypot(4000, 3000), 0.1);
  const thinned = M.hatchPatternLineSegments(box, [{ ...f, offset: [f.offset[0] * stride, f.offset[1] * stride] }], M.HATCH_MAX_SEGMENTS + 8);
  assert.ok(thinned.length > 0 && thinned.length <= M.HATCH_MAX_SEGMENTS + 8, "thinned lines: " + thinned.length);
});

t("the per-render budget bounds a scene of many hatches", () => {
  assert.strictEqual(M.HATCH_FRAME_LINES, 20000);
  // Two hundred hatches each wanting 4000 lines is 800k lines; the budget is
  // the ceiling for the whole render, so the scene degrades to the tone.
  const perHatch = M.HATCH_MAX_SEGMENTS;
  const hatches = 200;
  let budget = M.HATCH_FRAME_LINES, drawn = 0, coarse = 0;
  for (let i = 0; i < hatches; i++) {
    const maxLines = Math.min(perHatch, budget);
    if (maxLines <= 0) { coarse++; continue; }
    const n = Math.min(perHatch, maxLines);
    drawn += n;
    budget -= n;
  }
  assert.strictEqual(drawn, M.HATCH_FRAME_LINES, "the scene stops at the budget, not at hatches x cap");
  assert.ok(coarse > 0, "the hatches past the budget draw at the coarse level");
});

t("the viewer resets the budget per render and consults it per hatch", () => {
  const view = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(/hatchLineBudget = M\.HATCH_FRAME_LINES/.test(view), "the render must reset the hatch line budget");
  const at = view.indexOf("function drawHatch(");
  assert.ok(at > 0, "drawHatch not found");
  const body = view.slice(at, at + 6000);
  assert.ok(!/globalAlpha\s*=\s*0\.35/.test(body), "the 0.35 fill that read as a solid fill is back");
  assert.ok(!/spacing\)\s*\*\s*v\.scale\s*<\s*3/.test(body), "the 3 px solid-fill threshold is back");
  assert.ok(/M\.hatchDrawsLines\(/.test(body), "drawHatch must ask whether the pattern still draws as lines");
  assert.ok(/hatchLineBudget <= 0/.test(body), "drawHatch must stop when the shared budget is spent");
  assert.ok(/hatchLineBudget -= segs\.length/.test(body), "drawHatch must charge what it drew to the shared budget");
});

console.log(`\ncad-hatch-density: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
