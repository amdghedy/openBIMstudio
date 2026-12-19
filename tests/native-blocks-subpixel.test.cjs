// A block reference that is under a pixel on screen is a dot: drawing its whole
// definition stroke by stroke is the cost that made a ceiling plan of repeated
// devices unusable, and none of it can be seen. Display only - the reference and
// its block are untouched, and it draws in full as soon as it is big enough.
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(os.tmpdir(), "vm-sub-"));
execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const M = require(find(out, "viewer-math.js"));
const box = { minX: 0, minY: 0, maxX: 100, maxY: 40 };

console.log("== sub-pixel block references ==");

t("a reference under a pixel on its longer side is a dot", () => {
  assert.strictEqual(M.referenceIsSubPixel(box, { x: 1, y: 1 }, 0.005), true, "100 units at 0.005 px per unit is 0.5 px");
});

t("a reference at a pixel or more is drawn in full", () => {
  assert.strictEqual(M.referenceIsSubPixel(box, { x: 1, y: 1 }, 0.01), false, "100 units at 0.01 is 1 px");
  assert.strictEqual(M.referenceIsSubPixel(box, { x: 1, y: 1 }, 0.5), false);
});

t("the longer side decides, so a thin reference turned sideways still draws", () => {
  const thin = { minX: 0, minY: 0, maxX: 1000, maxY: 2 };
  assert.strictEqual(M.referenceIsSubPixel(thin, { x: 1, y: 1 }, 0.0005), true, "0.5 px along its length: invisible");
  assert.strictEqual(M.referenceIsSubPixel(thin, { x: 1, y: 1 }, 0.002), false, "2 px along its length: visible");
});

t("the reference's own scale counts, in both directions", () => {
  assert.strictEqual(M.referenceIsSubPixel(box, { x: 0.001, y: 0.001 }, 1), true, "scaled down to nothing");
  assert.strictEqual(M.referenceIsSubPixel(box, { x: 40, y: 40 }, 0.001), false, "scaled up: 4 px");
  assert.strictEqual(M.referenceIsSubPixel(box, { x: -1, y: -1 }, 0.005), true, "a mirrored reference is measured by size, not sign");
});

t("the threshold is a pixel unless a caller asks for another", () => {
  assert.strictEqual(M.referenceIsSubPixel(box, { x: 1, y: 1 }, 0.03), false);
  assert.strictEqual(M.referenceIsSubPixel(box, { x: 1, y: 1 }, 0.03, 4), true, "3 px against a 4 px floor");
});

console.log(`\nnative-blocks-subpixel: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
