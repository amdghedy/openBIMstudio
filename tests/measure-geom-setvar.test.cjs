// MEASUREGEOM and SETVAR: the arithmetic and the variable table.
//
// MEASUREGEOM measures what the drawing already holds: it must not build a
// dimension or change an entity, and its numbers must match the quantities
// AutoCAD reports for the same option. SETVAR must read and write the same
// state each variable's own command does, so the two can never disagree.
//
// The two pure modules are loaded from their TypeScript source and exercised
// here; the wiring (command entries, dispatch, the object-pick tool, the
// variable list) is pinned on the viewer source.
const fs = require("fs"), assert = require("assert"), path = require("path"), Module = require("module");
const ts = require("typescript");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const root = path.resolve(__dirname, "..");
const viewer = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");

function loadTs(rel) {
  const file = path.join(root, rel);
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(js, file);
  return m.exports;
}

const MG = loadTs("src/modules/cad-viewer/measure-geometry.ts");
const OSM = loadTs("src/modules/cad-viewer/osmode.ts");

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

/* ── the angle between two lines ─────────────────────────────────────── */

t("perpendicular lines measure 90 degrees", () => {
  const a = MG.acuteAngleBetweenSegments({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 10 });
  assert.ok(near(a, 90), `got ${a}`);
});

t("lines at 30 degrees measure 30, and their directions do not matter", () => {
  const up = MG.acuteAngleBetweenSegments({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 10 / Math.sqrt(3) });
  assert.ok(near(up, 30), `got ${up}`);
  // The same second line drawn the other way is the same geometry.
  const down = MG.acuteAngleBetweenSegments({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 / Math.sqrt(3) }, { x: 0, y: 0 });
  assert.ok(near(down, 30), `got ${down}`);
});

