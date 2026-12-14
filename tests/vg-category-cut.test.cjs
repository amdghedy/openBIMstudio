/**
 * Per-category cuttability (V/G "Cut" / "Projection") — unit tests.
 *
 * The decision lives in src/modules/view-templates/vg-cut.ts, a pure module, so
 * it compiles and runs in node with no store or DOM. The source pins at the
 * bottom prove the plan generator, the section generator and the V/G resolver
 * actually read it, because a pure function nobody calls fixes nothing.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "vg-category-cut-"));
execSync(
  `npx tsc src/modules/view-templates/vg-cut.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const m = require(findEmitted(out, "vg-cut.js"));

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
const t = (n, f) => {
  try { f(); pass++; console.log("  ok  " + n); }
  catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; }
};

// ── the category's mode ─────────────────────────────────────────────────
t("no override, no row, or an empty row all cut (today's behaviour)", () => {
  assert.strictEqual(m.resolveCategoryCut(undefined), "cut");
  assert.strictEqual(m.resolveCategoryCut(null), "cut");
  assert.strictEqual(m.resolveCategoryCut({}), "cut");
  assert.strictEqual(m.resolveCategoryCut({ cut: null }), "cut");
  assert.strictEqual(m.resolveCategoryCut({ cut: "cut" }), "cut");
});

t("an explicit projection is projection", () => {
  assert.strictEqual(m.resolveCategoryCut({ cut: "projection" }), "projection");
});

t("an unknown stored value falls back to cut rather than inventing a mode", () => {
  assert.strictEqual(m.resolveCategoryCut({ cut: "hidden" }), "cut");
  assert.strictEqual(m.resolveCategoryCut({ cut: "" }), "cut");
});

// ── the classification ──────────────────────────────────────────────────
t("projection demotes a cut to the below band", () => {
  assert.strictEqual(m.demoteCut("cut", "projection"), "below");
});

t("projection leaves every other band alone", () => {
  assert.strictEqual(m.demoteCut("below", "projection"), "below");
  assert.strictEqual(m.demoteCut("overhead", "projection"), "overhead");
  assert.strictEqual(m.demoteCut("beyond", "projection"), "beyond");
  assert.strictEqual(m.demoteCut("hidden", "projection"), "hidden");
});

t("a cutting category is never demoted", () => {
  assert.strictEqual(m.demoteCut("cut", "cut"), "cut");
  assert.strictEqual(m.demoteCut("below", "cut"), "below");
  assert.strictEqual(m.demoteCut("overhead", "cut"), "overhead");
});

// ── source pins: the app has to read the decision ───────────────────────
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

t("the plan generator demotes with the V/G cut hook", () => {
  const s = read("src/modules/drawings/plan-generator.ts");
  assert.match(s, /import \{ demoteCut \} from "\.\.\/view-templates\/vg-cut"/);
  assert.match(s, /visibility\?\.cut && !visibility\.cut\(el\)\) elevKind = demoteCut\(elevKind, "projection"\)/);
});

t("the plan view hands the generator the view's own V/G answer", () => {
  const s = read("src/modules/views/generators/plan.ts");
  assert.match(s, /cut: \(el\) => resolve\(el\)\.cut !== "projection"/);
});

t("the section generator does not cut a projection category", () => {
  const s = read("src/modules/views/generators/section.ts");
  assert.match(s, /resolve\(el\)\.cut === "projection"/);
});

t("the V/G resolver reports the category's mode", () => {
  const s = read("src/modules/view-templates/vg-apply.ts");
  assert.match(s, /resolveCategoryCut\(ov\) === "projection"/);
});

t("the V/G dialog exposes the setting as a per-category column", () => {
  const s = read("src/modules/view-templates/vg-dialog.ts");
  assert.match(s, /select class="vg-cut"/);
  assert.match(s, /<th style="width:104px">Cut<\/th>/);
});

console.log(`\n${pass} passed, ${fail} failed`);
