/*
 * A patterned hatch must never look like a solid fill (#893).
 *
 * The viewer used to swap a hatch to a 0.35 fill once its pattern lines came
 * closer than 3 px on screen, and at sheet zoom every ordinary architectural
 * hatch is inside that, so a hatched area and a filled area looked the same.
 * Now the lines are always drawn, the only fill is a 0.10 underlay, and the
 * number of lines drawn for one hatch is bounded by thinning them evenly.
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

t("the underlay is 0.10, far below the 0.35 that read as a solid fill", () => {
  assert.strictEqual(M.HATCH_UNDERLAY_ALPHA, 0.1);
  assert.ok(M.HATCH_UNDERLAY_ALPHA < 0.2, "an underlay that close to opaque is the bug again");
});

t("the underlay appears while lines are readable and drops below a pixel", () => {
  assert.strictEqual(M.hatchUnderlayAlpha(3), 0.1);
  assert.strictEqual(M.hatchUnderlayAlpha(1), 0.1);
  assert.strictEqual(M.hatchUnderlayAlpha(0.99), 0);
  assert.strictEqual(M.hatchUnderlayAlpha(0.2), 0);
  assert.strictEqual(M.hatchUnderlayAlpha(Number.NaN), 0);
});

t("lines are thinned, never dropped, past the per-hatch cap", () => {
  assert.strictEqual(M.HATCH_MAX_SEGMENTS, 4000);
  assert.strictEqual(M.hatchLineStride(1200, 0.5), 1, "2400 lines is under the cap");
  assert.strictEqual(M.hatchLineStride(1200, 0.3), 1, "4000 lines is exactly the cap");
  assert.strictEqual(M.hatchLineStride(1200, 0.1), 3, "12000 lines draws every third");
  assert.strictEqual(M.hatchLineStride(1200, 0.01), 30);
  assert.strictEqual(M.hatchLineStride(0, 0.5), 1);
  assert.strictEqual(M.hatchLineStride(1200, 0), 1, "a degenerate spacing must not divide by zero");
  assert.strictEqual(M.hatchLineStride(Number.NaN, 1), 1);
});

t("a dense ANSI31 over a big sheet still draws lines, bounded by the cap", () => {
  const box = { minX: 0, minY: 0, maxX: 4000, maxY: 3000 };
  const fam = M.hatchFamilies("ANSI31", 45, 1)[0];
  const rad = (fam.angle * Math.PI) / 180;
  const fams = [{ angle: rad, base: [0, 0], offset: [-Math.sin(rad) * fam.spacing, Math.cos(rad) * fam.spacing], dashes: [] }];
  const plain = M.hatchPatternLineSegments(box, fams);
  assert.ok(plain.length > 100, "a 4 x 3 m sheet at ANSI31 spacing has hundreds of lines, got " + plain.length);
  // Thinned the way drawHatch thins: offsets multiplied by the stride.
  const spanPx = Math.hypot(box.maxX - box.minX, box.maxY - box.minY);
  const stride = M.hatchLineStride(spanPx, fam.spacing);
  const thinned = M.hatchPatternLineSegments(box, fams.map((f) => ({ ...f, offset: [f.offset[0] * stride, f.offset[1] * stride] })));
  assert.ok(thinned.length > 0, "thinning must keep the family, not drop it");
  assert.ok(thinned.length <= plain.length, "thinning cannot add lines");
  assert.ok(Math.abs(plain.length / thinned.length - stride) < 1, "the stride thins by roughly its factor");
});

t("a hatch whose family would overflow the generator still draws", () => {
  // A very fine pattern over a large sheet is ~40k lines: past the generator's
  // own limit it returns nothing at all, so the stride has to thin it first.
  const box = { minX: 0, minY: 0, maxX: 4000, maxY: 3000 };
  const spacing = 0.1;
  const rad = Math.PI / 4;
  const f = { angle: rad, base: [0, 0], offset: [-Math.sin(rad) * spacing, Math.cos(rad) * spacing], dashes: [] };
  assert.strictEqual(M.hatchPatternLineSegments(box, [f], 4000).length, 0, "unthinned, the generator drops the family");
  const stride = M.hatchLineStride(Math.hypot(4000, 3000), spacing);
  assert.ok(stride > 1, "this pattern needs thinning, got stride " + stride);
  const thinned = M.hatchPatternLineSegments(box, [{ ...f, offset: [f.offset[0] * stride, f.offset[1] * stride] }], M.HATCH_MAX_SEGMENTS + 8);
  assert.ok(thinned.length > 0 && thinned.length <= M.HATCH_MAX_SEGMENTS + 8, "thinned lines: " + thinned.length);
});

t("the viewer draws lines at every zoom and keeps only the light underlay", () => {
  const view = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  const at = view.indexOf("function drawHatch(");
  assert.ok(at > 0, "drawHatch not found");
  const body = view.slice(at, at + 6000);
  assert.ok(!/globalAlpha\s*=\s*0\.35/.test(body), "the 0.35 fill that read as a solid fill is back");
  assert.ok(!/spacing\)\s*\*\s*v\.scale\s*<\s*3/.test(body), "the 3 px solid-fill threshold is back");
  assert.ok(/M\.hatchUnderlayAlpha\(/.test(body), "drawHatch must use the shared underlay rule");
  assert.ok(/M\.hatchLineStride\(/.test(body), "drawHatch must bound the lines per hatch");
  assert.ok(/c\.stroke\(\)/.test(body), "the pattern lines must be stroked");
});

console.log(`\ncad-hatch-density: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

// ── the bound that keeps his layout file openable (#894 regression, #896) ──
const os2 = require('os');
const OUT = require('fs').mkdtempSync(require('path').join(os.tmpdir(), 'hatch-math-'));
require('fs').writeFileSync(require('path').join(OUT, 'package.json'), JSON.stringify({ type: 'commonjs' }));
require('child_process').execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir "${OUT}" --module commonjs --target es2020 --skipLibCheck`, { cwd: require('path').join(__dirname, '..'), stdio: 'pipe' });
const findJs = (d, n) => { for (const f of require('fs').readdirSync(d, { withFileTypes: true })) { const p2 = require('path').join(d, f.name); if (f.isDirectory()) { const r = findJs(p2, n); if (r) return r; } else if (f.name === n) return p2; } };
const M2 = require(findJs(OUT, 'viewer-math.js'));
t('one hatch is bounded by its share of the screen', () => {
  const screen = M2.hatchLineBudget(1280 * 720);
  assert.strictEqual(screen, M2.HATCH_MAX_SEGMENTS, 'a full-screen hatch should hit the per-hatch cap');
  assert.ok(M2.hatchLineBudget(128 * 128) < 1000, 'a small hatch should ask for few lines');
});
t('the frame budget bounds every hatch together', () => {
  assert.ok(M2.HATCH_FRAME_LINES >= 10000 && M2.HATCH_FRAME_LINES <= 30000, `frame budget ${M2.HATCH_FRAME_LINES}`);
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src/features/cad-viewer.ts'), 'utf8');
  assert.ok(/hatchLinesLeft = M\.HATCH_FRAME_LINES/.test(src), 'render() does not reset the hatch budget');
  assert.ok(/hatchLinesLeft -= lineBudget/.test(src), 'drawHatch does not consume the hatch budget');
  assert.ok(/lineBudget < 8/.test(src), 'drawHatch has no exhausted-budget path');
});
t('a tiny hatch still gets its lines', () => { assert.strictEqual(M2.hatchLineBudget(16), 8); });
t('a huge hatch is capped at the per-hatch maximum', () => { assert.strictEqual(M2.hatchLineBudget(1e9), M2.HATCH_MAX_SEGMENTS); });
t('a hatch with no visible area draws nothing', () => {
  assert.strictEqual(M2.hatchLineBudget(0), 0);
  assert.strictEqual(M2.hatchLineBudget(NaN), 0);
});
t('the stride thins to the budget it is given', () => {
  const stride = M2.hatchLineStride(20000, 0.5, 1000);
  assert.ok(20000 / 0.5 / stride <= 1000, 'stride does not reach the budget');
});
t('431 hatches cannot exceed the frame budget, which is what killed the page', () => {
  // The regression: each hatch asked for up to 4000 lines and nothing bounded
  // the total, so a layout with hundreds of hatches asked for 1.7 million lines
  // per frame while the view fitted itself on open.
  let left = M2.HATCH_FRAME_LINES;
  let drawn = 0;
  for (let i = 0; i < 431; i++) {
    const budget = Math.min(M2.hatchLineBudget(1280 * 720), Math.max(0, left));
    if (budget < 8) break;
    left -= budget;
    drawn += budget;
  }
  assert.ok(drawn <= M2.HATCH_FRAME_LINES, `the frame drew ${drawn} lines`);
  assert.ok(drawn >= 10000, `the frame drew only ${drawn} lines`);
});
t('the viewer uses the screen budget, not the per-hatch maximum', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src/features/cad-viewer.ts'), 'utf8');
  assert.ok(/hatchLineBudget\(areaPx\)/.test(src), 'drawHatch does not use hatchLineBudget');
  assert.ok(/hatchLineStride\(spanPx, spacingPx, lineBudget\)/.test(src), 'the stride is not bounded by the line budget');
  assert.ok(!/hatchLineStride\(spanPx, spacingPx\)/.test(src), 'drawHatch still uses the unbounded stride');
});
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
