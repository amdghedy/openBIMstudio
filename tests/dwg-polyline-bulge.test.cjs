/**
 * DWG polyline bulge vs vertex elevation — regression.
 *
 * The engine's vertex slots differ per polyline type
 * (cad-engine-rust/src/json.rs): LWPOLYLINE and POLYLINE2D write
 * [x, y, bulge]; POLYLINE3D and the legacy POLYLINE write [x, y, z]. The
 * mapper in src/modules/drawings/acad-engine.ts read slot 2 as a bulge for all
 * four, so a vertex elevation became a bulge, and the renderer sweeps a bulge b
 * as 4*atan(b) (dxf-geometry.ts): z=30 gave 352 degrees of arc per segment and
 * z=0.5 gave 106. A DWG of a straight run of pipe therefore opened as giant
 * arcs and circles, while the same geometry as DXF (which reads group 42) drew
 * correctly.
 *
 * Two fixtures:
 *  - tests/fixtures/dwg-polyline/poly.{dxf,dwg}: the audit's real pair, one
 *    3D polyline with vertices at z=0/30/30, two flat polylines and a block.
 *  - a synthetic DXF built here with a 3D polyline, a legacy POLYLINE at a
 *    small elevation (the same defect, 106 degrees of arc) and a bulged
 *    LWPOLYLINE, written to DWG by the engine so the bulge path stays locked.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-polyline-bulge-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* optional */ }
const wasmPath = path.join(root, "public", "cad-engine", "obim-cad-engine.wasm");
if (!fs.existsSync(wasmPath)) { console.log("SKIP: public/cad-engine/obim-cad-engine.wasm is missing (build cad-engine-rust first)"); process.exit(0); }

