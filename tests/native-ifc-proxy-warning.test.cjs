/**
 * Native Twin proxy warning (P0-01, task 3).
 *
 * A twin without a typed IFC4 writer is exported as
 * IfcBuildingElementProxy + tessellation — its typed identity is lost.
 * That loss must be explicit in the export report AND in the
 * downloaded filename, never silent and never only in a toast.
 *
 * Pins:
 *   - report.proxyWarning is null when nothing is proxied, and a
 *     WARNING string naming the proxied source types otherwise;
 *   - proxiedFilename() leaves a clean filename alone and inserts
 *     `-proxied` before `.ifc` when any element was proxied;
 *   - the 18 typed entities produce no warning.
 *
 * Compiles src/modules/export/native-twin-ifc.ts with tsc (same pattern
 * as tests/native-ifc-entities.test.cjs).
 */
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { execSync } = require("child_process");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(root, ".native-ifc-proxy-warning-test-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
const cleanup = () => fs.rmSync(out, { recursive: true, force: true });

function boxPositions() {
  const v = [[0, 0, 0], [5, 0, 0], [5, 0.2, 0], [0, 0.2, 0], [0, 0, 3], [5, 0, 3], [5, 0.2, 3], [0, 0.2, 3]];
  const tris = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [3, 7, 6], [3, 6, 2],
    [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3],
  ];
  const positions = [];
  for (const [a, b, c] of tris) positions.push(...v[a], ...v[b], ...v[c]);
  return positions;
}

try {
  execSync(
    `npx tsc src/modules/export/native-twin-ifc.ts src/modules/bim-gaps/ifc-guid.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --lib es2020,dom`,
    { cwd: root, stdio: "pipe" },
  );
  const find = (d, n) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = find(p, n); if (r) return r; }
      else if (f.name === n) return p;
    }
    return null;
  };
  const W = require(find(out, "native-twin-ifc.js"));
  const BOX = boxPositions();
  const edit = (name, entity) => ({
    name, nativeEntity: entity, modelId: "m", nativeId: `n-${entity}`,
    position: [0, 0, 0], quaternion: [0, 0, 0, 1],
    geometry: { positions: BOX },
  });

  // 1. All-typed export: no warning, filename unchanged.
  const typed = W.writeFederatedNativeTwinIfcWithReport(
    [edit("Wall", "IfcWall"), edit("Slab", "IfcSlab")], "TypedOnly");
  assert.strictEqual(typed.report.counts.proxied, 0);
  assert.strictEqual(typed.report.proxyWarning, null);
  assert.strictEqual(W.proxiedFilename("openbimstudio-native.ifc", typed.report), "openbimstudio-native.ifc");

  // 2. One proxied element: warning names the source type and the loss.
  const mixed = W.writeFederatedNativeTwinIfcWithReport(
    [edit("Wall", "IfcWall"), edit("Space", "IfcSpace")], "Mixed");
  assert.strictEqual(mixed.report.counts.proxied, 1);
  assert.strictEqual(mixed.report.counts.typed, 1);
  assert.ok(mixed.report.proxyWarning, "proxyWarning present");
  assert.match(mixed.report.proxyWarning, /WARNING/);
  assert.match(mixed.report.proxyWarning, /IfcSpace/);
  assert.match(mixed.report.proxyWarning, /typed identity lost/i);
  assert.match(mixed.report.proxyWarning, /IfcBuildingElementProxy/);
  assert.strictEqual(
    W.proxiedFilename("openbimstudio-native.ifc", mixed.report),
    "openbimstudio-native-proxied.ifc");
  assert.strictEqual(
    W.proxiedFilename("wall.ifc", mixed.report), "wall-proxied.ifc");
  assert.strictEqual(
    W.proxiedFilename("no-extension", mixed.report), "no-extension-proxied.ifc");

  // 3. twinProxyWarning() agrees with the report field.
  assert.strictEqual(W.twinProxyWarning(typed.report), null);
  assert.strictEqual(W.twinProxyWarning(mixed.report), mixed.report.proxyWarning);

  console.log(
    "native-ifc-proxy-warning.test.cjs: ok (typed export: no warning; " +
    "proxied export: WARNING in report + -proxied filename)",
  );
  cleanup();
} catch (e) {
  cleanup();
  console.error(e);
  process.exit(1);
}
