// Typed point entry on the 2D editor command line: x,y  #x,y  @dx,dy  d<a  @d<a.
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "tp-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
execSync(`npx tsc src/modules/cad-viewer/typed-point.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck${flag}`, { cwd: root, stdio: "pipe" });
const find = (n) => { const w = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = w(p); if (r) return r; } else if (f.name === n) return p; } return null; }; return w(out); };
const { parseTypedPoint: P } = require(find("typed-point.js"));
let pass = 0; const t = (n, f) => { f(); pass++; console.log("  PASS " + n); };
t("absolute x,y and #x,y", () => {
  assert.deepEqual(P("10,20", null), { x: 10, y: 20 });
  assert.deepEqual(P("#-5.5, 2", { x: 9, y: 9 }), { x: -5.5, y: 2 });
  assert.deepEqual(P("10,20", { x: 100, y: 100 }), { x: 10, y: 20 });
});
t("relative @dx,dy from the last point (origin when none)", () => {
  assert.deepEqual(P("@5,-3", { x: 10, y: 10 }), { x: 15, y: 7 });
  assert.deepEqual(P("@5,-3", null), { x: 5, y: -3 });
});
t("polar d<a, angle in degrees counter-clockwise from +X", () => {
  assert.deepEqual(P("10<90", null), { x: 0, y: 10 });
  assert.deepEqual(P("@10<0", { x: 1, y: 2 }), { x: 11, y: 2 });
  const q = P("@100<45", { x: 0, y: 0 }); assert(Math.abs(q.x - 70.710678) < 1e-5 && Math.abs(q.y - 70.710678) < 1e-5);
});
t("everything else falls through to the normal command path", () => {
  for (const s of ["", "L", "40", "1,2,3", "REC 0,0", "@", "a,b", "10,", "1e2", "ZOOM E", "-5"]) assert.equal(P(s, null), null, s);
});
console.log(`cad-typed-point: ${pass} passed`);
