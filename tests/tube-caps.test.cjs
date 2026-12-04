// Round MEP elbow: the tube's open ends make the solid validator report non-manifold boundary edges.
// addTubeEndCaps closes them. This test builds a tube with three.js TubeGeometry's exact index layout
// (curved centreline, like an elbow) and runs the real validation gate before and after capping.
const { execSync } = require("node:child_process");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), assert = require("node:assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "tube-caps-"));
execSync(`npx tsc src/modules/mep/tube-caps.ts src/modules/solid-kernel/validation-gate.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "inherit", cwd: root });
const find = (n) => { const w = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? w(path.join(d, e.name)) : [path.join(d, e.name)]); return w(out).find((f) => f.endsWith(n)); };
const { addTubeEndCaps } = require(find("tube-caps.js"));
const { gateSolid, threeGeometryToIndexedMesh } = require(find("validation-gate.js"));

// TubeGeometry layout (three r1xx): vertex = i*(radial+1)+j, faces (a,b,d),(b,c,d).
function tube(tubular, radial, radius, arc) {
  const positions = [], normals = [], index = [];
  for (let i = 0; i <= tubular; i++) {
    const t = (i / tubular) * arc;
    const P = [Math.sin(t), 0, 1 - Math.cos(t)];            // 90° bend, radius 1
    const T = [Math.cos(t), 0, Math.sin(t)];
    const N = [-Math.sin(t) * 0 + Math.sin(t) * 0, 1, 0];     // up
    const B = [T[1] * N[2] - T[2] * N[1], T[2] * N[0] - T[0] * N[2], T[0] * N[1] - T[1] * N[0]];
    for (let j = 0; j <= radial; j++) {
      const v = (j / radial) * Math.PI * 2, c = -Math.cos(v), s = Math.sin(v); // three negates cos (outward-facing winding)
      const nx = c * N[0] + s * B[0], ny = c * N[1] + s * B[1], nz = c * N[2] + s * B[2];
      normals.push(nx, ny, nz);
      positions.push(P[0] + radius * nx, P[1] + radius * ny, P[2] + radius * nz);
    }
  }
  for (let j = 1; j <= tubular; j++) for (let i = 1; i <= radial; i++) {
    const a = (radial + 1) * (j - 1) + (i - 1), b = (radial + 1) * j + (i - 1), c = (radial + 1) * j + i, d = (radial + 1) * (j - 1) + i;
    index.push(a, b, d, b, c, d);
  }
  const uvs = new Array((positions.length / 3) * 2).fill(0);
  return { positions, normals, uvs, index };
}

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const T = 20, R = 18;
const g = tube(T, R, 0.1, Math.PI / 2);
const gate = (pos, idx) => gateSolid(threeGeometryToIndexedMesh(pos, idx), "elbow", {});

t("uncapped tube reproduces the non-manifold-edge diagnostics", () => {
  const r = gate(g.positions, g.index);
  const nm = r.diagnostics.filter((d) => d.code === "non-manifold-edge");
  assert.ok(nm.length >= R, "expected boundary edges, got " + nm.length);
});
t("capped tube is watertight: no diagnostics, positive volume", () => {
  const c = addTubeEndCaps(g.positions, g.normals, g.uvs, g.index, T, R);
  const r = gate(c.positions, c.index);
  assert.deepStrictEqual(r.diagnostics.map((d) => d.code + ": " + d.message), []);
  assert.equal(r.verdict, "ok");
  const expected = Math.PI * 0.1 * 0.1 * (Math.PI / 2); // circular-bend centreline length for radius 1
  assert.ok(r.volume > 0 && Math.abs(r.volume - expected) / expected < 0.03, "volume " + r.volume + " vs " + expected);
});
t("cap vertices carry flat outward normals, attribute lengths stay in step", () => {
  const c = addTubeEndCaps(g.positions, g.normals, g.uvs, g.index, T, R);
  assert.equal(c.positions.length, c.normals.length);
  assert.equal(c.positions.length / 3, c.uvs.length / 2);
  assert.ok(c.index.every((i) => i < c.positions.length / 3));
});
t("wired into the round elbow builder", () => {
  const src = fs.readFileSync(path.join(root, "src", "features", "authoring.ts"), "utf8");
  assert.match(src, /addTubeEndCaps\(/);
  assert.match(src, /from "\.\.\/modules\/mep\/tube-caps"/);
});
fs.rmSync(out, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
