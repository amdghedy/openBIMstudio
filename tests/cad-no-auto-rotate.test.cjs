/**
 * A drawing opens exactly as it is stored — no automatic rotation.
 *
 * The CAD viewer used to rotate on open in three places: it rewrote the world
 * geometry to the principal axis of the LINE/polyline samples (and the layouts
 * with it), it set the view's upright rotation on a first open, and it
 * recomputed that rotation again on every layout switch. A sheet drawn at an
 * angle therefore came up turned, with no command having asked for it, and a
 * DWG could even be modified on open.
 *
 * Rotation is an explicit command now: PLAN straightens the drawing, and the
 * view commands turn the view. This test pins that: estimatePrincipalAngle may
 * only be called from the PLAN command, and none of the open or layout-switch
 * paths may set an upright rotation.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
const math = fs.readFileSync(path.join(root, "src/modules/cad-viewer/viewer-math.ts"), "utf8");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

/** The body of one top-level function, from its signature to the next one. */
function fnBody(name) {
  const i = src.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `function ${name} not found`);
  const next = src.indexOf("\n  function ", i + 10);
  return src.slice(i, next > 0 ? next : src.length);
}

t("the estimator is still there for the explicit command", () => {
  assert.match(math, /export function estimatePrincipalAngle/);
});

t("only the PLAN command estimates a principal angle", () => {
  const calls = src.split("\n").filter((l) => l.includes("estimatePrincipalAngle(") && !l.trim().startsWith("*"));
  assert.strictEqual(calls.length, 1, `expected 1 call site, found ${calls.length}:\n${calls.join("\n")}`);
  const plan = fnBody("straightenDrawing");
  assert.match(plan, /estimatePrincipalAngle\(/, "the remaining call must be the PLAN straighten");
});

t("opening a drawing does not rotate the world geometry", () => {
  assert.ok(!/Straightened drawing/.test(src), "the open path still straightens the drawing");
  // rotateEnt is still used by explicit rotate commands, but no open path may
  // map the whole model through it.
  assert.ok(!/modelEnts = modelEnts\.map\(\(e\) => X\.rotateEnt/.test(src),
    "an open path still rewrites the model geometry");
});

t("opening a drawing does not set an upright rotation", () => {
  assert.ok(!/View upright/.test(src), "the open path still uprights the view");
  const openIdx = src.indexOf("Frame the drawing.");
  assert.ok(openIdx > 0, "the first-open branch is gone; check this test still points at real code");
  const branch = src.slice(openIdx, openIdx + 900);
  assert.match(branch, /uprightRot = 0;/, "the first-open branch must leave the view unturned");
  assert.ok(!/uprightRot = ang/.test(branch), "the first-open branch still applies an estimated angle");
  // The only rotation the open applies is the file's own saved twist, never an
  // estimated uprighting angle. It is computed once for the whole open path
  // (the stored-view branch, the kept-zoom guard and the fit all use it), so the
  // assertion is on the open path rather than inside the fit branch.
  assert.match(src, /const fitTwist = ucsActive && doc\.savedView\?\.twist/,
    "the open may only apply the file's own saved rotation");
  assert.strictEqual((src.match(/const fitTwist = /g) ?? []).length, 1,
    "the open computes the saved rotation once, so every branch turns the same way");
  assert.ok(!/uprightRot = M\.estimatePrincipalAngle/.test(src), "the open never uprights by an estimated angle");
});

t("switching layout does not recompute an upright rotation", () => {
  const i = src.indexOf("A layout opens as drawn");
  assert.ok(i > 0, "the layout-switch comment is gone; check this test still points at real code");
  const branch = src.slice(i, i + 300);
  assert.match(branch, /uprightRot = 0;/);
  assert.ok(!/estimatePrincipalAngle/.test(branch), "the layout switch still estimates an angle");
});

console.log(`\n${pass} passed, ${fail} failed`);
