/*
 * OSNAP takes AutoCAD's mode list on the command line: "OSNAP END,MID,CEN"
 * sets those snaps, NONE clears them, ALL turns them all on, and an unknown
 * name is reported instead of silently dropped. The bare form keeps the
 * historical on/off toggle.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "osnap-"));
execSync(
  `npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --moduleResolution node${process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : ""}`,
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; }
    else if (f.name === n) return p;
  }
};
const M = require(find(out, "viewer-math.js"));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("AutoCAD's short names set the matching modes", () => {
  assert.deepStrictEqual(M.parseSnapModeList("END,MID,CEN"), ["endpoint", "midpoint", "center"]);
});

t("spaces and semicolons separate the list too", () => {
  assert.deepStrictEqual(M.parseSnapModeList("end mid; qua"), ["endpoint", "midpoint", "quadrant"]);
});

t("long names work, and repeats collapse", () => {
  assert.deepStrictEqual(M.parseSnapModeList("ENDPOINT,end,Endpoint"), ["endpoint"]);
});

t("every AutoCAD name maps to a mode this editor has", () => {
  for (const n of ["END", "MID", "CEN", "NOD", "QUA", "INT", "EXT", "INS", "PER", "TAN", "NEA", "APP", "PAR", "GCEN"]) {
    const r = M.parseSnapModeList(n);
    assert.ok(r && r.length === 1 && M.ALL_SNAPS.includes(r[0]), `${n} did not map to a snap mode`);
  }
});

t("NONE clears the set and ALL turns every mode on", () => {
  assert.deepStrictEqual(M.parseSnapModeList("NONE"), []);
  assert.deepStrictEqual(M.parseSnapModeList("ALL"), M.ALL_SNAPS);
});

t("an unknown name is rejected rather than dropped", () => {
  assert.strictEqual(M.parseSnapModeList("END,BOGUS"), null);
  assert.strictEqual(M.parseSnapModeList(""), null);
});

t("the OSNAP command uses the parser and keeps the bare toggle", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/const modes = M\.parseSnapModeList\(arg\);/.test(cad), "OSNAP does not parse a mode list");
  assert.ok(/snapOn = argUp === "ON" \? true : argUp === "OFF" \? false : !snapOn;/.test(cad),
    "OSNAP lost its on/off toggle");
  assert.ok(/is not a snap mode — use END, MID, CEN/.test(cad), "an unknown mode is not reported");
  assert.ok(/if \(arg === "\?" \|\| argUp === "MODES"\)/.test(cad), "OSNAP ? does not list the modes");
});

console.log(`cad-osnap-list: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
