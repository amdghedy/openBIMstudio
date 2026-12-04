/**
 * AuthoredWorldBoxCache regression tests (modules/geometry/authored-box-cache.ts):
 * the cache behind authoring.getElementWorldBox that stops rubber-band box
 * selection from rebuilding one throwaway mesh per element per gesture.
 *
 * Run: node tests/authored-box-cache.test.cjs
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "obs-boxcache-"));
fs.writeFileSync(path.join(tmpOut, "package.json"), '{"type":"commonjs"}');
execSync(
  "npx tsc --rootDir src --outDir " + JSON.stringify(tmpOut) +
  " --module commonjs --moduleResolution node --target ES2022 --skipLibCheck --noCheck" +
  " src/modules/geometry/authored-box-cache.ts",
  { cwd: root, stdio: "pipe", shell: true },
);
const { AuthoredWorldBoxCache } = require(path.join(tmpOut, "modules/geometry/authored-box-cache.js"));
const THREE = require("three");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); console.log("  PASS", name); pass++; }
  catch (e) { console.error("  FAIL", name, e.message); fail++; }
}

const wall = (x, z) => ({
  id: `w${x}-${z}`, type: "wall", name: `Wall ${x}`,
  params: { start: [x, z], end: [x + 6, z], height: 3, thickness: 0.255, elevation: 0 },
});
const boxFor = (el) => {
  const b = new THREE.Box3();
  b.min.set(el.params.start[0], 0, el.params.start[1]);
  b.max.set(el.params.end[0], el.params.height, el.params.end[1] + 0.255);
  return b;
};

t("first query computes, repeat query hits (no recompute)", () => {
  const c = new AuthoredWorldBoxCache();
  const el = wall(0, 0);
  let computes = 0;
  const compute = (e) => { computes++; return boxFor(e); };
  const b1 = c.get(el, compute);
  const b2 = c.get(el, compute);
  assert.strictEqual(computes, 1, "computed once");
  assert.strictEqual(b1, b2, "same cached box object returned");
  assert.deepStrictEqual(c.stats, { queries: 2, hits: 1, computes: 1, bypasses: 0 });
});

t("in-place mutation changes the signature and forces a recompute", () => {
  const c = new AuthoredWorldBoxCache();
  const el = wall(0, 0);
  let computes = 0;
  const compute = (e) => { computes++; return boxFor(e); };
  c.get(el, compute);
  el.params.end[0] = 12; // the move tool mutates the record in place
  const b = c.get(el, compute);
  assert.strictEqual(computes, 2, "recomputed after mutation");
  assert.strictEqual(b.max.x, 12, "fresh box reflects the mutation");
});

t("replaced element object with same data computes (identity keyed), then hits", () => {
  const c = new AuthoredWorldBoxCache();
  let computes = 0;
  const compute = (e) => { computes++; return boxFor(e); };
  c.get(wall(0, 0), compute);
  const el2 = wall(0, 0); // undo/redo and load replace the object
  c.get(el2, compute);
  c.get(el2, compute);
  assert.strictEqual(computes, 2, "one compute per object identity");
  assert.strictEqual(c.stats.hits, 1);
});

t("unserializable element bypasses the cache and stays correct", () => {
  const c = new AuthoredWorldBoxCache();
  const el = wall(0, 0);
  el.self = el; // circular — JSON.stringify throws
  let computes = 0;
  const compute = (e) => { computes++; return boxFor(e); };
  const b1 = c.get(el, compute);
  const b2 = c.get(el, compute);
  assert.strictEqual(computes, 2, "always fresh, never cached");
  assert.strictEqual(c.stats.bypasses, 2);
  assert.notStrictEqual(b1, b2, "fresh object each call (compute's own result)");
});

t("compute returning null (empty/unbuildable) is cached too", () => {
  const c = new AuthoredWorldBoxCache();
  const el = wall(0, 0);
  let computes = 0;
  const compute = () => { computes++; return null; };
  assert.strictEqual(c.get(el, compute), null);
  assert.strictEqual(c.get(el, compute), null);
  assert.strictEqual(computes, 1, "null result cached, not recomputed");
});

t("clear() drops every entry", () => {
  const c = new AuthoredWorldBoxCache();
  const el = wall(0, 0);
  let computes = 0;
  const compute = (e) => { computes++; return boxFor(e); };
  c.get(el, compute);
  c.clear();
  c.get(el, compute);
  assert.strictEqual(computes, 2, "recomputed after clear");
});

t("1000 unchanged elements: one full pass computes once each, second pass zero computes", () => {
  const c = new AuthoredWorldBoxCache();
  const els = [];
  for (let i = 0; i < 1000; i++) els.push(wall(i % 50, Math.floor(i / 50)));
  let computes = 0;
  const compute = (e) => { computes++; return boxFor(e); };
  for (const el of els) c.get(el, compute);
  assert.strictEqual(computes, 1000, "cold pass computes all");
  computes = 0;
  for (const el of els) c.get(el, compute);
  assert.strictEqual(computes, 0, "warm pass computes none");
  assert.strictEqual(c.stats.hits, 1000);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