t("an obtuse pair reports its acute angle, and parallel lines report 0", () => {
  const obtuse = MG.acuteAngleBetweenSegments({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, { x: -10, y: 10 });
  assert.ok(near(obtuse, 45), `got ${obtuse}`);
  const parallel = MG.acuteAngleBetweenSegments({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 });
  assert.ok(near(parallel, 0), `got ${parallel}`);
});

t("a line with no length has no angle", () => {
  assert.strictEqual(MG.acuteAngleBetweenSegments({ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 0, y: 0 }, { x: 5, y: 0 }), null);
});

/* ── the angle an arc subtends ───────────────────────────────────────── */

t("an arc reports the angle it sweeps, not its complement", () => {
  assert.ok(near(MG.arcSweepDeg(0, 90), 90));
  assert.ok(near(MG.arcSweepDeg(90, 0), 270));
  assert.ok(near(MG.arcSweepDeg(350, 10), 20));
  assert.ok(near(MG.arcSweepDeg(0, 0), 360), "a full turn is 360, not 0");
});

/* ── the angle between two radii of a circle ─────────────────────────── */

t("two radii measure the acute angle between them", () => {
  const centre = { x: 0, y: 0 };
  assert.ok(near(MG.acuteAngleBetweenRadii(centre, { x: 10, y: 0 }, { x: 0, y: 10 }), 90));
  assert.ok(near(MG.acuteAngleBetweenRadii(centre, { x: 10, y: 0 }, { x: -10, y: 0.000001 }), 0, 1e-3));
  assert.ok(near(MG.acuteAngleBetweenRadii(centre, { x: 10, y: 0 }, { x: -10, y: 10 }), 45, 1e-6));
});

/* ── the circle area and perimeter ───────────────────────────────────── */

t("a circle reports pi r squared and 2 pi r", () => {
  const ap = MG.circleAreaPerimeter(10);
  assert.ok(near(ap.area, Math.PI * 100, 1e-9), `area ${ap.area}`);
  assert.ok(near(ap.perimeter, 2 * Math.PI * 10, 1e-9), `perimeter ${ap.perimeter}`);
});

/* ── OSMODE ──────────────────────────────────────────────────────────── */

t("the OSMODE bits are AutoCAD's published values", () => {
  const want = {
    endpoint: 1, midpoint: 2, center: 4, node: 8, quadrant: 16, intersection: 32,
    insertion: 64, perpendicular: 128, tangent: 256, nearest: 512,
    apparent: 2048, extension: 4096, parallel: 8192,
  };
  for (const [kind, bit] of Object.entries(want)) {
    assert.strictEqual(OSM.SNAP_BITS[kind], bit, `${kind} must be ${bit}`);
  }
});

t("a mask round-trips through the snap kinds", () => {
  const kinds = ["endpoint", "midpoint", "center", "intersection"];
  const mask = OSM.maskFromSnaps(kinds);
  assert.strictEqual(mask, 39, `39 is END+MID+CEN+INT, got ${mask}`);
  assert.deepStrictEqual(OSM.snapsFromMask(mask), kinds);
  assert.deepStrictEqual(OSM.snapsFromMask(0), []);
});

t("geometric centre has no OSMODE bit and is never invented", () => {
  assert.strictEqual(OSM.SNAP_BITS["geometric-center"], undefined);
  assert.strictEqual(OSM.maskFromSnaps(["geometric-center", "endpoint"]), 1);
  assert.ok(!OSM.snapsFromMask(0xffff).includes("geometric-center"));
  assert.ok(OSM.NON_OSMODE_KINDS.includes("geometric-center"));
});

t("bits the engine does not use are reported, not silently swallowed", () => {
  assert.strictEqual(OSM.unknownMaskBits(1024), 1024, "the QUICK bit means nothing here");
  assert.strictEqual(OSM.unknownMaskBits(39), 0);
});

/* ── the wiring in the viewer ────────────────────────────────────────── */

t("both commands are catalogued and dispatched", () => {
  for (const n of ["MEASUREGEOM", "SETVAR"]) {
    assert.ok(new RegExp('\\{ name: "' + n + '",').test(viewer), `${n} must be in CAD_COMMANDS`);
    assert.ok(viewer.includes(`cmd === "${n}"`), `${n} must be dispatched`);
  }
});

t("MEASUREGEOM routes to the tools that already measure", () => {
  const at = viewer.indexOf("function measureGeomAngle");
  assert.ok(at > 0, "measureGeomAngle must exist");
  // The angle tools are set in measureGeomAngle, the rest in measureGeomOption:
  // one slice from the first to the command entry covers both homes.
  const body = viewer.slice(at, viewer.indexOf("function measureGeomCmd", at));
  assert.ok(/setTool\("dist"\)/.test(body), "Distance must be the DIST tool");
  assert.ok(/setTool\("area"\)/.test(body), "Area must be the AREA tool");
  assert.ok(/setQuickMeasure\(true\)/.test(body), "Quick must be the quick-measure toggle");
  for (const tool of ["mradius", "manglearc", "manglecircle", "mangleline", "mvolume", "marea"]) {
    assert.ok(body.includes(`"${tool}"`), `${tool} must be reachable`);
  }
});

t("the object measures change nothing in the drawing", () => {
  const at = viewer.indexOf("function onMeasurePick");
  assert.ok(at > 0, "onMeasurePick must exist");
  const body = viewer.slice(at, viewer.indexOf("function measureGeomAngle", at));
  for (const banned of ["addEntities(", "commitModify(", "commitReplace(", "markDirty(", "createDimEntities("]) {
    assert.ok(!body.includes(banned), `a measurement must not call ${banned}`);
  }
  assert.ok(/report\(`Radius = /.test(body), "Radius must report the radius");
  assert.ok(/Diameter = /.test(body), "Radius must report the diameter");
  assert.ok(/polygonArea/.test(body) && /Perimeter = /.test(body), "Area must report the area and the perimeter");
  assert.ok(/solidVolume/.test(body), "Volume must read the solid's own volume");
});

t("SETVAR covers the variables whose commands exist, and no invented ones", () => {
  const at = viewer.indexOf("function sysvarTable");
  assert.ok(at > 0, "sysvarTable must exist");
  const body = viewer.slice(at, viewer.indexOf("function setvarCmd", at));
  for (const name of ["CLAYER", "CECOLOR", "CELTSCALE", "LTSCALE", "FILL", "ORTHOMODE", "GRIDMODE", "DYNMODE", "OSMODE"]) {
    assert.ok(body.includes(`name: "${name}"`), `${name} must be in the table`);
  }
  assert.ok(!/name: "DIMSCALE"/.test(body), "a variable with no home must not be listed");
});

t("SETVAR writes through the same setters the commands use", () => {
  const at = viewer.indexOf("function sysvarTable");
  const body = viewer.slice(at, viewer.indexOf("function setvarCmd", at));
  assert.ok(/setCurrentColor\(/.test(body), "CECOLOR must use setCurrentColor");
  assert.ok(/setCurrentLtScale\(/.test(body), "CELTSCALE must use setCurrentLtScale");
  assert.ok(/buildLayers\(\)/.test(body), "CLAYER must rebuild the layer list");
  assert.ok(/maskFromSnaps/.test(body) && /snapsFromMask/.test(body), "OSMODE must go through the bit table");
  assert.ok(/keepGcen/.test(body), "OSMODE must not drop the snap it cannot express");
});

t("an unknown variable is refused with the list's help, not guessed at", () => {
  const at = viewer.indexOf("function setvarCmd");
  const body = viewer.slice(at, at + 1600);
  assert.ok(/there is no system variable/.test(body), "unknown names must be refused");
  assert.ok(/SETVAR on its own lists them/.test(body), "the refusal must say how to see the list");
});

t("an angle message carries no length unit", () => {
  assert.ok(!/rotated \$\{fmt\(deg\)\}°/.test(viewer), "the rotation message must not print mm°");
  assert.ok(viewer.includes("rotated ${deg.toFixed(2)}°"), "the rotation message must print a bare angle");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
