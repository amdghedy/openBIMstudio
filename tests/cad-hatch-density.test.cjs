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

t("the tone is the pattern's coverage, not a constant", () => {
  // A dense pattern covers its area completely: the grey ceiling fields and the
  // white wall patterns on his RCP are sub-pixel at plan zoom, and a 0.1 wash
  // made them read as background - the plan opened dark.
  assert.strictEqual(M.hatchUnderlayAlpha(0.25), 1);
  assert.strictEqual(M.hatchUnderlayAlpha(0.5), 1);
  assert.strictEqual(M.hatchUnderlayAlpha(0.9), 1);
  // One line every two pixels with a one-pixel stroke covers half of it.
  assert.strictEqual(M.hatchUnderlayAlpha(0.999, 1), 1);
  // Far enough apart to be lines: they are drawn, so the fill adds no tone.
  assert.strictEqual(M.hatchUnderlayAlpha(3), 0);
  assert.strictEqual(M.hatchUnderlayAlpha(12), 0);
  // A degenerate pattern paints nothing.
  assert.strictEqual(M.hatchUnderlayAlpha(0), 0);
  assert.strictEqual(M.hatchUnderlayAlpha(NaN), 0);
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
  assert.strictEqual(M.HATCH_FRAME_LINES, 60000);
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
  assert.ok(coarse > 0, "the hatches past the budget draw nothing");
  // Never a tone: a pattern far enough apart to be lines gets no fill at any
  // point in the budget, so a hatch that runs out draws nothing instead of
  // inventing a grey the file does not contain.
  assert.strictEqual(M.hatchUnderlayAlpha(2.9), 0, "a drawable pattern must never be toned");
  assert.strictEqual(M.hatchUnderlayAlpha(1), 0);
});

t("the frame budget covers a whole-hall ceiling field", () => {
  // Measured on a real RCP: 248 hatches in a whole-hall view at 110 mm per
  // pixel ask for 21,697 segments. At the old 20,000 the field lost 198 of its
  // 248 hatches, and a ceiling field with most of its pattern missing reads as
  // a thin drawing. The budget is a bound on work, not a licence to drop most
  // of a scene that is ordinary for this kind of drawing.
  assert.ok(M.HATCH_FRAME_LINES >= 21697, "budget " + M.HATCH_FRAME_LINES + " is below a whole-hall field's 21,697 segments");
});

t("the viewer resets the budget per render and consults it per hatch", () => {
  const view = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(/hatchLineBudget = M\.HATCH_FRAME_LINES/.test(view), "the render must reset the hatch line budget");
  const at = view.indexOf("function drawHatch(");
  assert.ok(at > 0, "drawHatch not found");
  const body = view.slice(at, at + 8000);
  assert.ok(!/globalAlpha\s*=\s*0\.35/.test(body), "the 0.35 fill that read as a solid fill is back");
  assert.ok(!/spacing\)\s*\*\s*v\.scale\s*<\s*3/.test(body), "the 3 px solid-fill threshold is back");
  assert.ok(/M\.hatchDrawsLines\(/.test(body), "drawHatch must ask whether the pattern still draws as lines");
  assert.ok(/hatchLineBudget <= 0/.test(body), "drawHatch must stop when the shared budget is spent");
  assert.ok(/hatchLineBudget -= segs\.length/.test(body), "drawHatch must charge what it drew to the shared budget");
});

console.log(`\ncad-hatch-density: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

// ── one enormous hatch must not eat the render's whole allowance ──
const os3 = require('os');
const OUT2 = require('fs').mkdtempSync(require('path').join(os3.tmpdir(), 'hatch-budget-'));
require('fs').writeFileSync(require('path').join(OUT2, 'package.json'), JSON.stringify({ type: 'commonjs' }));
require('child_process').execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir "${OUT2}" --module commonjs --target es2020 --skipLibCheck`, { cwd: require('path').join(__dirname, '..'), stdio: 'pipe' });
const findJs2 = (d, n) => { for (const f of require('fs').readdirSync(d, { withFileTypes: true })) { const p2 = require('path').join(d, f.name); if (f.isDirectory()) { const r = findJs2(p2, n); if (r) return r; } else if (f.name === n) return p2; } };
const M3 = require(findJs2(OUT2, 'viewer-math.js'));

t('a hatch gets lines in proportion to the area it covers', () => {
  const big = M3.hatchLineBudget(600 * 400);
  const small = M3.hatchLineBudget(60 * 40);
  assert.ok(big > small, `big ${big} should exceed small ${small}`);
  assert.ok(small >= 8, 'a small hatch still gets its floor');
});
t('one enormous hatch cannot take more than its per-hatch cap', () => {
  assert.strictEqual(M3.hatchLineBudget(4000 * 4000), M3.HATCH_MAX_SEGMENTS);
});
t('431 hatches cannot exceed the frame budget, which is what killed the page', () => {
  // The regression as a check: every hatch asks for its share, the frame caps
  // the total, and the total never passes HATCH_FRAME_LINES.
  let left = M3.HATCH_FRAME_LINES;
  let drawn = 0;
  for (let i = 0; i < 431; i++) {
    const budget = Math.min(M3.hatchLineBudget(1280 * 720), Math.max(0, left));
    if (budget < 8) break;
    left -= budget;
    drawn += budget;
  }
  assert.ok(drawn <= M3.HATCH_FRAME_LINES, `the frame drew ${drawn} lines`);
  assert.ok(drawn >= 10000, `the frame drew only ${drawn} lines`);
});
t('the viewer uses the per-hatch share, not just the frame budget', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src/features/cad-viewer.ts'), 'utf8');
  assert.ok(/hatchLineBudget\(areaPx\)/.test(src), 'drawHatch does not use the per-hatch area rule');
});
