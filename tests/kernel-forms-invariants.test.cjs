/**
 * Geometry-kernel form invariants (roadmap Phase 2): seeded random profiles
 * through extrude, revolve and blend, checking
 *   closed       every directed edge has its reverse (watertight, consistent winding)
 *   extrude      volume = profile area x depth
 *   revolve      full revolution volume = Pappus (area x 2 pi x centroid radius)
 *   blend        loft between a profile and itself = the matching prism
 * Fixed seed, so a failure is reproducible.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-forms-inv-"));
execFileSync("npx", [
  "tsc", "--rootDir", "src", "--outDir", out, "--module", "commonjs", "--moduleResolution", "node",
  "--target", "ES2022", "--skipLibCheck", "--noCheck", "src/modules/solid-kernel/forms.ts",
], { cwd: root, stdio: "pipe" });
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "dir");
const { extrude, revolve, blend } = require(path.join(out, "modules/solid-kernel/forms.js"));

let seed = 424242;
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

for (let n = 0; n < 40; n++) {
  const ring = convexRing();
  const depth = between(0.3, 4);
  const label = `extrude ${n}`;
  try {
    const m = extrude({ profile: ring, depth });
    ok(label, "closed", unpaired(m) === 0, `unpaired=${unpaired(m)}`);
    ok(label, "volume = area x depth", Math.abs(volume(m) - Math.abs(area(ring)) * depth) < 1e-6 * Math.max(1, depth * 10), `${volume(m)} vs ${Math.abs(area(ring)) * depth}`);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (let n = 0; n < 30; n++) {
  const ring = convexRing(0.2);
  const label = `revolve ${n}`;
  try {
    const m = revolve({ profile: ring, axisPoint: { x: 0, y: 0, z: 0 }, axisDir: { x: 0, y: 0, z: 1 }, segments: 96 });
    ok(label, "closed", unpaired(m) === 0, `unpaired=${unpaired(m)}`);
    const expected = Math.abs(area(ring)) * 2 * Math.PI * centroidU(ring);
    const got = Math.abs(volume(m));
    // Faceted sweep under-approximates a true revolution; 96 segments stays within 1%.
    ok(label, "Pappus volume within 1%", Math.abs(got - expected) / expected < 0.01, `${got} vs ${expected}`);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (let n = 0; n < 30; n++) {
  const ring = convexRing();
  const height = between(0.5, 4);
  const label = `blend ${n}`;
  try {
    const m = blend({ startProfile: ring, endProfile: ring, height });
    ok(label, "closed", unpaired(m) === 0, `unpaired=${unpaired(m)}`);
    ok(label, "equals prism volume", Math.abs(Math.abs(volume(m)) - Math.abs(area(ring)) * height) < 1e-6 * Math.max(1, height * 10), `${volume(m)} vs ${Math.abs(area(ring)) * height}`);
  } catch (e) { ok(label, "no throw", false, e.message); }
}
for (const f of failures.slice(0, 15)) console.log("  FAIL " + f);
console.log(`kernel-forms-invariants: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
