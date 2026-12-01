// CRS reprojection for imported GIS files: a file whose CRS differs from
// the project's map CRS is reprojected into the project CRS (via lon/lat)
// before placement in toModel (gis-core.ts), using the pure-TS maths in
// crs.ts. Same CRS is a no-op, a unit-only difference is a unit conversion,
// and an unknown or unsupported CRS keeps the old place-as-if behaviour
// with a plain-language warning. Follows the repo test pattern: compile
// the listed TS files with npx tsc to a temp dir, require, assert, print
// PASS/FAIL, exit non-zero on failure.
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "giscr-"));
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
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m || ""} ${a} vs ${b} (tol ${tol})`);
const must = (w) => { const c = C.parseCrs(w); assert.ok(C.isCrs(c), JSON.stringify(c)); return c; };

const UTM18 = 'PROJCS["WGS_1984_UTM_Zone_18N",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-75.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
const UTM18_WKT2 = 'PROJCRS["WGS 84 / UTM zone 18N",BASEGEOGCRS["WGS 84",DATUM["World Geodetic System 1984",ELLIPSOID["WGS 84",6378137,298.257223563,LENGTHUNIT["metre",1]]],ANGLEUNIT["degree",0.0174532925199433]],CONVERSION["UTM zone 18N",METHOD["Transverse Mercator",ID["EPSG",9807]],PARAMETER["Latitude of natural origin",0,ANGLEUNIT["degree",0.0174532925199433]],PARAMETER["Longitude of natural origin",-75,ANGLEUNIT["degree",0.0174532925199433]],PARAMETER["Scale factor at natural origin",0.9996,SCALEUNIT["unity",1]],PARAMETER["False easting",500000,LENGTHUNIT["metre",1]],PARAMETER["False northing",0,LENGTHUNIT["metre",1]]],CS[Cartesian,2],AXIS["(E)",east,ORDER[1]],AXIS["(N)",north,ORDER[2]],LENGTHUNIT["metre",1]]';
const UTM36 = UTM18.replace(/Zone_18N/g, "Zone_36N").replace("-75.0", "33.0");
const UTM18_FEET = UTM18.replace('UNIT["Meter",1.0]', 'UNIT["Foot_US",0.3048006096012192]');
const NYLI = 'PROJCS["NAD_1983_StatePlane_New_York_Long_Island_FIPS_3104_Feet",GEOGCS["GCS_North_American_1983",DATUM["D_North_American_1983",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Lambert_Conformal_Conic"],PARAMETER["False_Easting",984250.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-74.0],PARAMETER["Standard_Parallel_1",40.66666666666666],PARAMETER["Standard_Parallel_2",41.03333333333333],PARAMETER["Latitude_Of_Origin",40.16666666666666],UNIT["Foot_US",0.3048006096012192]]';
const ALBERS = 'PROJCS["USA_Contiguous_Albers_Equal_Area_Conic",GEOGCS["GCS_North_American_1927",DATUM["D_North_American_1927",SPHEROID["Clarke_1866",6378206.4,294.9786982]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Albers"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-96.0],PARAMETER["Standard_Parallel_1",29.5],PARAMETER["Standard_Parallel_2",45.5],PARAMETER["Latitude_Of_Origin",37.5],UNIT["Meter",1.0]]';
const GEO_WGS84 = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const DEFAULT_BASE = { easting: 0, northing: 0, elevation: 0, angleToNorth: 0 };
const DEFAULT_SURVEY = { surveyEasting: 0, surveyNorthing: 0, surveyElevation: 0 };
const setup = (over = {}) => ({
  georef: { crsName: "EPSG:32618", unit: "metre", eastings: 585628.1, northings: 4511322.4, orthogonalHeight: 0 },
  basePoint: { ...DEFAULT_BASE }, surveyPoint: { ...DEFAULT_SURVEY }, trueNorthAngleDeg: 0, ...over,
});
const pointLayer = (pts, name = "p") => ({ name, warnings: [], features: [{ kind: "point", parts: [pts], props: {} }] });

/* ── pure reprojection maths ── */

t("reprojectPoint: UTM zone 36N to UTM zone 35N matches an independent projection", () => {
  const from = must(UTM36), to = must(UTM18.replace(/Zone_18N/g, "Zone_35N").replace("-75.0", "27.0"));
  const lon = 35.0, lat = 31.9;
  const src = C.project(from, lon, lat);
  const got = C.reprojectPoint(from, to, src.x, src.y);
  const want = C.project(to, lon, lat);
  near(got.x, want.x, 0.01, "E in zone 35"); near(got.y, want.y, 0.01, "N in zone 35");
  // Round trip back through the same pair lands where it started.
  const back = C.reprojectPoint(to, from, got.x, got.y);
  near(back.x, src.x, 0.01, "round-trip E"); near(back.y, src.y, 0.01, "round-trip N");
});

t("reprojectPoint: projected to geographic and back, and State Plane LCC to UTM", () => {
  const utm = must(UTM18), geo = C.geographicCrs();
  const p = C.project(utm, -73.9857, 40.7484);
  const ll = C.reprojectPoint(utm, geo, p.x, p.y);
  near(ll.x, -73.9857, 1e-9, "lon"); near(ll.y, 40.7484, 1e-9, "lat");
  const back = C.reprojectPoint(geo, utm, ll.x, ll.y);
  near(back.x, p.x, 0.01, "back E"); near(back.y, p.y, 0.01, "back N");
  // State Plane Long Island (feet) to UTM 18N (metres), checked against the
  // independent unproject-then-project chain.
  const nyli = must(NYLI);
  const sp = C.project(nyli, -73.9857, 40.7484);
  const got = C.reprojectPoint(nyli, utm, sp.x, sp.y);
  const want = C.project(utm, -73.9857, 40.7484);
  near(got.x, want.x, 0.01, "LCC->UTM E"); near(got.y, want.y, 0.01, "LCC->UTM N");
});

t("reprojectPoint: unsupported projections throw instead of placing wrong", () => {
  const utm = must(UTM18), alb = must(ALBERS);
  assert.throws(() => C.reprojectPoint(alb, utm, 100, 100), /not implemented/);
  assert.throws(() => C.reprojectPoint(utm, alb, 500000, 4000000), /not implemented/);
  assert.throws(() => C.reprojectPoint(utm, utm, NaN, 0), /not finite/);
});

t("crsEqual / sameProjection: WKT1 equals WKT2, zones differ, feet differ only by unit", () => {
  const a = must(UTM18), b = must(UTM18_WKT2), c = must(UTM36), d = must(UTM18_FEET);
  assert.ok(C.crsEqual(a, b), "WKT1 and WKT2 of the same zone are equal");
  assert.ok(!C.crsEqual(a, c), "different zones are not equal");
  assert.ok(!C.crsEqual(a, d), "metre and feet versions are not equal as CRSs");
  assert.ok(C.sameProjection(a, d), "metre and feet versions are the same projection");
  assert.ok(!C.sameProjection(a, c), "different zones are not the same projection");
  assert.ok(C.crsEqual(C.geographicCrs(), must(GEO_WGS84)), "geographic WGS84 equals the parsed .prj");
});

/* ── project CRS resolution ── */

t("resolveProjectCrs: EPSG codes, WKT and the no-CRS case", () => {
  const u = M.resolveProjectCrs(setup());
  assert.ok(u.crs && u.crs.kind === "projected" && /UTM zone 18/.test(u.crs.name), u.crsName);
  const g = M.resolveProjectCrs(setup({ georef: { crsName: "EPSG:4326", unit: "metre", eastings: 0, northings: 0, orthogonalHeight: 0 } }));
  assert.ok(g.crs && g.crs.kind === "geographic", "EPSG:4326 resolves to a geographic CRS");
  const w = M.resolveProjectCrs(setup({ georef: null, crsWkt: NYLI }));
  assert.ok(w.crs && w.crs.projection === "lcc" && w.source === "supplied WKT", "WKT takes precedence over the georeference");
  const n = M.resolveProjectCrs(setup({ georef: null }));
  assert.equal(n.crs, null);
  assert.ok(/No usable CRS/.test(n.error || ""), n.error);
  const bad = M.resolveProjectCrs(setup({ georef: null, crsWkt: ALBERS }));
  assert.equal(bad.crs, null);
  assert.ok(/not implemented/.test(bad.error || ""), bad.error);
});

/* ── placement through toModel ── */

t("same CRS is a no-op: UTM 18 file against a UTM 18 project, note says so", () => {
  const r = G.placeLayerOrLocal(pointLayer([[585728.1, 4511322.4]]), setup(), UTM18);
  assert.equal(r.placed, true, r.note);
  assert.ok(/No reprojection was needed/.test(r.note) && /matches the project CRS/.test(r.note), r.note);
  const p = r.local.features[0].parts[0][0];
  near(p[0], 100, 1e-6, "x"); near(p[1], 0, 1e-6, "z");
});

t("unit-only difference is a unit conversion, not a round trip", () => {
  const FT = 0.3048006096012192;
  const r = G.placeLayerOrLocal(pointLayer([[585728.1 / FT, 4511322.4 / FT]]), setup(), UTM18_FEET);
  assert.equal(r.placed, true, r.note);
  assert.ok(/same projection/.test(r.note) && /only its unit/.test(r.note), r.note);
  const p = r.local.features[0].parts[0][0];
  near(p[0], 100, 1e-6, "feet E -> model x 100"); near(p[1], 0, 1e-6, "feet N -> model z 0");
});

t("UTM zone 36N file against a UTM zone 35N project lands on the zone 35 grid", () => {
  const s = setup({ georef: { crsName: "EPSG:32635", unit: "metre", eastings: 0, northings: 0, orthogonalHeight: 0 } });
  const lon = 35.0, lat = 31.9;
  const src = C.project(must(UTM36), lon, lat);
  const r = G.placeLayerOrLocal(pointLayer([[src.x, src.y]]), s, UTM36);
  assert.equal(r.placed, true, r.note);
  assert.ok(/Reprojected from/.test(r.note) && /Zone_36N/.test(r.note) && /zone 35N/.test(r.note), r.note);
  const target = M.resolveProjectCrs(s).crs;
  const want = C.project(target, lon, lat);
  const p = r.local.features[0].parts[0][0];
  near(p[0], want.x, 0.05, "E in zone 35"); near(p[1], want.y, 0.05, "N in zone 35");
});

t("projected file against a geographic project (EPSG:4326) lands on lon/lat", () => {
  const s = setup({ georef: { crsName: "EPSG:4326", unit: "metre", eastings: 0, northings: 0, orthogonalHeight: 0 } });
  const p = C.project(must(UTM18), -73.9857, 40.7484);
  const r = G.placeLayerOrLocal(pointLayer([[p.x, p.y]]), s, UTM18);
  assert.equal(r.placed, true, r.note);
  assert.ok(/Reprojected from/.test(r.note) && /4326|WGS 84/.test(r.note), r.note);
  const got = r.local.features[0].parts[0][0];
  near(got[0], -73.9857, 1e-6, "model x is the longitude"); near(got[1], 40.7484, 1e-6, "model z is the latitude");
});

t("lon/lat file against a projected project is reprojected into the project grid", () => {
  const originWorld = M.inspectPoint(setup(), [0, 0, 0]).world;
  assert.ok(originWorld, "origin has a world position");
  const r = G.placeLayerOrLocal(pointLayer([[originWorld.lon, originWorld.lat]]), setup());
  assert.equal(r.placed, true, r.note);
  assert.ok(/Reprojected from WGS 84 to WGS 84 \/ UTM zone 18N/.test(r.note), r.note);
  const p = r.local.features[0].parts[0][0];
  near(p[0], 0, 0.05, "origin lon/lat -> model x"); near(p[1], 0, 0.05, "origin lon/lat -> model z");
});

t("State Plane target: a UTM file reprojects into a State Plane (LCC, feet) project", () => {
  const s = setup({
    georef: { crsName: "NAD83 / State Plane NY Long Island", unit: "ussurveyfoot", eastings: 0, northings: 0, orthogonalHeight: 0 },
    crsWkt: NYLI,
  });
  const p = C.project(must(UTM18), -73.9857, 40.7484);
  const r = G.placeLayerOrLocal(pointLayer([[p.x, p.y]]), s, UTM18);
  assert.equal(r.placed, true, r.note);
  assert.ok(/Reprojected from/.test(r.note) && /Long_Island/.test(r.note), r.note);
  const want = C.project(must(NYLI), -73.9857, 40.7484);
  const got = r.local.features[0].parts[0][0];
  near(got[0], want.x, 0.05, "E in State Plane feet"); near(got[1], want.y, 0.05, "N in State Plane feet");
});

t("unsupported file CRS: placed as before, but the message says it could not be reprojected", () => {
  const r = G.placeLayerOrLocal(pointLayer([[500000, 4000000]]), setup(), ALBERS);
  assert.equal(r.placed, true, "unsupported CRS still places (old behaviour)");
  assert.ok(/Could not be reprojected/.test(r.note) && /Albers/.test(r.note), r.note);
  assert.ok(/may be in the wrong spot/.test(r.note), r.note);
  assert.ok(r.local.warnings.some((w) => /Could not be reprojected/.test(w)), "warning reaches the user too");
});

t("unknown project CRS: no reprojection attempted, file assumed to be in the project CRS", () => {
  const s = setup({ georef: { crsName: "Some Local Grid", unit: "metre", eastings: 585628.1, northings: 4511322.4, orthogonalHeight: 0 } });
  const r = G.placeLayerOrLocal(pointLayer([[585728.1, 4511322.4]]), s, UTM18);
  assert.equal(r.placed, true, r.note);
  assert.ok(/No reprojection was attempted/.test(r.note) && /could not be determined/.test(r.note), r.note);
  const p = r.local.features[0].parts[0][0];
  near(p[0], 100, 1e-6, "placed as if in the project CRS"); near(p[1], 0, 1e-6, "z");
});

t("unknown file CRS (projected, no .prj): no reprojection attempted", () => {
  const r = G.placeLayerOrLocal(pointLayer([[585728.1, 4511322.4]]), setup());
  assert.equal(r.placed, true, r.note);
  assert.ok(/No reprojection was attempted/.test(r.note) && /file CRS is unknown/.test(r.note), r.note);
  const p = r.local.features[0].parts[0][0];
  near(p[0], 100, 1e-6, "placed as if in the project CRS");
});

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
