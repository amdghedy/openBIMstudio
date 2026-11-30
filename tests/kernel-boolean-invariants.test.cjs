/**
 * Geometry-kernel invariant tests (roadmap Phase 2): seeded random solids
 * through the general Boolean kernel, checking laws that must hold for any
 * correct kernel, not just hand-picked cases.
 *
 *   closed      every result edge is shared by exactly two faces, once per direction
 *   inclusion   vol(A u B) + vol(A n B) = vol(A) + vol(B)
 *   difference  vol(A - B) = vol(A) - vol(A n B)
 *   bounds      vol(A n B) <= min(vol A, vol B) <= max <= vol(A u B) <= vol A + vol B
 *   idempotent  A u A = A and A n A = A (by volume)
 *   identity    A - A is empty
 *
 * Operands are random convex prisms (rotated rectangles and regular
 * polygons extruded to random heights, placed at random offsets) and
 * random non-convex L-prisms. Fixed seed, so a failure is reproducible.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-kernel-inv-"));
execFileSync("npx", [
  "tsc", "--rootDir", "src", "--outDir", out, "--module", "commonjs", "--moduleResolution", "node",
  "--target", "ES2022", "--skipLibCheck", "--noCheck",
  "src/modules/solid-kernel/general-csg.ts", "src/modules/solid-kernel/forms.ts",
], { cwd: root, stdio: "pipe" });
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "dir");
const { generalBoolean } = require(path.join(out, "modules/solid-kernel/general-csg.js"));
const { extrude } = require(path.join(out, "modules/solid-kernel/forms.js"));

// The kernel reports an empty result by throwing (documented: "result is empty").
// That is the empty set, so the laws below treat it as a zero-volume mesh.
function op(name, a, b) {
  try { return generalBoolean(name, a, b); } catch (e) {
    if (!/result is empty/i.test(String(e && e.message))) throw e;
    return { vertices: [], faces: [] };
  }
}

let seed = 20261130;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const between = (a, b) => a + (b - a) * rnd();

function volume(m) {
  let v = 0;
  for (const [i, j, k] of m.faces) {
    const a = m.vertices[i], b = m.vertices[j], c = m.vertices[k];
    v += (a.x * (b.y * c.z - b.z * c.y) - a.y * (b.x * c.z - b.z * c.x) + a.z * (b.x * c.y - b.y * c.x)) / 6;
  }
  return v;
}
function openEdges(m) {
  // Weld by coordinates so a kernel that emits split vertices is judged by geometry.
  const key = (p) => `${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)},${Math.round(p.z * 1e6)}`;
  const ids = new Map();
  const id = (p) => { const k = key(p); if (!ids.has(k)) ids.set(k, ids.size); return ids.get(k); };
  const dir = new Map();
  let bad = 0;
  for (const f of m.faces) {
    const v = f.map((i) => id(m.vertices[i]));
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue; // degenerate sliver
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3];
      dir.set(`${a}>${b}`, (dir.get(`${a}>${b}`) ?? 0) + 1);
    }
  }
  for (const [k, n] of dir) {
    const [a, b] = k.split(">");
    if (n !== (dir.get(`${b}>${a}`) ?? 0)) bad++;
  }
  return bad;
}
function prism() {
  const kind = rnd();
  const cx = between(-2, 2), cy = between(-2, 2), rot = between(0, Math.PI);
  let pts;
  if (kind < 0.4) {
    const w = between(0.8, 3), d = between(0.8, 3);
    pts = [[-w, -d], [w, -d], [w, d], [-w, d]];
  } else if (kind < 0.7) {
    const n = 3 + Math.floor(rnd() * 6), r = between(0.8, 2.5);
    pts = Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]);
  } else {
    const w = between(1.5, 3), t = between(0.4, 0.9);
    pts = [[-w, -w], [w, -w], [w, -w + t], [-w + t, -w + t], [-w + t, w], [-w, w]]; // L shape
  }
  const c = Math.cos(rot), s = Math.sin(rot);
  const profile = pts.map(([x, y]) => ({ u: cx + x * c - y * s, v: cy + x * s + y * c }));
  profile.push({ ...profile[0] });
  return extrude({ profile, depth: between(0.8, 3), startOffset: between(-1, 1) });
}

let pass = 0, fail = 0;
const failures = [];
const CASES = 80;
const TOL = 1e-6;
for (let n = 0; n < CASES; n++) {
  const A = prism(), B = prism();
  const va = volume(A), vb = volume(B);
  const label = `case ${n} (A=${va.toFixed(4)}, B=${vb.toFixed(4)})`;
  const check = (name, ok, detail = "") => {
    if (ok) pass++; else { fail++; failures.push(`${label}: ${name} ${detail}`); }
  };
  let U, I, D;
  try {
    U = op("union", A, B);
    I = op("intersect", A, B);
    D = op("subtract", A, B);
  } catch (e) { check("no throw", false, String(e && e.message)); continue; }
  const vu = volume(U), vi = volume(I), vd = volume(D);
  const scale = Math.max(1, va, vb);
  check("inclusion-exclusion", Math.abs(vu + vi - va - vb) < TOL * scale * 100, `u=${vu} i=${vi}`);
  check("difference", Math.abs(vd - (va - vi)) < TOL * scale * 100, `d=${vd} expected=${va - vi}`);
  check("bounds", vi <= Math.min(va, vb) + 1e-6 && vu >= Math.max(va, vb) - 1e-6 && vu <= va + vb + 1e-6);
  check("union closed", openEdges(U) === 0, `open=${openEdges(U)}`);
  check("intersect closed", I.faces.length === 0 || openEdges(I) === 0, `open=${openEdges(I)}`);
  check("difference closed", D.faces.length === 0 || openEdges(D) === 0, `open=${openEdges(D)}`);
}
// idempotence / identity on a few shapes
for (let n = 0; n < 10; n++) {
  const A = prism(), va = volume(A);
  const label = `self ${n}`;
  const ok = (name, c, d = "") => { if (c) pass++; else { fail++; failures.push(`${label}: ${name} ${d}`); } };
  try {
    ok("A u A = A", Math.abs(volume(op("union", A, A)) - va) < 1e-4 * Math.max(1, va));
    ok("A n A = A", Math.abs(volume(op("intersect", A, A)) - va) < 1e-4 * Math.max(1, va));
    ok("A - A empty", Math.abs(volume(op("subtract", A, A))) < 1e-4 * Math.max(1, va));
  } catch (e) { ok("no throw", false, String(e && e.message)); }
}
for (const f of failures.slice(0, 15)) console.log("  FAIL " + f);
console.log(`kernel-boolean-invariants: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
