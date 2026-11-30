/**
 * MEP connectivity laws (roadmap Phase 2, connector-aware network validation).
 * Complements mep-connectivity.test.cjs (cases) and mep-connectivity-index.test.cjs
 * (grid index == brute force). Seeded random models, laws that must always hold:
 *   symmetry       areConnected(a,b) == areConnected(b,a)
 *   tolerance      plan gaps just inside / outside the join tolerances (run-run 0.05 m,
 *                  fitting CONNECT_TOL) and elevation gaps against CONNECT_TOL_Y
 *   order          expandConnected / connectedSelection return the same set for any input order
 *   closure        expanding the result again adds nothing
 *   containment    branch selection is a subset of network selection, and both contain the start
 *   pinned         a pinned element is never spread through, and is not reached through
 *   equipment      equipment is reached but never spread through
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "mcl-"));
execSync(`npx tsc src/modules/mep/connectivity.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "inherit" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const m = require(find(out, "connectivity.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
let seed = 987654;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const between = (a, b) => a + (b - a) * rnd();
const run = (id, type, s, e, extra = {}) => ({ id, type, params: { start: s, end: e, elevation: 3, height: 0.3, thickness: 0.3, ...extra } });
const fit = (id, pt, kind, aIn, aOut, extra = {}) => ({ id, type: "fitting", params: { point: pt, elevation: 3, height: 0.3, thickness: 0.3, fittingKind: kind, angleIn: aIn, angleOut: aOut, parentType: "duct", bendRadius: 0.45, ...extra } });
const equip = (id, pt) => ({ id, type: "equipment", params: { point: pt, elevation: 3, height: 1, thickness: 1, width: 1, depth: 1 } });
const shuffle = (a) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const sorted = (a) => a.slice().sort();

// Random model: a few chains of end-to-end runs (some with a tee), plus loose runs and equipment.
function model() {
  const els = [];
  let id = 0;
  const types = ["duct", "pipe", "cable-tray", "conduit"];
  for (let c = 0; c < 4; c++) {
    const type = types[Math.floor(rnd() * 4)];
    let x = between(-30, 30), z = between(-30, 30);
    const len = 2 + Math.floor(rnd() * 5);
    for (let i = 0; i < len; i++) {
      const dx = between(1, 4), dz = rnd() < 0.5 ? 0 : between(-2, 2);
      els.push(run(`r${id++}`, type, [x, z], [x + dx, z + dz]));
      x += dx; z += dz;
    }
    if (rnd() < 0.6) els.push(equip(`q${id++}`, [x, z]));
  }
  for (let i = 0; i < 6; i++) { const x = between(-40, 40), z = between(-40, 40); els.push(run(`l${id++}`, "duct", [x, z], [x + between(1, 3), z])); }
  return els;
}

t("areConnected is symmetric on random models", () => {
  for (let k = 0; k < 20; k++) {
    const els = model();
    for (const a of els) for (const b of els) assert.strictEqual(m.areConnected(a, b), m.areConnected(b, a), `${a.id}/${b.id}`);
  }
});

// Run-to-run joins use a fixed 0.05 m plan tolerance in pointTouches; CONNECT_TOL (0.12 m)
// is the radius for fitting discs and port arms and the margin around equipment boxes.
const RUN_TOL = 0.05;
t("run to run: gap inside 0.05 m connects, outside does not", () => {
  const A = run("A", "duct", [0, 0], [4, 0]);
  for (let k = 0; k < 20; k++) {
    const inside = between(0, RUN_TOL * 0.95), outside = RUN_TOL + between(0.01, 0.5);
    assert.ok(m.areConnected(A, run("B", "duct", [4 + inside, 0], [8, 0])), `gap ${inside}`);
    assert.ok(!m.areConnected(A, run("C", "duct", [4 + outside, 0], [8, 0])), `gap ${outside}`);
  }
});

t("run to fitting centre: gap inside CONNECT_TOL connects, outside does not", () => {
  const A = run("A", "duct", [0, 0], [4, 0]);
  for (let k = 0; k < 20; k++) {
    const inside = between(0, m.CONNECT_TOL * 0.95), outside = m.CONNECT_TOL + between(0.01, 0.5);
    // Both elbow ports point along z, away from the run, so only the centre disc can touch.
    assert.ok(m.areConnected(A, fit("F1", [4 + inside, 0], "elbow", -Math.PI / 2, Math.PI / 2)), `gap ${inside}`);
    assert.ok(!m.areConnected(A, fit("F2", [4 + outside, 0], "elbow", -Math.PI / 2, Math.PI / 2)), `gap ${outside}`);
  }
});

t("elevation gap: inside CONNECT_TOL_Y connects, outside does not", () => {
  const A = run("A", "duct", [0, 0], [4, 0]);
  for (let k = 0; k < 20; k++) {
    const inside = between(0, m.CONNECT_TOL_Y * 0.95), outside = m.CONNECT_TOL_Y + between(0.01, 1);
    assert.ok(m.areConnected(A, run("B", "duct", [4, 0], [8, 0], { elevation: 3 + inside })), `dy ${inside}`);
    assert.ok(!m.areConnected(A, run("C", "duct", [4, 0], [8, 0], { elevation: 3 + outside })), `dy ${outside}`);
  }
});

t("expandConnected and connectedSelection ignore input order", () => {
  for (let k = 0; k < 25; k++) {
    const els = model();
    const start = els[Math.floor(rnd() * els.length)].id;
    const a = sorted(m.expandConnected([start], els)), b = sorted(m.expandConnected([start], shuffle(els)));
    assert.deepStrictEqual(a, b);
    for (const mode of ["branch", "network"]) {
      assert.deepStrictEqual(sorted(m.connectedSelection(start, els, mode)), sorted(m.connectedSelection(start, shuffle(els), mode)), mode);
    }
  }
});

t("expansion is closed: expanding the result adds nothing", () => {
  for (let k = 0; k < 25; k++) {
    const els = model();
    const start = els[Math.floor(rnd() * els.length)].id;
    const first = m.expandConnected([start], els);
    assert.deepStrictEqual(sorted(m.expandConnected(first, els)), sorted(first));
  }
});

t("branch selection is a subset of network selection and both contain the start", () => {
  for (let k = 0; k < 25; k++) {
    const els = model();
    const start = els[Math.floor(rnd() * els.length)].id;
    const branch = new Set(m.connectedSelection(start, els, "branch")), network = new Set(m.connectedSelection(start, els, "network"));
    assert.ok(branch.has(start) && network.has(start));
    for (const id of branch) assert.ok(network.has(id), `${id} in branch but not network`);
  }
});

t("pinned element blocks spreading and is not pulled in", () => {
  for (let k = 0; k < 20; k++) {
    const n = 3 + Math.floor(rnd() * 4);
    const chain = [];
    for (let i = 0; i < n; i++) chain.push(run(`c${i}`, "duct", [i * 3, 0], [i * 3 + 3, 0]));
    const p = 1 + Math.floor(rnd() * (n - 1));
    chain[p].properties = { pinned: true };
    const got = new Set(m.expandConnected(["c0"], chain));
    // The pinned run is neither moved nor spread through, so nothing from it onwards is reached.
    for (let i = 0; i < n; i++) assert.strictEqual(got.has(`c${i}`), i < p, `c${i} with pin at c${p}`);
  }
});

t("equipment is reached but never spread through", () => {
  const A = run("A", "duct", [0, 0], [4, 0]);
  const Q = equip("Q", [4.4, 0]);
  const B = run("B", "duct", [4.8, 0], [9, 0]);
  assert.ok(m.areConnected(A, Q) && m.areConnected(Q, B) && !m.areConnected(A, B), "setup: B touches the equipment only");
  const got = new Set(m.expandConnected(["A"], [A, Q, B]));
  assert.ok(got.has("A") && got.has("Q"));
  assert.ok(!got.has("B"), "must not spread through equipment");
});

console.log(`mep-connectivity-laws: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
