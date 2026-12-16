/**
 * VG filter "Emphasize" — the fourth action, and the only one that lifts a
 * matching element instead of hiding or dimming it.
 *
 * Run: npm run test:vg-emphasize
 */
const fs = require("fs");
const path = require("path");

const repo = path.join(__dirname, "..");
const outDir = path.join(repo, ".tmp-vg-emphasize-test");
let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}: ${err && err.message ? err.message : err}`);
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

(async () => {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const { rolldown } = require("rolldown");
  for (const entry of ["filter-edit", "vg-apply"]) {
    const bundle = await rolldown({ input: path.join(repo, "src/modules/view-templates", `${entry}.ts`), platform: "node" });
    await bundle.write({ format: "cjs", dir: outDir, entryFileNames: `${entry}.cjs` });
    await bundle.close();
  }
  const FE = require(path.join(outDir, "filter-edit.cjs"));
  const VG = require(path.join(outDir, "vg-apply.cjs"));

  const door = { id: "d1", type: "door", category: "Doors", properties: { Mark: "D-101" } };
  const rule = (patch) => ({ id: "r1", name: "Emphasize doors", category: "Doors", parameter: "Mark", operator: "exists", value: "", hide: false, enabled: true, ...patch });

  console.log("filter-edit (the action):");

  check("Emphasize is offered next to hide, halftone and transparent", () => {
    const ids = FE.FILTER_ACTIONS.map((a) => a.id);
    expect(ids.includes("emphasize"), `actions ${ids.join(",")}`);
    expect(ids.length === 4, `count ${ids.length}`);
    expect(FE.FILTER_ACTIONS.find((a) => a.id === "emphasize").label === "Emphasize", "label");
  });

  check("choosing Emphasize writes a heavier line and a highlight colour, and does not hide", () => {
    const r = FE.withFilterAction(rule({}), "emphasize");
    expect(r.hide === false, "must not hide");
    expect(r.override && r.override.lineWeight > 1, `lineWeight ${r.override && r.override.lineWeight}`);
    expect(typeof r.override.lineColor === "string" && r.override.lineColor.startsWith("#"), `lineColor ${r.override && r.override.lineColor}`);
    expect(FE.filterAction(r) === "emphasize", "round trips");
  });

  check("switching back to hide clears the override", () => {
    const r = FE.withFilterAction(FE.withFilterAction(rule({}), "emphasize"), "hide");
    expect(r.hide === true, "hides");
    expect(r.override === undefined, "override cleared");
  });

  console.log("vg-apply (the effect):");

  check("a matching emphasize rule lifts the element and leaves hide/halftone alone", () => {
    const fx = VG.resolveFilterEffects(door, [FE.withFilterAction(rule({}), "emphasize")]);
    expect(fx.emphasize === true, "emphasize");
    expect(fx.hide === false, "not hidden");
    expect(fx.halftone === false, "not halftoned");
    expect(fx.transparent === false, "not transparent");
    expect(typeof fx.emphasizeColor === "string", `colour ${fx.emphasizeColor}`);
    expect(fx.emphasizeWeight > 1, `weight ${fx.emphasizeWeight}`);
  });

  check("a rule that does not match changes nothing", () => {
    const other = { id: "w1", type: "wall", category: "Walls", properties: { Mark: "W-1" } };
    const fx = VG.resolveFilterEffects(other, [FE.withFilterAction(rule({}), "emphasize")]);
    expect(fx.emphasize === false && !fx.emphasizeColor && !fx.emphasizeWeight, "no emphasis on a wall");
  });

  check("hide still wins over emphasize on the same element", () => {
    const fx = VG.resolveFilterEffects(door, [rule({ hide: true }), FE.withFilterAction(rule({ id: "r2" }), "emphasize")]);
    expect(fx.hide === true, "hidden");
    expect(fx.emphasize === true, "emphasis recorded alongside the hide");
  });

  check("resolveElementVisibility carries the emphasis into lineColor and lineWeight", () => {
    const vg = { showModel: true, showAnnotations: true, categoryOverrides: {}, filters: [FE.withFilterAction(rule({}), "emphasize")] };
    const r = VG.resolveElementVisibility(door, vg, {});
    expect(r.visible === true, "still visible");
    expect(r.halftone === false, "not halftoned");
    expect(typeof r.lineColor === "string", `lineColor ${r.lineColor}`);
    expect(r.lineWeight > 1, `lineWeight ${r.lineWeight}`);
    const plain = VG.resolveElementVisibility(door, { showModel: true, showAnnotations: true, categoryOverrides: {}, filters: [] }, {});
    expect(!plain.lineColor && plain.lineWeight == null, "no override without the rule");
  });

  fs.rmSync(outDir, { recursive: true, force: true });
  console.log(`\nvg emphasize: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
