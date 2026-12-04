// Rectangular MEP elbow loft: end caps used the SAME ring direction as the side quads, so every ring edge
// (4 per cap, 8 per elbow) was reported as `invalid-shell` (inconsistent winding). loftRingsToMesh fixes the winding.
// This test builds rings along a 90° bend, shows the legacy winding reproduces the 8 diagnostics, and that the
// shipped helper is clean with the correct volume. It runs the real validation gate.
const { execSync } = require("node:child_process");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), assert = require("node:assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "rect-loft-"));
execSync(`npx tsc src/modules/mep/rect-loft.ts src/modules/solid-kernel/validation-gate.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "inherit", cwd: root });
const find = (n) => { const w = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? w(path.join(d, e.name)) : [path.join(d, e.name)]); return w(out).find((f) => f.endsWith(n)); };
const { loftRingsToMesh, transitionRings } = require(find("rect-loft.js"));
const { gateSolid, threeGeometryToIndexedMesh } = require(find("validation-gate.js"));

const W = 0.4, H = 0.3, R = 1.0, N = 18;
const rings = [];
for (let i = 0; i <= N; i++) {
  const t = (i / N) * (Math.PI / 2);
  const c = [R * Math.sin(t), H / 2, R * (1 - Math.cos(t))];
  const tan = [Math.cos(t), 0, Math.sin(t)];
  // right = up × tan, as in authoring.ts
  const right = [1 * tan[2] - 0, 0, 0 - 1 * tan[0]].map((v, k) => (k === 1 ? 0 : v));
  const rl = Math.hypot(...right); const r = right.map((v) => v / rl);
  const pt = (sr, su) => [c[0] + sr * (W / 2) * r[0], c[1] + su * (H / 2), c[2] + sr * (W / 2) * r[2]];
  rings.push([pt(1, -1), pt(1, 1), pt(-1, 1), pt(-1, -1)]);
}
const gate = (positions, indices) => gateSolid(threeGeometryToIndexedMesh(positions, indices), "elbow", {});
const count = (g, code) => g.diagnostics.filter((d) => d.code === code).length;

function legacy(rings) { // the pre-fix cap winding, kept here only to prove the diagnosis
  const m = loftRingsToMesh(rings);
  const sideIdx = (rings.length - 1) * 4 * 6;
  const idx = m.indices.slice(0, sideIdx);
  for (const [ring, reverse] of [[0, true], [1, false]]) {
    const base = (rings.length - 1) * 16 + ring * 4;
    if (reverse) idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  return { positions: m.positions, indices: idx };
}

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
t("legacy cap winding reproduces 8 invalid-shell diagnostics", () => {
  const m = legacy(rings); const g = gate(m.positions, m.indices);
  assert.equal(count(g, "invalid-shell"), 8, JSON.stringify(g.diagnostics.map((d) => d.code)));
});
t("loftRingsToMesh is clean with the analytic volume", () => {
  const m = loftRingsToMesh(rings); const g = gate(m.positions, m.indices);
  assert.deepStrictEqual(g.diagnostics.map((d) => d.code), []);
  assert.equal(g.verdict, "ok");
  const expected = W * H * R * (Math.PI / 2);
  assert.ok(g.volume > 0 && Math.abs(g.volume - expected) / expected < 0.03, `volume ${g.volume} vs ${expected}`);
});
t("rectangular transition is a clean tapered frustum with the analytic volume, in every direction", () => {
  for (const angle of [0, Math.PI / 2, 2.1, Math.PI, -0.7]) {
    const L = 0.7, hw0 = 0.23, hh0 = 0.15, k = 0.55;
    const m = loftRingsToMesh(transitionRings(1, 0.5, -2, angle, L, hw0, hh0, hw0 * k, hh0 * k));
    const g = gate(m.positions, m.indices);
    assert.deepStrictEqual(g.diagnostics.map((d) => d.code), [], "angle " + angle);
    const A0 = 4 * hw0 * hh0, A1 = A0 * k * k;
    const expected = (L / 3) * (A0 + A1 + Math.sqrt(A0 * A1));
    assert.ok(g.volume > 0 && Math.abs(g.volume - expected) / expected < 1e-6, `angle ${angle}: volume ${g.volume} vs ${expected}`);
  }
});
t("wired into the rectangular elbow builder", () => {
  const src = fs.readFileSync(path.join(root, "src", "features", "authoring.ts"), "utf8");
  assert.match(src, /loftRingsToMesh\(/);
  assert.match(src, /transitionRings\(/);
  assert.match(src, /from "\.\.\/modules\/mep\/rect-loft"/);
});
fs.rmSync(out, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
