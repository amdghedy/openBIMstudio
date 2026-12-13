/**
 * View-range semantics unit tests (R10 — Revit floor plan parity).
 * Pure geometry from src/modules/drawings/plan-view-range.ts: compile the
 * module with tsc and require it (house test pattern, as plan-openings-r7
 * and plan-poche). Source pins at the bottom prove the plan generator and
 * both renderers actually use the module.
 *
 * Frame used throughout: associated level at elevation 0, Revit defaults
 * (cut 1.2, top 2.3, bottom 0, view depth 0) unless a test says otherwise.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "plan-view-range-r10-"));
execSync(
  `npx tsc src/modules/drawings/plan-view-range.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const m = require(findEmitted(out, "plan-view-range.js"));

// tsc mirrors the src/ layout into the out dir, so the emitted file sits at
// <out>/modules/drawings/plan-view-range.js — locate it by name.
function findEmitted(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      try { return findEmitted(p, name); } catch { /* keep searching */ }
    } else if (e.name === name) {
      return p;
    }
  }
  throw new Error(`emitted ${name} not found under ${dir}`);
}

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

const revit = () => m.resolveViewRangePlanes(0, 1.2, {
  viewRangeTop: 2.3, viewRangeBottom: 0, viewDepth: 0,
});
const classify = (elev, height, planes, flags) => m.classifyElevation(elev, height, planes, flags);

// ── Revit defaults ───────────────────────────────────────────────────────
t("defaults: Revit out-of-the-box view range (cut 1.2, top 2.3, bottom 0, depth 0)", () => {
  assert.deepStrictEqual({ ...m.REVIT_VIEW_RANGE_DEFAULTS }, {
    cutHeight: 1.2, top: 2.3, bottom: 0, viewDepth: 0,
  });
});

t("planes: Revit defaults at level 0 and level 3", () => {
  const p0 = revit();
  assert.deepStrictEqual([p0.cut, p0.top, p0.bottom, p0.depth], [1.2, 2.3, 0, 0]);
  const p3 = m.resolveViewRangePlanes(3, 1.2, { viewRangeTop: 2.3, viewRangeBottom: 0, viewDepth: 0 });
  assert.deepStrictEqual([p3.cut, p3.top, p3.bottom, p3.depth], [4.2, 5.3, 3, 3]);
});

t("planes: explicit Bottom / View Depth — band reaches the deeper of the two", () => {
  const p = m.resolveViewRangePlanes(0, 1.2, { viewRangeTop: 2.3, viewRangeBottom: 1, viewDepth: 4 });
  assert.deepStrictEqual([p.cut, p.top, p.bottom, p.depth], [1.2, 2.3, -1, -4]);
});

t("planes: legacy cutDepth fallback when viewDepth is absent", () => {
  const p = m.resolveViewRangePlanes(0, 1.2, { cutDepth: 0.5 });
  assert.strictEqual(p.depth, -0.5);
  assert.strictEqual(p.bottom, 0);
});

t("planes: Top is never below the cut plane", () => {
  const p = m.resolveViewRangePlanes(0, 1.2, { viewRangeTop: 0.5, viewRangeBottom: 0, viewDepth: 0 });
  assert.strictEqual(p.top, 1.2);
});

// ── Classification by cut-plane intersection ─────────────────────────────
t("classify: tall wall straddling the cut is CUT", () => {
  assert.strictEqual(classify(0, 3, revit()), "cut");
  assert.strictEqual(classify(0.5, 2, revit()), "cut");
});

t("classify: low wall that never reaches the cut is BELOW, not CUT", () => {
  assert.strictEqual(classify(0, 0.5, revit()), "below");
  assert.strictEqual(classify(0, 1.0, revit()), "below");
});

t("classify: wall whose base sits just above the cut is OVERHEAD", () => {
  assert.strictEqual(classify(1.22, 1, revit()), "overhead");
  assert.strictEqual(classify(1.5, 0.5, revit()), "overhead");
});

t("classify: footing entirely below Bottom is HIDDEN at Revit defaults", () => {
  assert.strictEqual(classify(-1, 0.5, revit()), "hidden");
  assert.strictEqual(classify(-3.5, 3, revit()), "hidden"); // top -0.5, below Bottom
  // ...but a wall whose top face sits exactly ON the Bottom plane still
  // shows (boundary touches show — same rule as the slab case below).
  assert.strictEqual(classify(-3, 3, revit()), "below");
});

t("classify: element entirely above Top is HIDDEN", () => {
  assert.strictEqual(classify(2.5, 1, revit()), "hidden");
  assert.strictEqual(classify(3, 3, revit()), "hidden");
});

t("classify: boundary touches show (slab top on Bottom, wall top on cut, base on Top)", () => {
  assert.strictEqual(classify(-0.3, 0.3, revit()), "below");   // slab top == Bottom
  assert.strictEqual(classify(0, 1.2, revit()), "cut");        // wall top == cut
  assert.strictEqual(classify(1.2, 1, revit()), "cut");        // base == cut
  assert.strictEqual(classify(2.3, 0.5, revit()), "overhead"); // base == Top
});

t("classify: Beyond band — below Bottom, at/above View Depth", () => {
  const p = m.resolveViewRangePlanes(0, 1.2, { viewRangeTop: 2.3, viewRangeBottom: 0, viewDepth: 1 });
  assert.strictEqual(p.bottom, 0);
  assert.strictEqual(p.depth, -1);
  assert.strictEqual(classify(-0.8, 0.5, p), "beyond");  // top -0.3
  assert.strictEqual(classify(-1.2, 0.2, p), "beyond");  // top == View Depth
  assert.strictEqual(classify(-1.5, 0.2, p), "hidden");  // top below View Depth
  assert.strictEqual(classify(0, 0.5, p), "below");      // still below, not beyond
});

