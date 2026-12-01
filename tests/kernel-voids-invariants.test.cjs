/**
 * Geometry-kernel invariants, part 3 (roadmap Phase 2): seeded box and cylinder
 * voids through the cutVoids pipeline, checking
 *   closed       result is watertight
 *   inside       a void fully inside the solid removes exactly its own volume
 *   disjoint     a void that misses the solid leaves the volume and reports confirmed=false
 *   monotone     volume never grows; input mesh is never mutated
 *   partial      an axis-aligned box void removes exactly the overlap volume
 * Fixed seed, so a failure is reproducible.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-voids-inv-"));
execFileSync("npx", [
  "tsc", "--rootDir", "src", "--outDir", out, "--module", "commonjs", "--moduleResolution", "node",
  "--target", "ES2022", "--skipLibCheck", "--noCheck", "src/modules/solid-kernel/voids.ts",
], { cwd: root, stdio: "pipe" });
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "dir");
const { cutVoids, generateVoid } = require(path.join(out, "modules/solid-kernel/voids.js"));

let seed = 4242017;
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
function unpaired(m) {
  const key = (p) => `${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)},${Math.round(p.z * 1e6)}`;
  const ids = new Map();
  const id = (p) => { const k = key(p); if (!ids.has(k)) ids.set(k, ids.size); return ids.get(k); };
  const dir = new Map();
  for (const f of m.faces) {
    const v = f.map((i) => id(m.vertices[i]));
    if (new Set(v).size < 3) continue;
    for (let e = 0; e < 3; e++) {
      const k = `${v[e]}>${v[(e + 1) % 3]}`;
      dir.set(k, (dir.get(k) ?? 0) + 1);
    }
  }
  let bad = 0;
  for (const [k, n] of dir) { const [a, b] = k.split(">"); if (n !== (dir.get(`${b}>${a}`) ?? 0)) bad++; }
  return bad;
}
const area = (ring) => { let a = 0; for (let i = 0; i < ring.length - 1; i++) a += ring[i].u * ring[i + 1].v - ring[i + 1].u * ring[i].v; return a / 2; };
const centroidU = (ring) => { // area-weighted centroid x of a closed ring
  let a = 0, cx = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const w = ring[i].u * ring[i + 1].v - ring[i + 1].u * ring[i].v;
    a += w; cx += (ring[i].u + ring[i + 1].u) * w;
  }
  return cx / (3 * a);
};
function convexRing(minR = 0.5) {
  const n = 3 + Math.floor(rnd() * 7), r = between(0.4, 1.5), cx = between(minR + r, minR + r + 3), cy = between(-2, 2);
  const pts = Array.from({ length: n }, (_, i) => ({ u: cx + r * Math.cos((2 * Math.PI * i) / n), v: cy + r * Math.sin((2 * Math.PI * i) / n) }));
  pts.push({ ...pts[0] });
  return pts;
}

let pass = 0, fail = 0;
const failures = [];
const ok = (label, name, c, d = "") => { if (c) pass++; else { fail++; failures.push(`${label}: ${name} ${d}`); } };

const closeRing = (r) => (r[0].u === r[r.length - 1].u && r[0].v === r[r.length - 1].v ? r : [...r, r[0]]);
const solidBox = (c, s) => generateVoid({ kind: "box", center: c, size: s });
const snap = (m) => JSON.stringify([m.vertices, m.faces]);
const P = (x, y, z) => ({ x, y, z });

for (let n = 0; n < 30; n++) {
  const S = P(between(4, 8), between(4, 8), between(4, 8));
  const solid = solidBox(P(0, 0, 0), S);
  const before = snap(solid);
  const vs = P(between(0.3, S.x * 0.5), between(0.3, S.y * 0.5), between(0.3, S.z * 0.5));
  const c = P(between(-(S.x - vs.x) / 2 + 0.05, (S.x - vs.x) / 2 - 0.05), between(-(S.y - vs.y) / 2 + 0.05, (S.y - vs.y) / 2 - 0.05), between(-(S.z - vs.z) / 2 + 0.05, (S.z - vs.z) / 2 - 0.05));
  const label = `inside box void ${n}`;
  try {
    const r = cutVoids(solid, [{ kind: "box", center: c, size: vs }]);
    ok(label, "no failures", r.failures.length === 0, JSON.stringify(r.failures));
    ok(label, "closed", unpaired(r.solid) === 0, `unpaired=${unpaired(r.solid)}`);
    const expected = S.x * S.y * S.z - vs.x * vs.y * vs.z;
    ok(label, "volume = solid - void", Math.abs(Math.abs(volume(r.solid)) - expected) < 1e-6 * expected, `${volume(r.solid)} vs ${expected}`);
    ok(label, "input not mutated", snap(solid) === before);
    ok(label, "record confirmed", r.records.length === 1 && r.records[0].confirmed === true);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (let n = 0; n < 20; n++) {
  const S = P(between(4, 8), between(4, 8), between(4, 8));
  const solid = solidBox(P(0, 0, 0), S);
  const vs = P(between(0.5, 2), between(0.5, 2), between(0.5, 2));
  const label = `disjoint void ${n}`;
  try {
    const r = cutVoids(solid, [{ kind: "box", center: P(S.x / 2 + vs.x / 2 + between(1, 3), 0, 0), size: vs }]);
    ok(label, "volume unchanged", Math.abs(Math.abs(volume(r.solid)) - S.x * S.y * S.z) < 1e-6 * S.x * S.y * S.z);
    ok(label, "not confirmed", r.records.length === 1 && r.records[0].confirmed === false);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (let n = 0; n < 20; n++) {
  const S = P(between(4, 8), between(4, 8), between(4, 8));
  const solid = solidBox(P(0, 0, 0), S);
  // Void straddles the +x face: overlap in x is a slab of known width, y/z fully inside.
  const vs = P(between(1, 3), between(0.5, S.y * 0.5), between(0.5, S.z * 0.5));
  const overlapX = between(0.3, vs.x - 0.3);
  const cx = S.x / 2 - overlapX + vs.x / 2;
  const label = `straddling box void ${n}`;
  try {
    const r = cutVoids(solid, [{ kind: "box", center: P(cx, 0, 0), size: vs }]);
    ok(label, "closed", unpaired(r.solid) === 0, `unpaired=${unpaired(r.solid)}`);
    const expected = S.x * S.y * S.z - overlapX * vs.y * vs.z;
    ok(label, "volume = solid - overlap", Math.abs(Math.abs(volume(r.solid)) - expected) < 1e-6 * expected, `${volume(r.solid)} vs ${expected} S=${JSON.stringify(S)} vs=${JSON.stringify(vs)} ov=${overlapX} recs=${JSON.stringify(r.records)} fails=${JSON.stringify(r.failures)}`);
    ok(label, "volume does not grow", Math.abs(volume(r.solid)) <= S.x * S.y * S.z + 1e-9);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (let n = 0; n < 20; n++) {
  const S = P(between(6, 9), between(6, 9), between(4, 8));
  const solid = solidBox(P(0, 0, 0), S);
  const radius = between(0.4, 1.5), segs = 12 + 2 * Math.floor(rnd() * 12), h = S.z * 0.5;
  const label = `cylinder void ${n}`;
  try {
    const r = cutVoids(solid, [{ kind: "cylinder", center: P(between(-1, 1), between(-1, 1), 0), radius, height: h, segments: segs }]);
    const cylVol = 0.5 * segs * radius * radius * Math.sin((2 * Math.PI) / segs) * h;
    ok(label, "no failures", r.failures.length === 0, JSON.stringify(r.failures));
    ok(label, "closed", unpaired(r.solid) === 0, `unpaired=${unpaired(r.solid)}`);
    const expected = S.x * S.y * S.z - cylVol;
    ok(label, "volume = solid - faceted cylinder", Math.abs(Math.abs(volume(r.solid)) - expected) < 1e-6 * expected, `${volume(r.solid)} vs ${expected}`);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (const f of failures.slice(0, 15)) console.log("  FAIL " + f);
console.log(`kernel-voids-invariants: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
