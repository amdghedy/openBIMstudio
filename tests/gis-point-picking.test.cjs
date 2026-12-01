// GIS point picking: a click in the 3D view becomes a model point for the
// point inspector. Covers the pure picking geometry in point-picking.ts
// (ray ↔ ground plane y = 0, client → NDC, geometry-first resolution)
// and the end-to-end flow of a picked ground-plane point through
// inspectPoint. The live raycast (OBC Raycasters) and the click listener
// live in point-pick-mode.ts and are not exercised here — they need a
// running viewport; this file pins the maths they depend on.
// Follows the repo test pattern: compile the listed TS files with npx tsc
// to a temp dir, require, assert, print PASS/FAIL, exit non-zero on failure.
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "gispick-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* linked */ }
const FILES = "src/modules/gis/point-picking.ts src/modules/gis/point-coordinate-system.ts src/modules/gis/crs.ts src/modules/export/ifc-georef.ts src/modules/project-base-point/types.ts src/modules/north/north.ts src/core/safeLoad.ts";
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
const run = (strict) => execSync(`npx tsc ${FILES} --outDir ${out} --module commonjs --target es2020 --moduleResolution node --esModuleInterop --skipLibCheck${strict ? " --strict" : ""}${flag}`, { stdio: "pipe", cwd: root });
try { run(true); } catch { run(false); }
const find = (n) => { const w = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (f.name === "node_modules") continue; const r = w(p); if (r) return r; } else if (f.name === n) return p; } }; return w(out); };
const P = require(find("point-picking.js"));
const M = require(find("point-coordinate-system.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m || ""} ${a} vs ${b} (tol ${tol})`);
const nearPt = (p, q, tol) => { assert.equal(p.length, 3); near(p[0], q[0], tol, "x"); near(p[1], q[1], tol, "y"); near(p[2], q[2], tol, "z"); };

const MANHATTAN = { crsName: "EPSG:32618", unit: "metre", eastings: 585628.1, northings: 4511322.4, orthogonalHeight: 0 };
const setup = (over = {}) => ({
  georef: MANHATTAN,
  basePoint: { easting: 0, northing: 0, elevation: 0, angleToNorth: 0 },
  surveyPoint: { surveyEasting: 0, surveyNorthing: 0, surveyElevation: 0 },
  trueNorthAngleDeg: 0, ...over,
});

/* ── ray ↔ ground plane ── */

t("ray straight down hits the plane under the ray origin", () => {
  nearPt(P.rayGroundPlaneY0([10, 5, -20], [0, -1, 0]), [10, 0, -20], 1e-9);
});

t("ray diagonal: direction need not be normalised", () => {
  // t = -5 / -2 = 2.5 → x = 10 + 2*2.5 = 15, z = 20 + 1*2.5 = 22.5
  nearPt(P.rayGroundPlaneY0([10, 5, 20], [2, -2, 1]), [15, 0, 22.5], 1e-9);
});

t("ray parallel to the plane never meets it", () => {
  assert.equal(P.rayGroundPlaneY0([0, 5, 0], [1, 0, 0]), null);
  assert.equal(P.rayGroundPlaneY0([0, 5, 0], [0, 0, 1]), null);
});

t("ray pointing up from above the plane meets nothing", () => {
  assert.equal(P.rayGroundPlaneY0([0, 5, 0], [0, 1, 0]), null);
  assert.equal(P.rayGroundPlaneY0([0, 5, 0], [0.3, 0.5, 0]), null);
});

t("ray from below the plane pointing down meets nothing (t < 0)", () => {
  assert.equal(P.rayGroundPlaneY0([0, -5, 0], [0, -1, 0]), null);
});

t("ray from below the plane pointing up meets it", () => {
  nearPt(P.rayGroundPlaneY0([4, -2, 6], [0, 1, 0]), [4, 0, 6], 1e-9);
});

t("non-finite ray inputs give null, never NaN", () => {
  assert.equal(P.rayGroundPlaneY0([0, NaN, 0], [0, -1, 0]), null);
  assert.equal(P.rayGroundPlaneY0([0, 5, 0], [0, Infinity, 0]), null);
});

/* ── client → NDC ── */

t("client coords map to NDC: centre (0,0), top-left (-1,1), bottom-right (1,-1)", () => {
  const rect = { left: 100, top: 50, width: 800, height: 600 };
  const c = P.clientToNdc(500, 350, rect);
  near(c.x, 0, 1e-9, "centre x"); near(c.y, 0, 1e-9, "centre y");
  const tl = P.clientToNdc(100, 50, rect);
  near(tl.x, -1, 1e-9, "left"); near(tl.y, 1, 1e-9, "top");
  const br = P.clientToNdc(900, 650, rect);
  near(br.x, 1, 1e-9, "right"); near(br.y, -1, 1e-9, "bottom");
});

t("zero-size viewport gives null, not a bogus ray", () => {
  assert.equal(P.clientToNdc(0, 0, { left: 0, top: 0, width: 0, height: 600 }), null);
  assert.equal(P.clientToNdc(0, 0, { left: 0, top: 0, width: 800, height: 0 }), null);
});

/* ── resolution: geometry first, ground plane second, nothing third ── */

t("geometry hit wins over the ground-plane point", () => {
  const r = P.resolvePickedPoint([1, 2, 3], [4, 0, 5]);
  assert.deepEqual(r, { point: [1, 2, 3], source: "geometry" });
});

t("no geometry hit falls back to the ground-plane point", () => {
  const r = P.resolvePickedPoint(null, [4, 0, 5]);
  assert.deepEqual(r, { point: [4, 0, 5], source: "ground-plane" });
});

t("neither hit gives null — the mode stays armed", () => {
  assert.equal(P.resolvePickedPoint(null, null), null);
  assert.equal(P.resolvePickedPoint(undefined, undefined), null);
});

t("a non-finite geometry hit is ignored and the ground plane is used", () => {
  const r = P.resolvePickedPoint([1, NaN, 3], [4, 0, 5]);
  assert.deepEqual(r, { point: [4, 0, 5], source: "ground-plane" });
});

t("pick source labels say where the point came from", () => {
  assert.equal(P.describePickSource("geometry"), "picked on model geometry");
  assert.equal(P.describePickSource("ground-plane"), "picked on the ground plane (y = 0)");
});

/* ── end to end: a picked point flows through inspectPoint ── */

t("picked ground-plane point inspects in all four frames (Manhattan setup)", () => {
  const picked = P.resolvePickedPoint(null, P.rayGroundPlaneY0([100, 8, 50], [0, -1, 0]));
  assert.deepEqual(picked, { point: [100, 0, 50], source: "ground-plane" });
  const r = M.inspectPoint(setup(), picked.point);
  near(r.model.x, 100, 1e-9, "model x"); near(r.model.y, 0, 1e-9, "model y"); near(r.model.z, 50, 1e-9, "model z");
  near(r.survey.viaGeoref.easting, 585728.1, 1e-6, "survey E");
  near(r.survey.viaGeoref.northing, 4511372.4, 1e-6, "survey N");
  assert.ok(r.world && Math.abs(r.world.lon - -73.9844) < 0.01 && Math.abs(r.world.lat - 40.7488) < 0.01,
    `world lon/lat ${r.world && r.world.lon}, ${r.world && r.world.lat}`);
  assert.equal(r.status, "complete");
});

t("picked geometry point keeps its height through the survey route", () => {
  const picked = P.resolvePickedPoint([12.5, 3.2, -7.75], null);
  assert.equal(picked.source, "geometry");
  const r = M.inspectPoint(setup(), picked.point);
  near(r.survey.viaGeoref.elevation, 3.2, 1e-9, "survey H");
  near(r.model.y, 3.2, 1e-9, "model y");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