// ── includeOverhead / includeBelow flags ─────────────────────────────────
t("flags: includeOverhead false suppresses overhead only", () => {
  assert.strictEqual(classify(1.5, 0.5, revit(), { includeOverhead: false }), "hidden");
  assert.strictEqual(classify(1.5, 0.5, revit(), { includeOverhead: true }), "overhead");
  assert.strictEqual(classify(0, 3, revit(), { includeOverhead: false }), "cut");
});

t("flags: includeBelow false suppresses below AND beyond", () => {
  assert.strictEqual(classify(0, 0.5, revit(), { includeBelow: false }), "hidden");
  const p = m.resolveViewRangePlanes(0, 1.2, { viewRangeTop: 2.3, viewRangeBottom: 0, viewDepth: 1 });
  assert.strictEqual(classify(-0.8, 0.5, p, { includeBelow: false }), "hidden");
  assert.strictEqual(classify(0, 3, revit(), { includeBelow: false }), "cut");
});

// ── Fail-without-fix: the legacy base-elevation expression ───────────────
// The old generator line was:
//   elev > cutElevation + 0.05 ? "overhead" : elev + height < bandLow ? "below" : "cut"
// with the old panel defaults (bandLow = level - 3). These cases prove it
// misclassified real geometry as CUT; if the classifier ever regresses to
// that expression, these tests fail.
const legacyKind = (elev, height, cutElevation = 1.2, bandLow = -3) =>
  elev > cutElevation + 0.05 ? "overhead" : elev + height < bandLow ? "below" : "cut";

t("legacy: old expression drew the misclassified elements as CUT", () => {
  assert.strictEqual(legacyKind(0, 0.5), "cut");       // low wall
  assert.strictEqual(legacyKind(1.22, 1), "cut");      // base just above cut
  assert.strictEqual(legacyKind(-1, 0.5), "cut");      // footing below Bottom
  assert.strictEqual(legacyKind(-0.8, 0.5, 1.2, -1), "cut"); // beyond band
  assert.strictEqual(legacyKind(2.5, 1), "overhead");  // above Top, drawn anyway
  // ...while the classifier gives the Revit answer for the same geometry:
  assert.strictEqual(classify(0, 0.5, revit()), "below");
  assert.strictEqual(classify(1.22, 1, revit()), "overhead");
  assert.strictEqual(classify(-1, 0.5, revit()), "hidden");
  assert.strictEqual(classify(2.5, 1, revit()), "hidden");
});

// ── Source pins: generator + renderers + defaults use the module ────────
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const pin = (n, re, src) => t(n, () => assert.ok(re.test(src), `missing: ${re}`));
const generator = read("src/modules/drawings/plan-generator.ts");
const adapter = read("src/modules/views/generators/plan.ts");
const panel = read("src/features/plan-view-panel.ts");
const store = read("src/modules/views/store.ts");
const planTypes = read("src/modules/drawings/plan-types.ts");

pin("generator: resolves planes via resolveViewRangePlanes", /resolveViewRangePlanes\(opts\.levelElevation, opts\.cutHeight/, generator);
pin("generator: classifies by cut-plane intersection", /classifyElevation\(elev, height, planes, rangeFlags\)/, generator);
pin("generator: hidden elements emit nothing", /if \(elevKind === "hidden"\) return;/, generator);
t("generator: old +0.05 tolerance expression is gone", () => {
  assert.ok(!/elev > cutElevation \+ 0\.05/.test(generator), "legacy classification still present");
});
pin("generator: columns use the classified kind, not hardcoded cut", /case "column":[\s\S]{0,900}?kind: elevKind/, generator);
pin("generator: column/footing poché only when CUT", /\(el\.type === "column" \|\| el\.type === "footing"\) && elevKind === "cut"/, generator);
pin("types: PlanLineKind includes beyond", /"beyond"\s+\/\/ element below Bottom but at\/above View Depth/, planTypes);
pin("adapter: Beyond has its own line style", /beyond:\s+stroke\("#b6bcc8", 0\.12, \[0\.4, 1\.0\]\)/, adapter);
pin("adapter: beyond segments route to the below layer", /seg\.kind === "below" \|\| seg\.kind === "beyond"\) scene\.layers\.below\.push\(entity\)/, adapter);
pin("panel: Beyond style in the main-canvas STYLE table", /beyond:\s+\{ stroke: "#c3c8d0", width: 0\.4, dash: "2 5" \}/, panel);
pin("panel: Revit defaults Top 2.3 / View Depth 0", /let planViewRangeTop = 2\.3;\nlet planViewRangeDepth = 0;/, panel);
pin("panel: main regenerate path passes the view-range offsets", /viewRangeTop: planViewRangeTop,\n\s+viewRangeBottom: planViewRangeBottom,\n\s+viewDepth: planViewRangeDepth,/, panel);
t("store: every plan view it creates gets Revit's defaults (Top 2.3, Bottom 0, Depth 0)", () => {
  // Named creators rather than a bare count: the seeds, createView, and the plan
  // view a level gets on demand all have to agree on the same defaults.
  for (const marker of ["function seedDefaultViews", "export function createView", "export function ensurePlanViewForLevel"]) {
    const at = store.indexOf(marker);
    assert.ok(at >= 0, `${marker} is missing from the view store`);
    const body = store.slice(at, at + 2500);
    assert.ok(/topHeight: 2\.3, bottomDepth: 0, viewDepth: 0/.test(body), `${marker} must use Revit's plan defaults`);
  }
  assert.ok(!/topHeight: 2\.4, bottomDepth: 1\.2, viewDepth: 4\.0/.test(store), "old seed defaults still present");
});

console.log(`=== plan-view-range-r10: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
