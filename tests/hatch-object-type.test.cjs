// A hatch is a HATCH object, not the polyline it is stored as (#1066 follow-up).
//
// Both readers model a hatch as an LWPOLYLINE boundary carrying a `hatch`
// payload (dxf-reader, dwg-convert). The renderer, the DXF/DWG writers and the
// geometry transforms all key off that pair, so the pairing must stay. But the
// object a user sees and selects is a HATCH, the name native CAD gives it:
// on his RCP drawing, QSELECT TYPE HATCH answered "0 object(s) selected" for a
// file that holds 5,928 hatches, and a picked hatch called itself LWPOLYLINE.
//
// What is pinned here:
//   1. objectTypeOf names a hatch HATCH and a mask WIPEOUT, and leaves a plain
//      polyline and a multileader piece as they were;
//   2. naming an object never rewrites it: the entity still carries
//      type "LWPOLYLINE" plus its payload afterwards, which is what the fill
//      renderer and the writers read;
//   3. the readers still produce that pair (the shape objectTypeOf reads);
//   4. QSELECT/FILTER criteria and the drawing's object-type counts follow the
//      reported type, and HATCH offers an Area property.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".hatch-object-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/cad-viewer/compound-objects.ts src/modules/cad-viewer/cad-selection-a18.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const Compound = require(find(out, "compound-objects.js"));
const Sel18 = require(find(out, "cad-selection-a18.js"));

const ring = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
const hatch = (extra = {}) => ({
  type: "LWPOLYLINE", layer: "A-HATCH", closed: true, points: ring,
  hatch: { solid: true, loops: [ring], ...extra },
});
const polyline = { type: "LWPOLYLINE", layer: "A-WALL", closed: false, points: ring };
const calloutPiece = { type: "LWPOLYLINE", layer: "comments P3", points: ring, meta: { mleaderId: "ml-1", role: "leader" } };

t("a hatch reports HATCH", () => assert.strictEqual(Compound.objectTypeOf(hatch()), "HATCH"));
t("a pattern hatch reports HATCH", () => assert.strictEqual(Compound.objectTypeOf(hatch({ solid: false, pattern: "ANSI31", scale: 2 })), "HATCH"));
t("a wipeout mask reports WIPEOUT", () => assert.strictEqual(Compound.objectTypeOf(hatch({ wipeout: true })), "WIPEOUT"));
t("a plain polyline still reports LWPOLYLINE", () => assert.strictEqual(Compound.objectTypeOf(polyline), "LWPOLYLINE"));
t("a callout piece still reports MULTILEADER", () => assert.strictEqual(Compound.objectTypeOf(calloutPiece), "MULTILEADER"));

t("naming a hatch leaves the entity it is drawn from untouched", () => {
  const e = hatch();
  Compound.objectTypeOf(e);
  assert.strictEqual(e.type, "LWPOLYLINE");
  assert.ok(e.hatch && e.hatch.solid === true && e.hatch.loops.length === 1);
});

t("QSELECT/FILTER: Object Type = HATCH matches the hatch, not the polyline", () => {
  const crit = { property: "type", operator: "=", value: "HATCH" };
  assert.strictEqual(Sel18.matchesCriterion(hatch(), crit), true);
  assert.strictEqual(Sel18.matchesCriterion(polyline, crit), false);
  const wcrit = { property: "type", operator: "=", value: "WIPEOUT" };
  assert.strictEqual(Sel18.matchesCriterion(hatch({ wipeout: true }), wcrit), true);
  assert.strictEqual(Sel18.matchesCriterion(hatch(), wcrit), false);
});

t("drawing object-type counts name hatches HATCH", () => {
  const counts = new Map(Compound.countByObjectType([hatch(), hatch(), polyline, calloutPiece]));
  assert.strictEqual(counts.get("HATCH"), 2);
  assert.strictEqual(counts.get("LWPOLYLINE"), 1);
  assert.strictEqual(counts.get("MULTILEADER"), 1);
});

t("HATCH offers an Area property in QSELECT", () => {
  const ids = Sel18.propertiesForType("HATCH").map((p) => p.id);
  assert.ok(ids.includes("area"), "HATCH properties: " + ids.join(","));
});

t("both readers still store a hatch as a boundary polyline with a payload", () => {
  for (const f of ["src/modules/drawings/dxf-reader.ts", "src/modules/drawings/dwg-convert.ts"]) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    assert.ok(/type:\s*"LWPOLYLINE",\s*points:\s*h\.loops\[0\],\s*closed:\s*true,\s*hatch:\s*h/.test(src),
      f + " no longer emits the LWPOLYLINE + hatch pair the fill renderer reads");
  }
});

t("the fill renderer and writers still key off type LWPOLYLINE and the payload", () => {
  const engine = fs.readFileSync(path.join(root, "src/modules/drawings/dwg-engine.ts"), "utf8");
  assert.ok(/e\.type === "LWPOLYLINE" && !e\.hatch/.test(engine), "dwg-engine no longer separates hatch boundaries from plain polylines");
  const writer = fs.readFileSync(path.join(root, "src/modules/drawings/dxf-writer.ts"), "utf8");
  assert.ok(/e\.type === "LWPOLYLINE" && e\.hatch && !e\.hatch\.wipeout/.test(writer), "dxf-writer no longer writes the payload as a HATCH entity");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