execSync(
  "npx tsc src/modules/drawings/acad-engine.ts src/modules/drawings/dxf-reader.ts src/modules/drawings/dxf-writer.ts " +
    "--outDir " + out + " --module commonjs --target es2020 --skipLibCheck --esModuleInterop",
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const A = require(find(out, "acad-engine.js"));
const R = require(find(out, "dxf-reader.js"));
const W = require(find(out, "dxf-writer.js"));

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

const D = (...a) => a.flat().join("\n") + "\n";
// A 3D polyline (70=8), a legacy 2D polyline at elevation 0.5, and a bulged
// LWPOLYLINE (group 42 = 0.5 on its second vertex).
const synthetic = D(
  0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1015", 0, "ENDSEC",
  0, "SECTION", 2, "TABLES", 0, "TABLE", 2, "LAYER", 70, 1,
  0, "LAYER", 2, "0", 70, 0, 62, 7, 6, "CONTINUOUS", 0, "ENDTAB", 0, "ENDSEC",
  0, "SECTION", 2, "ENTITIES",
  // POLYLINE3D: vertices carry real Z.
  0, "POLYLINE", 8, "0", 66, 1, 10, 0, 20, 0, 30, 0, 70, 8,
  0, "VERTEX", 8, "0", 10, 0, 20, 400, 30, 0, 70, 32,
  0, "VERTEX", 8, "0", 10, 100, 20, 400, 30, 30, 70, 32,
  0, "VERTEX", 8, "0", 10, 200, 20, 430, 30, 30, 70, 32,
  0, "SEQEND", 8, "0",
  // Legacy 2D POLYLINE at elevation 0.5: 4*atan(0.5) = 106 degrees if the Z is
  // ever read as a bulge.
  0, "POLYLINE", 8, "0", 66, 1, 10, 0, 20, 0, 30, 0.5, 70, 0,
  0, "VERTEX", 8, "0", 10, 0, 20, 0, 30, 0.5, 70, 0,
  0, "VERTEX", 8, "0", 10, 50, 20, 0, 30, 0.5, 70, 0,
  0, "SEQEND", 8, "0",
  // Bulged LWPOLYLINE: the bulge must survive.
  0, "LWPOLYLINE", 8, "0", 90, 3, 70, 0,
  10, 0, 20, -50, 42, 0.5,
  10, 20, 20, -50, 42, 0,
  10, 20, 20, -30, 42, 0,
  0, "ENDSEC", 0, "EOF",
);

const zOf = (e) => (e.points || []).map((p) => Math.round(Number(p.z ?? 0) * 1000) / 1000);
const nonZeroBulges = (e) => (e.bulges || []).filter((b) => Math.abs(Number(b) || 0) > 1e-9);

(async () => {
  const wasm = fs.readFileSync(wasmPath);
  if (!(await A.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength)))) {
    console.log("SKIP engine unavailable"); return;
  }

  // ── the synthetic DXF, straight through the TypeScript reader ──────────
  const dxfDoc = R.parseDxf(synthetic);
  const dxf3d = dxfDoc.entities.filter((e) => (e.points || []).length === 3 && zOf(e).some((z) => z === 30));
  const dxfLegacy = dxfDoc.entities.filter((e) => (e.points || []).length === 2 && zOf(e).every((z) => z === 0.5));
  const dxfBulged = dxfDoc.entities.filter((e) => nonZeroBulges(e).length > 0);

  await t("DXF control: the fixture's 3D polyline keeps z=30, the legacy polyline z=0.5, the LWPOLYLINE keeps its bulge", () => {
    assert.ok(dxf3d.length >= 1, "no 3D polyline in the DXF control");
    assert.ok(zOf(dxf3d[0]).includes(30), "DXF 3D polyline lost its z");
    assert.ok(dxfLegacy.length >= 1, "no legacy polyline at z=0.5 in the DXF control");
    assert.ok(dxfBulged.length >= 1, "no bulged LWPOLYLINE in the DXF control");
    assert.deepStrictEqual(nonZeroBulges(dxfBulged[0]).length > 0, true);
  });

  // ── the same DXF as DWG, through the engine and the fixed mapper ───────
  const dwg = await A.exportDxfToDwg(synthetic);
  const res = await A.parseWithAcadEngine(dwg, "polyline-bulge.dwg");
  const polys = res.doc.entities.filter((e) => Array.isArray(e.points) && e.points.length >= 2);

  await t("DWG: no polyline carries a bulge that came from a vertex elevation", () => {
    // A flat entity may legitimately carry a bulge (the LWPOLYLINE); an entity
    // with real Z is a 3D or legacy polyline and must carry none.
    for (const e of polys) {
      const zs = zOf(e).filter((z) => z !== 0);
      if (!zs.length) continue;
      const bad = nonZeroBulges(e);
      assert.strictEqual(bad.length, 0,
        `entity ${e.type} came back with bulges ${JSON.stringify(bad)} (z ${JSON.stringify(zs)})`);
    }
  });

  await t("DWG: the 3D polyline's elevations survive as Z, not as arcs", () => {
    const e3d = polys.find((e) => zOf(e).includes(30));
    assert.ok(e3d, `no entity kept z=30; entities: ${JSON.stringify(polys.map((e) => [e.type, zOf(e)]))}`);
  });

  await t("DWG: the bulged LWPOLYLINE still curves (bulge kept)", () => {
    const bulged = polys.filter((e) => nonZeroBulges(e).length > 0);
    assert.strictEqual(bulged.length, 1, `expected exactly one bulged polyline, got ${bulged.length}`);
    assert.ok(nonZeroBulges(bulged[0]).some((b) => Math.abs(b - 0.5) < 1e-6), "the 0.5 bulge was lost");
  });

  // ── the audit's real pair ──────────────────────────────────────────────
  const realDxf = fs.readFileSync(path.join(__dirname, "fixtures", "dwg-polyline", "poly.dxf"), "utf8");
  const realDwg = fs.readFileSync(path.join(__dirname, "fixtures", "dwg-polyline", "poly.dwg"));
  const dDoc = R.parseDxf(realDxf);
  const wRes = await A.parseWithAcadEngine(new Uint8Array(realDwg), "poly.dwg");
  const wPolys = wRes.doc.entities.filter((e) => Array.isArray(e.points) && e.points.length >= 2);

  await t("audit fixture: the DWG's polylines carry no bulge (the DXF has none either)", () => {
    assert.ok(wPolys.length >= 2, `expected polylines in the DWG, got ${wPolys.length}`);
    for (const e of wPolys) {
      assert.strictEqual(nonZeroBulges(e).length, 0,
        `entity ${e.type} at z ${JSON.stringify(zOf(e))} came back with bulges ${JSON.stringify(nonZeroBulges(e))}`);
    }
  });

  await t("audit fixture: the DWG's 3D polyline keeps the elevations the DXF has", () => {
    const d3d = dDoc.entities.filter((e) => Array.isArray(e.points) && zOf(e).some((z) => z !== 0));
    const w3d = wPolys.filter((e) => zOf(e).some((z) => z !== 0));
    assert.ok(d3d.length >= 1, "the DXF fixture has no elevated polyline");
    assert.ok(w3d.length >= 1, `the DWG has no elevated polyline; z sets: ${JSON.stringify(wPolys.map(zOf))}`);
    const dMax = Math.max(...d3d.flatMap(zOf));
    const wMax = Math.max(...w3d.flatMap(zOf));
    assert.ok(Math.abs(dMax - wMax) < 1e-6, `DXF max z ${dMax} vs DWG max z ${wMax}`);
  });

  // ── the legacy polyline's elevation ────────────────────────────────────
  // A 2D polyline carries its elevation on the polyline, not on its vertices:
  // POLYLINE header group 30 in DXF, and in the engine JSON the `elevation`
  // field that write_polyline2d now emits (it used to emit only [x, y, bulge],
  // so the elevation never left the engine and a DWG drew the polyline at
  // ground level while the same entity as DXF kept its height).
  await t("DXF control: the legacy polyline sits at its elevation, z=12.5", () => {
    const legacy = dDoc.entities.filter((e) => (e.points || []).length === 3 && zOf(e).every((z) => z === 12.5));
    assert.strictEqual(legacy.length, 1, `expected one polyline at z=12.5, got ${legacy.length}`);
  });

  await t("DWG: the same legacy polyline keeps z=12.5", () => {
    const legacy = wPolys.filter((e) => (e.points || []).length === 3 && zOf(e).every((z) => z === 12.5));
    assert.strictEqual(legacy.length, 1,
      `the DWG polyline came back at ${JSON.stringify(wPolys.map(zOf))}; the engine must emit elevation for POLYLINE2D`);
  });

  await t("DWG and DXF agree on every vertex of every polyline", () => {
    const norm = (doc) => (doc.entities || [])
      .filter((e) => Array.isArray(e.points) && e.points.length >= 2)
      .map((e) => e.points.map((p) => [Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000, Math.round((p.z || 0) * 1000) / 1000]))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    assert.deepStrictEqual(norm(wRes.doc), norm(dDoc));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
})();
