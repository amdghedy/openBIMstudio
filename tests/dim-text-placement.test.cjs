// DIMTEDIT Left/Centre/Right and the clearance of rotated text.
//
// Two defects were found on the served build: L/C/R only re-justified the text
// where it already sat (and moved it the wrong way), and a rotated text
// (DIMEDIT R) had the dimension line running through its glyphs. The geometry
// that fixes both is a pure function, so it is checked here: the anchor lands
// at the line's left end, middle or right end, and the box of a rotated text
// stays on one side of the line.
const fs = require("fs"), assert = require("assert"), path = require("path"), os = require("os");
const { execSync } = require("child_process");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const root = path.resolve(__dirname, "..");
// dimension-system imports its neighbours, so it is compiled once into a temp
// dir inside the repo (where the repo's node_modules resolve) and required.
const out = fs.mkdtempSync(path.join(root, ".dimplace-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
execSync(`npx tsc src/modules/cad-viewer/dimension-system.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "pipe", cwd: root });
const findOut = (dir, name) => {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { const r = findOut(p, name); if (r) return r; } else if (f.name === name) return p;
  }
  return null;
};
const D = require(findOut(out, "dimension-system.js"));

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const H = 2.5; // DIMTXT
const line = { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } };
const natural = { x: 100, y: 2 }; // the builder's midpoint, one gap above the line
const base = { lineA: line.a, lineB: line.b, natural, textHeight: H, value: "100", lineAngleDeg: 0 };

t("Left puts the text at the left end of the dimension line", () => {
  const r = D.dimTextPlacement({ ...base, align: "left" });
  assert.ok(near(r.position.x, 0), `x should be the left end, got ${r.position.x}`);
  assert.ok(r.position.y > 0, "and it stays on the text's side of the line");
});

t("Right puts the text at the right end", () => {
  const r = D.dimTextPlacement({ ...base, align: "right" });
  assert.ok(near(r.position.x, 200), `x should be the right end, got ${r.position.x}`);
  assert.ok(r.position.y > 0);
});

t("Centre puts the text at the middle of the line", () => {
  const r = D.dimTextPlacement({ ...base, align: "center" });
  assert.ok(near(r.position.x, 100), `x should be the middle, got ${r.position.x}`);
  assert.ok(r.position.y > 0);
});

t("left and right follow the text's reading direction, not the screen", () => {
  // A vertical dimension reads upwards, so its left end is the lower one.
  const r = D.dimTextPlacement({
    lineA: { x: 0, y: 0 }, lineB: { x: 0, y: 200 }, natural: { x: 2, y: 100 },
    textHeight: H, value: "200", lineAngleDeg: 90, align: "left",
  });
  assert.ok(near(r.position.y, 0, 1e-6), `the left end of an upward-reading line is its lower end, got y=${r.position.y}`);
  assert.ok(r.position.x > 0, "and the text sits beside the line");
});

t("a rotated text clears the line instead of straddling it", () => {
  const value = "2x100";
  const angle = 30;
  const r = D.dimTextPlacement({ ...base, value, angleDeg: angle, align: "center" });
  const width = value.length * H * 0.62;
  const need = (width / 2) * Math.abs(Math.sin((angle * Math.PI) / 180)) + (H / 2) * Math.abs(Math.cos((angle * Math.PI) / 180));
  assert.ok(r.position.y > need, `the text must sit more than ${need.toFixed(3)} off the line, got ${r.position.y.toFixed(3)}`);
  assert.ok(r.position.y > natural.y, "and further off than the unrotated text sat");
});

t("an upright text keeps the gap the builder chose", () => {
  const r = D.dimTextPlacement({ ...base, align: "center" });
  assert.ok(near(r.position.y, natural.y, 1e-6), `an unrotated override must not move the text off its natural gap, got ${r.position.y}`);
});

t("a picked position is used as given", () => {
  const r = D.dimTextPlacement({ ...base, picked: { x: 40, y: -12 } });
  assert.deepStrictEqual(r.position, { x: 40, y: -12 });
});

t("the override pass places the text through this function", () => {
  const src = fs.readFileSync(path.join(root, "src/modules/cad-viewer/dimension-system.ts"), "utf8");
  const at = src.indexOf("function applyTextOverrides");
  const body = src.slice(at, src.indexOf("export function dimTextPlacement", at));
  assert.ok(/dimTextPlacement\(/.test(body), "applyTextOverrides must call it");
  assert.ok(/meta\?\.role === "dimline"/.test(body), "it must read the dimension line that was drawn");
  assert.ok(/if \(placed\) out\.position = placed\.position;/.test(body), "and use its answer");
});

fs.rmSync(out, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
