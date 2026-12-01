// Georeferenced GIS placement: a layer's coordinates become true model
// coordinates through the point-coordinate-system inverses (toModel /
// placeLayerOrLocal in gis-core.ts), with the centred toLocal behaviour
// kept as the fallback. Also covers the CRS WKT holder and
// setupFromLiveState in point-coordinate-system.ts.
// Follows the repo test pattern: compile the listed TS files with npx tsc
// to a temp dir, require, assert, print PASS/FAIL, exit non-zero on failure.
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "gisp-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* linked */ }
const FILES = "src/modules/gis/gis-core.ts src/modules/gis/point-coordinate-system.ts src/modules/gis/crs.ts src/modules/export/ifc-georef.ts src/modules/project-base-point/types.ts src/modules/north/north.ts src/core/safeLoad.ts";
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
const run = (strict) => execSync(`npx tsc ${FILES} --outDir ${out} --module commonjs --target es2020 --moduleResolution node --esModuleInterop --skipLibCheck${strict ? " --strict" : ""}${flag}`, { stdio: "pipe", cwd: root });
try { run(true); } catch { run(false); }
const find = (n) => { const w = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (f.name === "node_modules") continue; const r = w(p); if (r) return r; } else if (f.name === n) return p; } }; return w(out); };
const G = require(find("gis-core.js"));
const M = require(find("point-coordinate-system.js"));
const C = require(find("crs.js"));
const GEO = require(find("ifc-georef.js"));
const BP = require(find("types.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m || ""} ${a} vs ${b} (tol ${tol})`);

const UTM18 = 'PROJCS["WGS_1984_UTM_Zone_18N",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-75.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
const UTM18_FEET = UTM18.replace('UNIT["Meter",1.0]', 'UNIT["Foot_US",0.3048006096012192]');
const MANHATTAN = { crsName: "EPSG:32618", unit: "metre", eastings: 585628.1, northings: 4511322.4, orthogonalHeight: 0 };
const DEFAULT_BASE = { easting: 0, northing: 0, elevation: 0, angleToNorth: 0 };
const DEFAULT_SURVEY = { surveyEasting: 0, surveyNorthing: 0, surveyElevation: 0 };
const setup = (over = {}) => ({
  georef: MANHATTAN, basePoint: { ...DEFAULT_BASE }, surveyPoint: { ...DEFAULT_SURVEY },
  trueNorthAngleDeg: 0, ...over,
});
const pointLayer = (pts, name = "p") => ({
  name, warnings: [],
  features: [{ kind: "point", parts: [pts], props: {} }],
});
const cleanupLive = () => { try { GEO.setGeoref(null); } catch { /* */ } BP.resetBaseSurveyState(); M.setCrsWkt(undefined); };

t("UTM placement: a point 100 m east of the model origin in E/N lands at model x = 100", () => {
  const r = G.placeLayerOrLocal(pointLayer([[585728.1, 4511322.4], [585628.1, 4511422.4]]), setup(), UTM18);
  assert.equal(r.placed, true, r.note);
  assert.ok(/true model position/.test(r.note) && /EPSG:32618/.test(r.note), r.note);
  const pts = r.local.features[0].parts[0];
  near(pts[0][0], 100, 1e-6, "x of first point"); near(pts[0][1], 0, 1e-6, "z of first point");
  near(pts[1][0], 0, 1e-6, "x of second point"); near(pts[1][1], 100, 1e-6, "z of second point");
  near(r.local.widthM, 100, 1e-6, "width"); near(r.local.heightM, 100, 1e-6, "height");
  near(r.local.origin.x, 50, 1e-6, "origin x is the model position of the layer centre");
  near(r.local.origin.y, 50, 1e-6, "origin y is the model position of the layer centre");
});

t("WGS84 placement: the lon/lat of the model origin lands at (0, 0), and 0.001° east is ~84 m", () => {
  // Anchor on the origin's own lon/lat (from inspectPoint, whose unproject
  // round-trip is proven independently in test:gis-crs), not on the docs'
  // worked example — that lon/lat belongs to the offset point (12.5, 3.2, -7.75).
  const originWorld = M.inspectPoint(setup(), [0, 0, 0]).world;
  assert.ok(originWorld, "origin has a world position");
  const r = G.placeLayerOrLocal(pointLayer([[originWorld.lon, originWorld.lat], [originWorld.lon + 0.001, originWorld.lat]]), setup());
  assert.equal(r.placed, true, r.note);
  const pts = r.local.features[0].parts[0];
  near(pts[0][0], 0, 0.05, "origin lon/lat -> model x"); near(pts[0][1], 0, 0.05, "origin lon/lat -> model z");
  // 0.001° of longitude at 40.75° latitude is about 84 m on the ground.
  assert.ok(pts[1][0] > 70 && pts[1][0] < 100, `0.001° east is ~84 m, got ${pts[1][0]}`);
  // A parallel is not a line of constant UTM northing (grid convergence),
  // so the northing moves by about a metre over that distance.
  near(pts[1][1], 0, 2, "same latitude -> northing within grid convergence");
});

t("unit conversion: a UTM file in US survey feet against a metre georeference lands in the right place", () => {
  const FT = 0.3048006096012192;
  const r = G.placeLayerOrLocal(pointLayer([[585728.1 / FT, 4511322.4 / FT]]), setup(), UTM18_FEET);
  assert.equal(r.placed, true, r.note);
  const p = r.local.features[0].parts[0][0];
  near(p[0], 100, 1e-6, "feet E -> model x 100"); near(p[1], 0, 1e-6, "feet N -> model z 0");
});

t("base/survey-only placement: no georeference, projected metres via the base/survey route", () => {
  const s = setup({ georef: null, basePoint: { easting: 10, northing: 20, elevation: 5, angleToNorth: 0 }, surveyPoint: { surveyEasting: 1000, surveyNorthing: 2000, surveyElevation: 50 } });
  const r = G.placeLayerOrLocal(pointLayer([[1003, 2004], [1000, 2000]]), s);
  assert.equal(r.placed, true, r.note);
  assert.ok(/Project Base Point/.test(r.note), r.note);
  const pts = r.local.features[0].parts[0];
  near(pts[0][0], 13, 1e-9, "E 1003 -> model x 13"); near(pts[0][1], 24, 1e-9, "N 2004 -> model z 24");
  near(pts[1][0], 10, 1e-9, "survey point itself -> base point x"); near(pts[1][1], 20, 1e-9, "survey point itself -> base point z");
});

t("fallback: nothing set up, the layer is centred on its own bbox and says so", () => {
  const s = setup({ georef: null });
  const r = G.placeLayerOrLocal(pointLayer([[500000, 4000000], [500100, 4000050]]), s);
  assert.equal(r.placed, false);
  assert.ok(/Could not place/.test(r.note) && /centred/.test(r.note), r.note);
  const pts = r.local.features[0].parts[0];
  near(pts[0][0], -50, 1e-9, "centred x"); near(pts[0][1], -25, 1e-9, "centred z");
  near(r.local.widthM, 100, 1e-9, "width still 100 m");
});

t("fallback: lon/lat with no usable CRS cannot be placed (no georeference, no WKT)", () => {
  const s = setup({ georef: null, basePoint: { easting: 10, northing: 20, elevation: 5, angleToNorth: 0 }, surveyPoint: { surveyEasting: 1000, surveyNorthing: 2000, surveyElevation: 50 } });
  const r = G.placeLayerOrLocal(pointLayer([[-73.985557, 40.748328]]), s);
  assert.equal(r.placed, false);
  assert.ok(/usable CRS|lon\/lat/i.test(r.note), r.note);
});

t("empty layer: no geometry, no placement error", () => {
  const r = G.placeLayerOrLocal({ name: "e", features: [], warnings: [] }, setup());
  assert.equal(r.local.features.length, 0);
  assert.equal(r.local.widthM, 0);
});

t("CRS WKT holder: set/get/restore round-trips, junk is rejected and reported", () => {
  cleanupLive();
  assert.equal(M.getCrsWkt(), undefined);
  M.setCrsWkt(UTM18);
  assert.equal(M.getCrsWkt(), UTM18);
  assert.deepEqual(M.restoreCrsWkt(UTM18), { restored: true });
  assert.throws(() => M.setCrsWkt("garbage"), /could not be read/i);
  const bad = M.restoreCrsWkt("garbage");
  assert.equal(bad.restored, false);
  assert.ok(bad.reason && /could not be read/i.test(bad.reason), bad.reason);
  assert.equal(M.getCrsWkt(), undefined, "failed restore clears the WKT");
  M.setCrsWkt(undefined);
  assert.equal(M.getCrsWkt(), undefined);
  cleanupLive();
});

t("setupFromLiveState reads the georeference, base/survey points, north and WKT", () => {
  cleanupLive();
  GEO.setGeoref(MANHATTAN);
  BP.setProjectBasePoint({ easting: 10, northing: 20, elevation: 5, angleToNorth: 30 });
  BP.setSurveyPoint({ surveyEasting: 1000, surveyNorthing: 2000, surveyElevation: 50 });
  M.setCrsWkt(UTM18);
  const s = M.setupFromLiveState();
  assert.equal(s.georef.crsName, "EPSG:32618");
  assert.equal(s.basePoint.easting, 10);
  assert.equal(s.surveyPoint.surveyEasting, 1000);
  assert.equal(s.crsWkt, UTM18);
  const r = M.inspectPoint(s, [10, 5, 20]);
  assert.equal(r.status, "complete");
  cleanupLive();
  assert.equal(M.setupFromLiveState().georef, null);
  assert.equal(M.setupFromLiveState().crsWkt, undefined);
});

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
