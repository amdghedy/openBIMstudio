/**
 * VG graphic overrides: category line colour, surface colour and line weight.
 *
 * These three fields used to be stored by the VG dialog and the store, then
 * ignored by every renderer (they were listed as a known gap in
 * features/feature-maturity.ts). This suite pins the resolution, the pen
 * ladder, and the wiring that makes plan / section / elevation paint them.
 */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };
const tAsync = async (name, fn) => { try { await fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const OUT = fs.mkdtempSync(path.join(ROOT, ".vg-graphic-"));
// The scratch compile output must not outlive the run: a plain `git add -A`
// used to sweep these dumps into the index.
process.on("exit", () => { try { fs.rmSync(OUT, { recursive: true, force: true }); } catch { /* best effort */ } });
fs.writeFileSync(path.join(OUT, "package.json"), JSON.stringify({ type: "commonjs" }));
execSync(
  `npx tsc src/modules/view-templates/vg-apply.ts --outDir "${OUT}" --module commonjs --target es2020 --moduleResolution node --skipLibCheck`,
  { cwd: ROOT, stdio: "inherit" },
);

const baseVg = (over) => ({
  categoryOverrides: { Walls: over },
  filters: [],
  showAnnotations: true,
  showModel: true,
  detailLevel: "medium",
  modelDisplay: "hiddenLine",
});

(async () => {
  const found = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "vg-apply.js") found.push(p);
    }
  };
  walk(OUT);
  assert.ok(found.length === 1, `compiled vg-apply.js not found (found ${found.length})`);
  const V = require(found[0]);

  await tAsync("a category with no override resolves with no graphic override", async () => {
    const r = V.resolveElementVisibility({ id: "w1", type: "wall" }, baseVg({ visible: true, halftone: false, transparent: false }));
    assert.strictEqual(r.visible, true);
    assert.strictEqual(r.lineColor, undefined);
    assert.strictEqual(r.lineWeight, undefined);
    assert.strictEqual(r.surfaceColor, undefined);
  });

  await tAsync("category line colour, surface colour and weight come back on the result", async () => {
    const r = V.resolveElementVisibility({ id: "w1", type: "wall" }, baseVg({
      visible: true, halftone: false, transparent: false,
      lineColor: "#dc2626", surfaceColor: "#fee2e2", lineWeight: 7,
    }));
    assert.strictEqual(r.lineColor, "#dc2626");
    assert.strictEqual(r.surfaceColor, "#fee2e2");
    assert.strictEqual(r.lineWeight, 7);
  });

  await tAsync("a hidden category still reports invisible and carries no style", async () => {
    const r = V.resolveElementVisibility({ id: "w1", type: "wall" }, baseVg({
      visible: false, halftone: false, transparent: false, lineColor: "#dc2626",
    }));
    assert.strictEqual(r.visible, false);
    assert.strictEqual(r.lineColor, undefined);
  });

  t("lineWeightToPt maps the BIM pen ladder and clamps out-of-range weights", () => {
    assert.strictEqual(V.lineWeightToPt(null), null);
    assert.strictEqual(V.lineWeightToPt(undefined), null);
    assert.strictEqual(V.lineWeightToPt(1), 0.10);
    assert.strictEqual(V.lineWeightToPt(4), 0.25);
    assert.strictEqual(V.lineWeightToPt(16), 4.00);
    assert.strictEqual(V.lineWeightToPt(99), 4.00, "above the ladder clamps to the heaviest pen");
    assert.strictEqual(V.lineWeightToPt(0), 0.10, "below the ladder clamps to the hairline");
    for (let w = 1; w < 16; w++) {
      assert.ok(V.lineWeightToPt(w) < V.lineWeightToPt(w + 1), `pen ${w} must be lighter than ${w + 1}`);
    }
  });

  t("the plan generator stamps the override onto the element's own geometry", () => {
    const src = read("src/modules/drawings/plan-generator.ts");
    assert.ok(/opts\.visibility\?\.style\?\.\(owner, item\.subcategory/.test(src), "generator must ask for the part style");
    assert.ok(/stampRange\(segments, segBefore\)/.test(src), "segments carry the override");
    assert.ok(/stampRange\(arcs, arcBefore\)/.test(src), "arcs carry the override");
    assert.ok(/stampRange\(fills, fillBefore\)/.test(src), "fills carry the override");
  });

  t("the plan scene paints the override and halftone still wins", () => {
    const src = read("src/modules/views/generators/plan.ts");
    assert.ok(/style: \(el, subcategory\) =>/.test(src), "plan passes a style resolver");
    assert.ok(/seg\.cutLineColor \?\? seg\.lineColor/.test(src) && /lineWeightToPt\(isCut \? seg\.cutLineWeight \?\? seg\.lineWeight : seg\.lineWeight, def\.scale\)/.test(src), "segments are restyled");
    // Batch 4 Wave 3: surface colour still wins, over the material
    // background colour and the heuristic tint.
    assert.ok(/f\.surfaceColor \?\? f\.backgroundColor \?\? f\.color/.test(src), "fills take the surface colour");
    assert.ok(/seg\.halftone \? HALFTONE_STYLE/.test(src), "a halftoned element stays grey");
  });

  t("section and elevation restyle through the shared helper", () => {
    for (const f of ["src/modules/views/generators/section.ts", "src/modules/views/generators/elevation.ts"]) {
      const src = read(f);
      assert.ok(/restyleGeneratedEntities/.test(src), `${f} must apply the override`);
    }
    const helper = read("src/modules/views/generators/vg-resolve.ts");
    assert.ok(/export function applyGraphicOverride/.test(helper));
    assert.ok(/return list;/.test(helper), "no override means no copies");
  });

  t("the VG dialog exposes the three controls per category", () => {
    const src = read("src/modules/view-templates/vg-dialog.ts");
    assert.ok(/colourCell\("lineColor"/.test(src), "line colour control");
    assert.ok(/colourCell\("surfaceColor"/.test(src), "surface colour control");
    assert.ok(/class="vg-weight" data-field="lineWeight"/.test(src), "weight select");
    assert.ok(/setCategoryOverride\(cat, \{ \[field\]: null \} as any\)/.test(src), "a control clears back to the default");
  });

  console.log(`\nvg-graphic-overrides: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
