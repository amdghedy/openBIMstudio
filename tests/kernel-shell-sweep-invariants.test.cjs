/**
 * Geometry-kernel invariants, part 2 (roadmap Phase 2): seeded random profiles
 * through sweep, hollow extrusion, offset and multi-section loft, checking
 *   closed       every directed edge has its reverse (watertight, consistent winding)
 *   sweep        straight path along +z: volume = profile area x path length
 *   hollow       volume = depth x (outer area - inner area), cavity strictly smaller
 *   offset       inward offset shrinks the area, outward grows it
 *   loft         identical sections at random levels = prism of the level span
 * Fixed seed, so a failure is reproducible.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-forms-inv2-"));
execFileSync("npx", [
  "tsc", "--rootDir", "src", "--outDir", out, "--module", "commonjs", "--moduleResolution", "node",
  "--target", "ES2022", "--skipLibCheck", "--noCheck", "src/modules/solid-kernel/forms.ts", "src/modules/solid-kernel/shell.ts", "src/modules/solid-kernel/loft.ts",
], { cwd: root, stdio: "pipe" });
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "dir");
const { sweep } = require(path.join(out, "modules/solid-kernel/forms.js"));
const { hollowExtrusion, hollowMetrics, offsetClosedRing } = require(path.join(out, "modules/solid-kernel/shell.js"));
const { loftSections } = require(path.join(out, "modules/solid-kernel/loft.js"));

let seed = 777001;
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
const ringArea = (ring) => Math.abs(area(closeRing(ring)));
for (let n = 0; n < 30; n++) {
  const ring = convexRing();
  const len = between(0.5, 6);
  const label = `sweep ${n}`;
  try {
    const m = sweep({ profile: ring, path: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: len }] });
    ok(label, "closed", unpaired(m) === 0, `unpaired=${unpaired(m)}`);
    ok(label, "volume = area x length", Math.abs(Math.abs(volume(m)) - ringArea(ring) * len) < 1e-6 * Math.max(1, len * 10), `${volume(m)} vs ${ringArea(ring) * len}`);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (let n = 0; n < 30; n++) {
  const ring = convexRing();
  const depth = between(0.3, 4);
  const label = `hollow ${n}`;
  try {
    const maxT = 0.2 * Math.sqrt(ringArea(ring));
    const thickness = between(0.02, Math.max(0.03, maxT * 0.4));
    const m = hollowExtrusion({ profile: ring, depth, thickness });
    const met = hollowMetrics(ring, depth, thickness);
    ok(label, "closed", unpaired(m) === 0, `unpaired=${unpaired(m)}`);
    ok(label, "volume = depth x (outer - inner)", Math.abs(Math.abs(volume(m)) - met.expectedVolume) < 1e-6 * Math.max(1, met.expectedVolume), `${volume(m)} vs ${met.expectedVolume}`);
    ok(label, "cavity smaller than outer", met.innerArea < met.outerArea && met.innerArea > 0);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (let n = 0; n < 30; n++) {
  const ring = convexRing();
  const label = `offset ${n}`;
  try {
    const d = between(0.01, 0.1);
    const inward = offsetClosedRing(ring, d);
    const outward = offsetClosedRing(ring, -d);
    ok(label, "inward offset shrinks area", ringArea(inward) < ringArea(ring), `${ringArea(inward)} vs ${ringArea(ring)}`);
    ok(label, "outward offset grows area", ringArea(outward) > ringArea(ring), `${ringArea(outward)} vs ${ringArea(ring)}`);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (let n = 0; n < 30; n++) {
  const ring = convexRing();
  const k = 2 + Math.floor(rnd() * 4);
  const levels = [0];
  for (let i = 1; i < k; i++) levels.push(levels[i - 1] + between(0.2, 2));
  const label = `loft ${n}`;
  try {
    const m = loftSections({ sections: Array.from({ length: k }, () => ring), height: 1, levels });
    ok(label, "closed", unpaired(m) === 0, `unpaired=${unpaired(m)}`);
    const expected = ringArea(ring) * (levels[k - 1] - levels[0]);
    ok(label, "prism volume", Math.abs(Math.abs(volume(m)) - expected) < 1e-6 * Math.max(1, expected), `${volume(m)} vs ${expected}`);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (const f of failures.slice(0, 15)) console.log("  FAIL " + f);
console.log(`kernel-shell-sweep-invariants: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
