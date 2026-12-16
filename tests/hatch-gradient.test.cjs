/**
 * Gradient hatch round trip — a gradient saved by the editor must come back as
 * a gradient, not a flat fill.
 *
 * Run: npm run test:hatch-gradient
 */
const fs = require("fs");
const path = require("path");

const repo = path.join(__dirname, "..");
const outDir = path.join(repo, ".tmp-hatch-gradient-test");
let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}: ${err && err.message ? err.message : err}`);
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

(async () => {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const { rolldown } = require("rolldown");
  for (const entry of ["hatch-patterns", "hatch-boundary", "dxf-writer", "dxf-reader"]) {
    const bundle = await rolldown({ input: path.join(repo, "src/modules/drawings", `${entry}.ts`), platform: "node" });
    await bundle.write({ format: "cjs", dir: outDir, entryFileNames: `${entry}.cjs` });
    await bundle.close();
  }
  const vmBundle = await rolldown({ input: path.join(repo, "src/modules/cad-viewer/viewer-math.ts"), platform: "node" });
  await vmBundle.write({ format: "cjs", dir: outDir, entryFileNames: "viewer-math.cjs" });
  await vmBundle.close();
  const M = require(path.join(outDir, "viewer-math.cjs"));
  const { writeDxf } = require(path.join(outDir, "dxf-writer.cjs"));
  const { parseDxf } = require(path.join(outDir, "dxf-reader.cjs"));

  const rect = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const gradientHatch = (gradient) => ({
    type: "LWPOLYLINE",
    layer: "0",
    points: rect(0, 0, 100, 60),
    closed: true,
    hatch: { solid: true, loops: [rect(0, 0, 100, 60)], gradient },
  });
  const roundTrip = (ent) => {
    const dxf = writeDxf({ entities: [ent], layers: [{ name: "0", color: 7 }] });
    const text = typeof dxf === "string" ? dxf : Buffer.from(dxf).toString("utf8");
    const back = parseDxf(text);
    return { text, hatch: (back.entities || []).find((e) => e.hatch)?.hatch };
  };

  console.log("gradient hatch (DXF round trip):");

  check("a two-colour linear gradient survives write and read", () => {
    const g = { name: "LINEAR", angle: Math.PI / 4, shift: 0, single: false, tint: 1, stops: [{ pos: 0, rgb: 0x1d4ed8 }, { pos: 1, rgb: 0xf59e0b }] };
    const { text, hatch } = roundTrip(gradientHatch(g));
    expect(/\n450\n1\n/.test(text), "group 450 marks the gradient");
    expect(/\n463\nLINEAR\n/.test(text), "group 463 carries the name");
    expect(hatch && hatch.gradient, "gradient read back");
    expect(hatch.gradient.name === "LINEAR", `name ${hatch.gradient.name}`);
    expect(Math.abs(hatch.gradient.angle - Math.PI / 4) < 1e-9, `angle ${hatch.gradient.angle}`);
    expect(hatch.gradient.stops.length === 2, `stops ${hatch.gradient.stops.length}`);
    expect(hatch.gradient.stops[0].rgb === 0x1d4ed8, `stop 0 ${hatch.gradient.stops[0].rgb.toString(16)}`);
    expect(hatch.gradient.stops[1].rgb === 0xf59e0b, `stop 1 ${hatch.gradient.stops[1].rgb.toString(16)}`);
    expect(hatch.gradient.stops[0].pos === 0 && hatch.gradient.stops[1].pos === 1, "stops span 0..1");
  });

  check("a one-colour gradient keeps its tint and single flag", () => {
    const g = { name: "CYLINDER", angle: 0, shift: 0.25, single: true, tint: 0.6, stops: [{ pos: 0, rgb: 0x0ea5e9 }] };
    const { hatch } = roundTrip(gradientHatch(g));
    expect(hatch.gradient.single === true, "single colour flag");
    expect(Math.abs(hatch.gradient.tint - 0.6) < 1e-9, `tint ${hatch.gradient.tint}`);
    expect(Math.abs(hatch.gradient.shift - 0.25) < 1e-9, `shift ${hatch.gradient.shift}`);
    expect(hatch.gradient.name === "CYLINDER", `name ${hatch.gradient.name}`);
  });

  check("a solid hatch without a gradient stays solid and gains no ramp", () => {
    const ent = { type: "LWPOLYLINE", layer: "0", points: rect(0, 0, 10, 10), closed: true, hatch: { solid: true, loops: [rect(0, 0, 10, 10)] } };
    const { text, hatch } = roundTrip(ent);
    expect(!/\n450\n/.test(text), "no gradient groups written");
    expect(!hatch.gradient, "no gradient read back");
    expect(hatch.solid === true, "still solid");
  });

  console.log("gradient ramp (viewer-math):");

  check("LINEAR and CYLINDER ramp linearly, SPHERICAL and HEMISPHERICAL ramp radially", () => {
    const box = { minX: 0, minY: 0, maxX: 100, maxY: 60 };
    const g = (name) => ({ name, angle: 0, single: false, tint: 1, stops: [{ pos: 0, rgb: 0x1d4ed8 }, { pos: 1, rgb: 0xf59e0b }] });
    for (const name of ["LINEAR", "CYLINDER", "INVCYLINDER", "CURVED"]) {
      const ramp = M.gradientRamp(g(name), box);
      expect(ramp && !ramp.radial, `${name} must stay a linear ramp`);
    }
    for (const name of ["SPHERICAL", "HEMISPHERICAL"]) {
      const ramp = M.gradientRamp(g(name), box);
      expect(ramp && ramp.radial === true, `${name} must be a radial ramp`);
    }
  });

  check("a single-colour ramp still fills to white by its tint", () => {
    const ramp = M.gradientRamp({ name: "LINEAR", angle: 0, single: true, tint: 0.5, stops: [{ pos: 0, rgb: 0x000000 }] }, { minX: 0, minY: 0, maxX: 10, maxY: 10 });
    expect(ramp.stops.length === 2, `stops ${ramp.stops.length}`);
    expect(ramp.stops[1].rgb === 0x808080 || ramp.stops[1].rgb === 0x7f7f7f, `end ${ramp.stops[1].rgb.toString(16)}`);
  });

  fs.rmSync(outDir, { recursive: true, force: true });
  console.log(`\nhatch gradient: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
