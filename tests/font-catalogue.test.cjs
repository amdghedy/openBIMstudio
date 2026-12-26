/**
 * A drawing's font name resolves to a shipped face, never to a browser default.
 *
 * His file names Arial, Arial_1 and Calibri_1; the viewer handed those straight
 * to CSS, so every browser without the face drew the notes in its own default
 * and the drawing stopped matching native CAD. Each shipped family is metrically
 * compatible with the face it stands in for, so the substitution keeps line
 * lengths, wrap points and word spacing.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const esbuild = require("esbuild");
const root = path.join(__dirname, "..");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

const out = path.join(os.tmpdir(), "font-catalogue-vm.cjs");
esbuild.buildSync({ entryPoints: [path.join(root, "src/modules/cad-viewer/font-catalogue.ts")], bundle: true, platform: "node", format: "cjs", outfile: out, logLevel: "error" });
const F = require(out);

t("Arial resolves to Arimo, its metric clone", () => {
  const s = F.substitutionFor("Arial");
  assert.ok(s, "Arial must resolve");
  assert.strictEqual(s.family.family, "Arimo");
  assert.strictEqual(s.metricCompatible, "Arial");
  assert.strictEqual(s.exact, false);
});

t("the drawing's own file names resolve too", () => {
  assert.strictEqual(F.substitutionFor("arial.ttf").family.family, "Arimo");
  assert.strictEqual(F.substitutionFor("calibri.ttf").family.family, "Carlito");
  assert.strictEqual(F.substitutionFor("Calibri_1").family.family, "Carlito");
  assert.strictEqual(F.substitutionFor("times.ttf").family.family, "Tinos");
  assert.strictEqual(F.substitutionFor("consola.ttf").family.family, "Cousine");
});

t("stroke fonts keep their own path", () => {
  assert.strictEqual(F.substitutionFor("simplex.shx"), undefined);
  assert.strictEqual(F.substitutionFor("txt.shx"), undefined);
});

t("the stack puts the shipped face first and keeps the original name", () => {
  assert.strictEqual(F.fontStackFor("Arial"), '"Arimo", "Arial", sans-serif');
  assert.strictEqual(F.fontStackFor("Calibri", "serif"), '"Carlito", "Calibri", serif');
  assert.strictEqual(F.fontStackFor("simplex.shx"), "sans-serif");
});

t("the substitution reads as a sentence for the panel", () => {
  assert.strictEqual(F.substitutionLabel("Calibri"), "Calibri draws as Carlito (same metrics)");
  assert.strictEqual(F.substitutionLabel("Arimo"), "Arimo (shipped)");
});

t("every core family has files on disk and a licence", () => {
  const m = F.FONT_MANIFEST;
  assert.deepStrictEqual(m.core.slice().sort(), ["Arimo", "Carlito", "Cousine", "Tinos"]);
  assert.strictEqual(m.families.length, 9);
  let faces = 0;
  for (const fam of m.families) {
    for (const f of fam.faces) {
      faces++;
      const p = path.join(root, "public", "fonts", f.file);
      assert.ok(fs.existsSync(p), "missing font file " + f.file);
      assert.ok(fs.statSync(p).size > 1000, "suspiciously small " + f.file);
    }
    const lic = path.join(root, "public", "fonts", fam.licenceFile);
    assert.ok(fs.existsSync(lic), "missing licence " + fam.licenceFile);
    assert.ok(fs.statSync(lic).size > 1000, "licence text looks empty for " + fam.family);
  }
  assert.strictEqual(faces, 25);
});

t("the @font-face rules point at the shipped files", () => {
  const rules = F.faceRules(F.FONT_MANIFEST.families[0]);
  assert.ok(rules.includes('font-family:"Arimo"'));
  assert.ok(rules.includes('url("/fonts/core/arimo-400.woff2") format("woff2")'));
  assert.ok(rules.includes("font-display:swap"));
});

t("the on-demand tier is not in the core set", () => {
  const byTier = (tier) => F.FONT_MANIFEST.families.filter((f) => f.tier === tier).map((f) => f.family).sort();
  assert.deepStrictEqual(byTier("core"), ["Arimo", "Carlito", "Cousine", "Tinos"]);
  assert.deepStrictEqual(byTier("on-demand"), ["Caladea", "Gelasio", "Noto Sans", "Open Sans", "Questrial"]);
});

t("every face his file names resolves to a shipped family", () => {
  for (const name of ["Arial", "Arial_1", "Arial_2", "Calibri", "Calibri_1", "calibri.ttf", "arial.ttf", "times.ttf", "Times New Roman"]) {
    const s = F.substitutionFor(name);
    assert.ok(s, name + " must resolve to a shipped family, not a browser default");
  }
});

t("the preview line uses the shipped face too", () => {
  const css = F.previewFontCss("Calibri", 16);
  assert.ok(css.startsWith('16px "Carlito", "Calibri"'), css);
  assert.ok(F.previewFontCss("Calibri", 16, true, true).startsWith('italic bold 16px "Carlito"'));
});

t("the names that used to fall back now resolve, and say how close they are", () => {
  for (const name of ["Segoe UI", "Tahoma", "Verdana", "Trebuchet MS", "Century Gothic"]) assert.ok(F.substitutionFor(name), name + " must resolve");
  // honesty: a face that is only the closest one must not claim the metrics
  for (const name of ["Segoe UI", "Verdana", "Century Gothic"]) {
    const s = F.substitutionFor(name);
    assert.strictEqual(s.metricCompatible, undefined, name + " must not claim metric compatibility");
    assert.ok(s.family.closestTo.includes(name), name + " must be listed as a closest-face name");
    assert.ok(F.substitutionLabel(name).includes("closest face"), name + " label must say closest face");
  }
  assert.strictEqual(F.substitutionLabel("Calibri"), "Calibri draws as Carlito (same metrics)");
});

console.log(`${pass} passed, ${fail} failed`);
