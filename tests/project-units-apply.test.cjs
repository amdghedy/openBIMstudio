/**
 * The Project units dialog choice must change what the app displays.
 * Compiles the real src/core/units.ts and runs applyProjectUnitFamily (real behaviour), then checks the dialog calls it
 * (source-pattern assertion, labelled as such).
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-units-"));
execSync(
  `npx tsc src/core/units.ts --outDir ${out} --module commonjs --target es2020 --lib es2020,dom --skipLibCheck --ignoreDeprecations 5.0 --noCheck --rootDir src`,
  { cwd: root, stdio: "pipe" },
);
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"));
global.localStorage = { _m: new Map(), getItem(k) { return this._m.has(k) ? this._m.get(k) : null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); } };
global.window = { addEventListener() {}, dispatchEvent() {} };
global.document = { documentElement: { lang: "en", dir: "ltr", setAttribute() {} } };
const { units, applyProjectUnitFamily } = require(path.join(out, "core/units.js"));
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
t("metric default shows metres", () => { units.setSystem("metric-m"); assert.match(units.formatLength(56.753), /m$/); });
t("imperial choice switches readouts to feet and inches", () => {
  applyProjectUnitFamily("imperial");
  assert.strictEqual(units.getConfig().length, "ft-in");
  const s = units.formatLength(3);
  assert.ok(!/\bm$/.test(s) && !/mm$/.test(s), `3 m should not read in metric: ${s}`);
  assert.match(s, /9/, `3 m is 9 ft 10 in: ${s}`);
});
t("metric choice returns to metres", () => { applyProjectUnitFamily("metric"); assert.strictEqual(units.getConfig().length, "m"); });
t("metric-cm region is not reset by saving a metric project", () => { units.setSystem("metric-cm"); applyProjectUnitFamily("metric"); assert.strictEqual(units.getConfig().length, "cm"); });
t("already-imperial display is left alone", () => { units.setSystem("imperial-in"); applyProjectUnitFamily("imperial"); assert.strictEqual(units.getConfig().length, "in"); });
t("source-pattern: the dialog applies the choice on save", () => {
  const s = fs.readFileSync(path.join(root, "src/features/project-info.ts"), "utf8");
  assert.match(s, /applyProjectUnitFamily\(selectValue\("obs-meta-units"\) === "imperial" \? "imperial" : "metric"\);\s*void saveProject\(\)/);
});
console.log(`project-units-apply: ${n} passed`);
