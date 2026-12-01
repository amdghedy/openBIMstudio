// Point coordinate system: one model point in every frame at once (model, project,
// survey/map by two routes, WGS84 world), plus base/survey persistence.
// Follows the repo test pattern: compile the listed TS files with npx tsc to a
// temp dir, require, assert, print PASS/FAIL, exit non-zero on failure.
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "pcs-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* linked */ }
const FILES = "src/modules/gis/point-coordinate-system.ts src/modules/gis/crs.ts src/modules/export/ifc-georef.ts src/modules/project-base-point/types.ts src/modules/north/north.ts";
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
const run = (strict) => execSync(`npx tsc ${FILES} --outDir ${out} --module commonjs --target es2020 --moduleResolution node --esModuleInterop --skipLibCheck${strict ? " --strict" : ""}${flag}`, { stdio: "pipe", cwd: root });
try { run(true); } catch { run(false); }
const find = (n) => { const w = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (f.name === "node_modules") continue; const r = w(p); if (r) return r; } else if (f.name === n) return p; } }; return w(out); };
const M = require(find("point-coordinate-system.js"));
const P = require(find("types.js"));
const { projectToSurvey, surveyToProject } = P;
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m || ""} ${a} vs ${b} (tol ${tol})`);

const UTM18 = 'PROJCS["WGS_1984_UTM_Zone_18N",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-75.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
const NY = { crsName: "EPSG:2263", crsDescription: "NAD83 / New York Long Island (ftUS)", geodeticDatum: "NAD83", mapProjection: "Lambert Conformal Conic", mapZone: "3104", unit: "ussurveyfoot", eastings: 988100.25, northings: 211900.5, orthogonalHeight: 10.5, rotationDeg: 29, scale: 1 };
const MANHATTAN = { crsName: "EPSG:32618", unit: "metre", eastings: 585628.1, northings: 4511322.4, orthogonalHeight: 0 };
const DEFAULT_BASE = { easting: 0, northing: 0, elevation: 0, angleToNorth: 0 };
const DEFAULT_SURVEY = { surveyEasting: 0, surveyNorthing: 0, surveyElevation: 0 };
const setup = (over = {}) => ({
  georef: MANHATTAN,
  basePoint: { ...DEFAULT_BASE },
  surveyPoint: { ...DEFAULT_SURVEY },
  trueNorthAngleDeg: 0,
  ...over,
});

t("UTM 18N Manhattan: model origin gives that E/N and lon/lat ≈ -73.9857, 40.7484", () => {
  const r = M.inspectPoint(setup(), [0, 0, 0]);
  assert.equal(r.status, "complete");
  near(r.survey.viaGeoref.easting, 585628.1, 1e-9, "E");
  near(r.survey.viaGeoref.northing, 4511322.4, 1e-9, "N");
  near(r.survey.viaGeoref.elevation, 0, 1e-9, "H");
  assert.ok(r.world, "world present");
  near(r.world.lon, -73.9857, 0.001, "lon");
  near(r.world.lat, 40.7484, 0.001, "lat");
  assert.equal(r.world.crsName, "EPSG:32618");
  assert.equal(r.survey.viaBaseSurvey, null, "default base/survey point is not a route");
});
t("project offset, distance and bearings, including the true-north bearing", () => {
  const r = M.inspectPoint(setup({ basePoint: { easting: 10, northing: 20, elevation: 5, angleToNorth: 0 }, trueNorthAngleDeg: 30 }), [20, 5, 30]);
  near(r.project.dx, 10, 1e-9); near(r.project.dy, 0, 1e-9); near(r.project.dz, 10, 1e-9);
  near(r.fromProjectOrigin.horizontalDistance, Math.SQRT2 * 10, 1e-9, "horizontal distance");
  near(r.fromProjectOrigin.bearingProjectNorth, 45, 1e-9, "project-north bearing");
  near(r.fromProjectOrigin.bearingTrueNorth, 15, 1e-9, "true-north bearing");
  near(r.fromProjectOrigin.distanceFromModelOrigin, Math.sqrt(1325), 1e-9, "distance from model origin");
});
t("bearing wraps to 0..360: due project north with true north 30° east is 330°", () => {
  const r = M.inspectPoint(setup({ basePoint: { easting: 10, northing: 20, elevation: 5, angleToNorth: 0 }, trueNorthAngleDeg: 30 }), [10, 5, 30]);
  near(r.fromProjectOrigin.bearingProjectNorth, 0, 1e-9);
  near(r.fromProjectOrigin.bearingTrueNorth, 330, 1e-9);
});
t("georef rotation 29° (ifc-georef fixture): model X maps to (cos29, sin29), model Z to (-sin29, cos29)", () => {
  const s = setup({ georef: NY });
  const a = M.inspectPoint(s, [10, 0, 0]).survey.viaGeoref;
  near(a.easting, 988100.25 + 10 * Math.cos(29 * Math.PI / 180), 1e-6, "E for +X");
  near(a.northing, 211900.5 + 10 * Math.sin(29 * Math.PI / 180), 1e-6, "N for +X");
  near(a.elevation, 10.5, 1e-9, "H");
  const b = M.inspectPoint(s, [0, 0, 10]).survey.viaGeoref;
  near(b.easting, 988100.25 - 10 * Math.sin(29 * Math.PI / 180), 1e-6, "E for +Z");
  near(b.northing, 211900.5 + 10 * Math.cos(29 * Math.PI / 180), 1e-6, "N for +Z");
  assert.equal(M.inspectPoint(s, [0, 0, 0]).status, "partial", "EPSG:2263 has no lon/lat route without WKT");
});
t("base/survey and georef routes agree when the two setups describe the same place", () => {
  const s = setup({
    georef: { crsName: "EPSG:32618", unit: "metre", eastings: 990, northings: 1980, orthogonalHeight: 45, rotationDeg: 0, scale: 1 },
    basePoint: { easting: 10, northing: 20, elevation: 5, angleToNorth: 0 },
    surveyPoint: { surveyEasting: 1000, surveyNorthing: 2000, surveyElevation: 50 },
  });
  const r = M.inspectPoint(s, [13, 7, 24]);
  for (const route of [r.survey.viaBaseSurvey, r.survey.viaGeoref]) {
    near(route.easting, 1003, 1e-9, "E"); near(route.northing, 2004, 1e-9, "N"); near(route.elevation, 52, 1e-9, "H");
  }
  near(r.survey.discrepancyM, 0, 1e-9, "discrepancy");
  assert.ok(r.notes.some((n) => /agree within 0\.000 m/.test(n)), r.notes.join(" | "));
});
t("base/survey route matches projectToSurvey when the module state holds the same points", () => {
  P.setProjectBasePoint({ easting: 10, northing: 20, elevation: 5, angleToNorth: 30 });
  P.setSurveyPoint({ surveyEasting: 1000, surveyNorthing: 2000, surveyElevation: 50 });
  const s = setup({
    georef: null,
    basePoint: { easting: 10, northing: 20, elevation: 5, angleToNorth: 30 },
    surveyPoint: { surveyEasting: 1000, surveyNorthing: 2000, surveyElevation: 50 },
    trueNorthAngleDeg: 30,
  });
  const r = M.inspectPoint(s, [13, 7, 24]);
  const viaModule = projectToSurvey(13, 7, 24);
  near(r.survey.viaBaseSurvey.easting, viaModule[0], 1e-9, "E");
  near(r.survey.viaBaseSurvey.northing, viaModule[2], 1e-9, "N");
  near(r.survey.viaBaseSurvey.elevation, viaModule[1], 1e-9, "H");
  const back = surveyToProject(viaModule[0], viaModule[1], viaModule[2]);
  near(back[0], 13, 1e-9); near(back[1], 7, 1e-9); near(back[2], 24, 1e-9);
  P.resetBaseSurveyState();
});
t("inspectPoint is driven by its setup, not by the module-local base/survey state", () => {
  P.setProjectBasePoint({ easting: 999, northing: 888, elevation: 777, angleToNorth: 0 });
  P.setSurveyPoint({ surveyEasting: 9999, surveyNorthing: 8888, surveyElevation: 777 });
  const s = setup({
    georef: { crsName: "EPSG:32618", unit: "metre", eastings: 990, northings: 1980, orthogonalHeight: 45, rotationDeg: 0, scale: 1 },
    basePoint: { easting: 10, northing: 20, elevation: 5, angleToNorth: 0 },
    surveyPoint: { surveyEasting: 1000, surveyNorthing: 2000, surveyElevation: 50 },
  });
  const r = M.inspectPoint(s, [13, 7, 24]);
  near(r.project.dx, 3, 1e-9, "project dx uses the setup base point");
  near(r.survey.viaBaseSurvey.easting, 1003, 1e-9, "survey route uses the setup survey point");
  P.resetBaseSurveyState();
});
t("a 0.05 m disagreement between the routes is reported as a warning", () => {
  const s = setup({
    georef: { crsName: "EPSG:32618", unit: "metre", eastings: 990, northings: 1980, orthogonalHeight: 45, rotationDeg: 0, scale: 1 },
    basePoint: { easting: 10, northing: 20, elevation: 5, angleToNorth: 0 },
    surveyPoint: { surveyEasting: 1000.05, surveyNorthing: 2000, surveyElevation: 50 },
  });
  const r = M.inspectPoint(s, [13, 7, 24]);
  near(r.survey.discrepancyM, 0.05, 1e-9, "discrepancy");
  assert.ok(r.notes.some((n) => /Warning:.*disagree by 0\.050 m/.test(n)), r.notes.join(" | "));
  assert.ok(/disagree/.test(M.formatPointReport(r)), "report carries the warning");
});
t("no georef and default base/survey: not-georeferenced, null world with a reason", () => {
  const r = M.inspectPoint(setup({ georef: null }), [1, 2, 3]);
  assert.equal(r.status, "not-georeferenced");
  assert.equal(r.world, null);
  assert.ok(r.worldReason && /No map position/.test(r.worldReason), r.worldReason);
  assert.equal(r.survey.viaGeoref, null);
  assert.equal(r.survey.viaBaseSurvey, null);
  near(r.project.dx, 1, 1e-9, "project frame still works");
});
t("unknown EPSG:27700 without WKT: null world with the exact reason, but a working survey position", () => {
  const r = M.inspectPoint(setup({ georef: { crsName: "EPSG:27700", unit: "metre", eastings: 530000, northings: 180000, orthogonalHeight: 10 } }), [0, 0, 0]);
  assert.equal(r.status, "partial");
  assert.equal(r.world, null);
  assert.equal(r.worldReason, "No usable CRS for lon/lat: provide a .prj/WKT or use a UTM / Web Mercator EPSG code.");
  near(r.survey.viaGeoref.easting, 530000, 1e-9);
  near(r.survey.viaGeoref.northing, 180000, 1e-9);
});
t("supplied UTM WKT resolves lon/lat; EPSG:3857 and EPSG:4326 do too", () => {
  const w = M.inspectPoint(setup({ crsWkt: UTM18 }), [0, 0, 0]).world;
  near(w.lon, -73.9857, 0.001, "WKT lon"); near(w.lat, 40.7484, 0.001, "WKT lat");
  assert.equal(w.source, "supplied WKT");
  const m = M.inspectPoint(setup({ georef: { crsName: "EPSG:3857", unit: "metre", eastings: 0, northings: 0, orthogonalHeight: 0 } }), [111319.49079327357, 0, 0]).world;
  near(m.lon, 1, 1e-6, "web mercator lon"); near(m.lat, 0, 1e-6, "web mercator lat");
  const g = M.inspectPoint(setup({ georef: { crsName: "EPSG:4326", unit: "metre", eastings: -73.9857, northings: 40.7484, orthogonalHeight: 0 } }), [0, 0, 0]).world;
  near(g.lon, -73.9857, 1e-9, "geographic lon"); near(g.lat, 40.7484, 1e-9, "geographic lat");
});
t("round-trips world->model and survey->model are sub-millimetre", () => {
  const s = setup();
  const pt = [12.5, 3.2, -7.75];
  const r = M.inspectPoint(s, pt);
  const back = M.worldToModel(s, r.world.lon, r.world.lat, r.world.height);
  for (let i = 0; i < 3; i++) near(back[i], pt[i], 0.001, "world round-trip component " + i);
  const sv = r.survey.viaGeoref;
  const back2 = M.surveyToModel(s, sv.easting, sv.northing, sv.elevation);
  for (let i = 0; i < 3; i++) near(back2[i], pt[i], 1e-6, "survey round-trip component " + i);
  // Base/survey route round-trip (no georeference): surveyToModel prefers the georef route only when one exists.
  const s2 = setup({
    georef: null,
    basePoint: { easting: 10, northing: 20, elevation: 5, angleToNorth: 30 },
    surveyPoint: { surveyEasting: 1000, surveyNorthing: 2000, surveyElevation: 50 },
    trueNorthAngleDeg: 30,
  });
  const r2 = M.inspectPoint(s2, [13, 7, 24]);
  const b2 = r2.survey.viaBaseSurvey;
  const back3 = M.surveyToModel(s2, b2.easting, b2.northing, b2.elevation);
  for (let i = 0; i < 3; i++) near(back3[i], [13, 7, 24][i], 1e-6, "base round-trip component " + i);
  assert.throws(() => M.surveyToModel(setup({ georef: null }), 1, 2, 3), /No project coordinate system/);
});
t("invalid setup throws with the problem named (NaN, Infinity, scale 0)", () => {
  assert.throws(() => M.inspectPoint(setup({ basePoint: { ...DEFAULT_BASE, easting: NaN } }), [0, 0, 0]), /basePoint\.easting/);
  assert.throws(() => M.inspectPoint(setup({ surveyPoint: { ...DEFAULT_SURVEY, surveyNorthing: Infinity } }), [0, 0, 0]), /surveyPoint\.surveyNorthing/);
  assert.throws(() => M.inspectPoint(setup({ georef: { ...MANHATTAN, scale: 0 } }), [0, 0, 0]), /scale/);
  assert.throws(() => M.inspectPoint(setup(), [0, NaN, 0]), /point/);
  assert.deepEqual(M.validateSetup(setup()), [], "a good setup validates clean");
});
t("formatPointReport shows all four frames with units and CRS names", () => {
  const report = M.formatPointReport(M.inspectPoint(setup(), [12.5, 3.2, -7.75]));
  for (const word of ["Model", "Project", "Survey", "World", "EPSG:32618", "WGS84"]) assert.ok(report.includes(word), "report missing " + word + "\n" + report);
  assert.ok(/585640/.test(report) && /-73\.985/.test(report), report);
});
t("base/survey persistence: export / import round-trips, normalises the angle, drops junk with a reason", () => {
  P.setProjectBasePoint({ easting: 10, northing: 20, elevation: 5, angleToNorth: 370 });
  P.setSurveyPoint({ surveyEasting: 1000, surveyNorthing: 2000, surveyElevation: 50 });
  const saved = P.exportBaseSurveyState();
  assert.equal(saved.basePoint.easting, 10);
  P.resetBaseSurveyState();
  assert.deepEqual(P.getProjectBasePoint(), DEFAULT_BASE);
  assert.deepEqual(P.importBaseSurveyState(saved), { restored: true });
  assert.equal(P.getProjectBasePoint().angleToNorth, 10, "370° normalises to 10°");
  assert.equal(P.getSurveyPoint().surveyEasting, 1000);
  const bad = P.importBaseSurveyState({ basePoint: { easting: NaN, northing: 0, elevation: 0, angleToNorth: 0 }, surveyPoint: DEFAULT_SURVEY });
  assert.equal(bad.restored, false);
  assert.ok(/easting/.test(bad.reason), bad.reason);
  assert.deepEqual(P.getProjectBasePoint(), DEFAULT_BASE, "invalid saved data resets instead of being trusted");
  assert.deepEqual(P.importBaseSurveyState(null), { restored: false });
  assert.deepEqual(P.getProjectBasePoint(), DEFAULT_BASE);
});
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
