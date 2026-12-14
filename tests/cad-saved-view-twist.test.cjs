/**
 * A saved view's twist turns the drawing the way the native app turns it.
 *
 * His DWG stores VIEWTWIST 41.45 and its corridor runs at 41.4 degrees in world
 * space. Applying the stored sign made the drawing 82.8 degrees on screen -
 * near vertical - while his own viewer shows the corridor horizontal. The twist
 * is the rotation of the view, so the drawing turns the other way by that angle.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "sv-twist-"));
execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { cwd: root, stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const M = require(find(out, "viewer-math.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

const TWIST = 41.44875228950279;
const bbox = { minX: 605937, minY: 807121, maxX: 613862, maxY: 812759 };

t("the saved twist is applied with the sign the native app uses", () => {
  const v = M.savedViewToView({ cx: 609900, cy: 809900, height: 1472.23, twist: TWIST }, bbox, 1230, 633, true);
  assert.ok(v, "the view must be accepted");
  assert.ok(Math.abs((v.rot ?? 0) + TWIST) < 1e-9, `rot must be -twist, got ${v.rot}`);
});

t("a corridor drawn at the twist angle comes out horizontal on screen", () => {
  const v = M.savedViewToView({ cx: 609900, cy: 809900, height: 1472.23, twist: TWIST }, bbox, 1230, 633, true);
  const a = (TWIST * Math.PI) / 180;
  const p1 = M.worldToScreen(v, 609900, 809900);
  const p2 = M.worldToScreen(v, 609900 + 500 * Math.cos(a), 809900 + 500 * Math.sin(a));
  const dy = Math.abs(p2.y - p1.y), dx = Math.abs(p2.x - p1.x);
  assert.ok(dy < dx * 0.02, `the corridor must be horizontal: dx=${dx.toFixed(2)} dy=${dy.toFixed(2)}`);
});

t("without a twist nothing rotates", () => {
  const v = M.savedViewToView({ cx: 609900, cy: 809900, height: 1472.23 }, bbox, 1230, 633, true);
  assert.strictEqual(v.rot, undefined, "no twist means no rotation");
});

console.log(`\ncad-saved-view-twist: ${pass} passed, ${fail} failed`);
