/* A wall that ends on another wall's face must cut that face, not bury its cap. */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "hostnotch-"));
execSync(`npx tsc src/modules/geometry/linear-join.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { hostNotches } = require(find(out, "linear-join.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// Host: 10 m long, 0.3 m thick, in its own frame u 0..10, v 0..0.3.
const L = 10, T = 0.3;

t("a wall ending on the centreline cuts one face, to the centreline", () => {
  // Peer runs from outside (v < 0) to exactly the host centreline (v = T/2), at u = 5.
  const n = hostNotches(L, T, [{ a: [5, -2], b: [5, T / 2], thickness: 0.2 }]);
  assert.equal(n.length, 1, "one notch");
  assert.equal(n[0].face, 0, "cut the face the wall arrives at");
  assert.ok(near(n[0].depth, T / 2), `depth ${n[0].depth} should be half the host`);
  assert.ok(near(n[0].u1, 4.9) && near(n[0].u2, 5.1), `interval ${n[0].u1}..${n[0].u2} should be the peer's 0.2 m width`);
});

t("a wall passing right through cuts both faces", () => {
  const n = hostNotches(L, T, [{ a: [5, -2], b: [5, 2], thickness: 0.2 }]);
  assert.equal(n.length, 2, "two notches");
  assert.deepEqual(n.map((x) => x.face).sort(), [0, 1]);
  for (const x of n) assert.ok(near(x.depth, T), `depth ${x.depth} should be the full host thickness`);
});

t("a corner (peer ends at the host's end) is left to the mitre", () => {
  const n = hostNotches(L, T, [{ a: [0, -2], b: [0, 0], thickness: 0.2 }]);
  assert.equal(n.length, 0, "no notch at an end");
});

t("a peer outside the body cuts nothing", () => {
  const n = hostNotches(L, T, [{ a: [5, 1], b: [5, 3], thickness: 0.2 }]);
  assert.equal(n.length, 0, "nothing to cut");
});

t("a peer stopping short of the face cuts nothing", () => {
  const n = hostNotches(L, T, [{ a: [5, -1], b: [5, -0.5], thickness: 0.2 }]);
  assert.equal(n.length, 0, "the peer never reaches the host");
});

console.log(`\nhost-notches: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
