/**
 * tests/family-creator-sizes.test.cjs
 *
 * Free family creator: ONE family with a type per catalogue column (buildFamilyFromSpecs,
 * boosterSpecsFromSheet). Table rows below are the same excerpt of a manufacturer submittal sheet
 * the booster test uses (values as printed). The single-size path is checked to be unchanged.
 * No Revit step runs here: Revit acceptance is a separate user-run check.
 *
 * Run: `node tests/family-creator-sizes.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), assert = require("assert");
const THREE = require("three");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log(`  ok - ${name}`); }
  catch (e) { fail++; console.log(`  FAIL - ${name}`); console.error(`    ${e.message}`); }
}
const near = (a, b, tol = 1e-9, msg = "") => {
  if (!(Math.abs(a - b) <= tol)) throw new Error(`Expected ${a} ~ ${b} (tol ${tol}) ${msg}`);
};

const root = path.resolve(__dirname, "..");
const tmpOut = fs.mkdtempSync(path.join(root, ".family-creator-test-"));
fs.writeFileSync(path.join(tmpOut, "package.json"), '{"type": "commonjs"}');
process.on("exit", () => { try { fs.rmSync(tmpOut, { recursive: true, force: true }); } catch { /* */ } });
execSync(
  "npx tsc src/modules/families/creator/pipeline.ts src/modules/families/creator/catalogue.ts src/modules/families/creator/units.ts src/modules/families/creator/preview-svg.ts"
  + " src/modules/families/parametric-engine.ts src/modules/families/migration.ts src/modules/families/creator/part-map.ts"
  + " src/modules/families/creator/type-specs.ts"
  + " --outDir " + JSON.stringify(tmpOut)
  + " --module commonjs --moduleResolution node --target ES2022 --skipLibCheck --noCheck",
  { cwd: root, stdio: "inherit", shell: true },
);
const find = (n, dirHint) => {
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = walk(p); if (r) return r; }
      else if (f.name === n && (!dirHint || p.includes(dirHint))) return p;
    }
    return null;
  };
  return walk(tmpOut);
};
const P = require(find("pipeline.js", "creator"));
const B = require(find("build.js", "creator"));
const K = require(find("catalogue.js", "creator"));
const E = require(find("parametric-engine.js"));
const TS = require(find("type-specs.js", "creator"));
const L = require(find("layout.js", "creator"));

const deps = {
  buildInEngine(family, type) {
    const r = E.buildParametricFamily(family, type, {});
    let bbox = null;
    if (r.object) {
      const b = new THREE.Box3().setFromObject(r.object);
      bbox = [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z];
    }
    return { object: r.object, params: r.params, errors: r.errors, bbox };
  },
};

const SHEET_TEXT = `Tag # Model # Flow Head HP/Pump Cycle Phase Voltage
WiBooster 3/323/A 7.5 60Hz
Horsepower/Pump 7.5
Full Flow Connection (in) Half Flow Connection (in)
Dimensions 1-3~230 3~208-230 3~460 3~575 1-3~230 3~208-230 3~460 3~575
System Connection (150#) 6 6 6 6 4 4 4 4
A 67.2 67.2 67.2 67.2 66.9 66.9 66.9 66.9
A1 2.8 x x x 3 x x x
B 57 57 57 57 57 57 57 57
C 75 75 75 75 75 75 75 75
D 9.4 9.4 9.4 9.4 9.4 9.4 9.4 9.4
E 21.4 21.4 21.4 21.4 19.4 19.4 19.4 19.4 (BacNET, LONWorks Optional)
F 8.7 8.7 8.7 10 7.7 7.7 7.7 9 Ethernet Port RJ45 (10/100Mbps)
G 24.4 24.4 24.4 24.4 24.4 24.4 24.4 24.4 Addtional Ports USB 2.0, Micro-SD
H 31.1 31.1 31.1 31.1 29.1 29.1 29.1 29.1
I 12 12 12 12 10 10 10 10
J 36.4 36.4 36.4 36.4 33.4 33.4 33.4 33.4
J1 x x x x x x x x
Panel Dimensions (HxWxD) 30x39x12 30X30X10 30X24X10 30X30X10 30x39x12 30X30X10 30X24X10 30X30X10
Panel Weight (lbs) 162.7 162.7 112.7 150.0 162.7 162.7 112.7 150
System Weight (lbs) 1180 1180 1130 1170 1090 1090 1040 1080`;
const IN = 0.0254;
const readSheet = (text) => K.readBoosterSheets([text])[0];
const sheet = readSheet(SHEET_TEXT);
const sizesOf = (sh, depthRow = "J") => K.boosterSpecsFromSheet(sh, { depthRow, namePrefix: "Pump booster set" });
const familyOf = (sizes) => B.buildFamilyFromSpecs(sizes.specs.map((x) => x.spec), sizes.specs.map((x) => x.label));

t("the sheet reads: 8 columns, so the fixture is what the tests below expect", () => {
  assert.ok(sheet && sheet.ok, "sheet read");
  assert.strictEqual(sheet.variants.length, 8);
});

t("type count equals the number of valid variants, in sheet order, with the flow + voltage label", () => {
  const sizes = sizesOf(sheet);
  assert.strictEqual(sizes.skipped.length, 0, JSON.stringify(sizes.skipped));
  assert.strictEqual(sizes.specs.length, 8);
  const fam = familyOf(sizes);
  assert.strictEqual(fam.types.length, sizes.specs.length);
  assert.deepStrictEqual(fam.types.map((x) => x.name), sheet.variants.map((v) => `${v.flow === "full" ? "Full" : "Half"} ${v.voltage}V`));
  assert.strictEqual(fam.types[0].name, "Full 1-3~230V");
  assert.strictEqual(fam.types[6].name, "Half 3~460V");
  assert.strictEqual(fam.name, "Pump booster set");
});

t("each type's Width, Depth and Height equal that variant's dimensions (A, J, C), and the engine builds them", () => {
  const sizes = sizesOf(sheet);
  const fam = familyOf(sizes);
  sizes.specs.forEach((entry, i) => {
    const v = sheet.variants.find((x) => x.id === entry.variantId);
    const ty = fam.types[i];
    near(ty.values.Width, v.dimsIn.A * IN, 1e-9, entry.variantId + " Width");
    near(ty.values.Height, v.dimsIn.C * IN, 1e-9, entry.variantId + " Height");
    near(ty.values.Depth, v.dimsIn.J * IN, 1e-9, entry.variantId + " Depth");
    const b = deps.buildInEngine(fam, ty);
    assert.deepStrictEqual(b.errors, [], entry.variantId);
    const [x0, y0, z0, x1, y1, z1] = b.bbox;
    near(x1 - x0, v.dimsIn.A * IN, 1e-6, entry.variantId + " engine width");
    near(y1 - y0, v.dimsIn.C * IN, 1e-6, entry.variantId + " engine height");
    near(z1 - z0, v.dimsIn.J * IN, 1e-6, entry.variantId + " engine depth");
  });
  // The two flow types really differ on the sheet, so the types are not copies of one size.
  assert.ok(Math.abs(fam.types[0].values.Width - fam.types[4].values.Width) > 1e-4, "full and half flow differ in width");
});

t("the depth row is the caller's choice: H gives the side-view depth, not J", () => {
  const sizes = sizesOf(sheet, "H");
  const fam = familyOf(sizes);
  near(fam.types[0].values.Depth, 31.1 * IN, 1e-9);
  near(fam.types[4].values.Depth, 29.1 * IN, 1e-9);
});

t("a variant missing row J is skipped with a reason, and nothing is invented for it", () => {
  const text = SHEET_TEXT.replace("J 36.4 36.4 36.4 36.4 33.4 33.4 33.4 33.4", "J 36.4 x 36.4 36.4 33.4 33.4 33.4 33.4");
  const sh = readSheet(text);
  assert.ok(sh && sh.ok);
  assert.strictEqual(sh.variants[1].dimsIn.J, undefined, "the x cell is read as no value");
  const sizes = sizesOf(sh);
  assert.strictEqual(sizes.specs.length, 7);
  assert.strictEqual(sizes.skipped.length, 1);
  assert.strictEqual(sizes.skipped[0].variantId, sh.variants[1].id);
  assert.ok(/Row J/.test(sizes.skipped[0].reason), sizes.skipped[0].reason);
  assert.ok(!sizes.specs.some((x) => x.variantId === sh.variants[1].id));
  assert.strictEqual(familyOf(sizes).types.length, 7);
  // The same column is fine when depth is read from H, which that column has.
  assert.strictEqual(sizesOf(sh, "H").specs.length, 8);
});

t("a variant missing row A or C is skipped too", () => {
  const sh = readSheet(SHEET_TEXT.replace("C 75 75 75 75 75 75 75 75", "C 75 75 x 75 75 75 75 75").replace("A 67.2 67.2 67.2 67.2 66.9 66.9 66.9 66.9", "A 67.2 67.2 67.2 67.2 x 66.9 66.9 66.9"));
  const sizes = sizesOf(sh);
  assert.strictEqual(sizes.specs.length, 6);
  assert.deepStrictEqual(sizes.skipped.map((x) => x.variantId).sort(), [sh.variants[2].id, sh.variants[4].id].sort());
  for (const s of sizes.skipped) assert.ok(/Row [AC]/.test(s.reason), s.reason);
});

t("no duplicate type names: a repeated column is skipped, and the builder refuses duplicate names", () => {
  const sizes = sizesOf(sheet);
  const names = sizes.specs.map((x) => x.label.toLowerCase());
  assert.strictEqual(new Set(names).size, names.length);
  const dup = readSheet(SHEET_TEXT.replace("Dimensions 1-3~230 3~208-230 3~460 3~575 1-3~230", "Dimensions 1-3~230 1-3~230 3~460 3~575 1-3~230"));
  assert.ok(dup && dup.ok);
  const d = sizesOf(dup);
  assert.strictEqual(new Set(d.specs.map((x) => x.label.toLowerCase())).size, d.specs.length, "labels stay unique");
  assert.ok(d.skipped.some((x) => /Same type name/.test(x.reason)), JSON.stringify(d.skipped));
  const one = sizes.specs[0].spec;
  assert.throws(() => B.buildFamilyFromSpecs([one, sizes.specs[1].spec], ["Full 230V", "full 230v"]), /Two sizes are named/);
  assert.throws(() => B.buildFamilyFromSpecs([one], ["  "]), /no type name/);
  assert.throws(() => B.buildFamilyFromSpecs([one, one], ["Only one"]), /type names/);
});

t("buildFamilyFromSpecs refuses an empty list, mixed templates, different part counts and an invalid spec, naming the size", () => {
  const sizes = sizesOf(sheet);
  const a = sizes.specs[0].spec, b = sizes.specs[1].spec;
  assert.throws(() => B.buildFamilyFromSpecs([], []), /No product specs/);
  assert.throws(() => B.buildFamilyFromSpecs([a, { name: "Plain box", widthM: 1, depthM: 1, heightM: 1, templateId: "box" }], ["First", "Second"]), /"Second" uses the box template/);
  assert.throws(() => B.buildFamilyFromSpecs([a, { ...b, params: { ...b.params, Pumps: 2 } }], ["First", "Second"]), /"Second" has a different number of parts/);
  assert.throws(() => B.buildFamilyFromSpecs([a, { ...b, widthM: 0 }], ["First", "Bad one"]), /"Bad one".*widthM/);
});

t("the single-size path is unchanged: exactly one type, named Default, same parameters and geometry as the many-size builder gives for that size", () => {
  const { spec } = K.boosterSpecFromSheet(sheet, { variantId: "half-3~460", depthRow: "J" });
  const one = B.buildFamilyFromSpec(spec);
  assert.strictEqual(one.types.length, 1);
  assert.strictEqual(one.types[0].name, "Default");
  const r = P.runCreator({ name: spec.name, spec }, deps);
  assert.deepStrictEqual(r.status.stages.map((x) => x.state), ["done", "done", "done", "done"], JSON.stringify(r.status.stages.map((x) => x.detail)));
  assert.strictEqual(r.family.types.length, 1);
  assert.strictEqual(r.family.types[0].name, "Default");
  const many = B.buildFamilyFromSpecs([spec], ["Half 3~460V"]);
  assert.deepStrictEqual(many.parameters, one.parameters);
  assert.deepStrictEqual(many.geometry, one.geometry);
  assert.deepStrictEqual(many.types[0].values, one.types[0].values);
});

t("the first size of the many-size family goes through the ordinary pipeline: all four stages done", () => {
  const sizes = sizesOf(sheet);
  const r = P.runCreator({ name: sizes.specs[0].spec.name, spec: sizes.specs[0].spec }, deps);
  assert.deepStrictEqual(r.status.stages.map((x) => x.state), ["done", "done", "done", "done"]);
  assert.ok(r.status.platformReady);
});

// IFC reader for the checks below: an independent walk over the written file (as in the booster test), not the writer's own numbers.
function ifcExtents(text) {
  const pt = new Map(), dir = new Map(), place = new Map(), circ = new Map(), rect = new Map(), poly = new Map(), arb = new Map(), solids = [];
  for (const line of text.split("\n")) {
    let m;
    if ((m = /^#(\d+)=IFCCARTESIANPOINT\(\(([^)]*)\)\);/.exec(line))) pt.set(+m[1], m[2].split(",").map(Number));
    else if ((m = /^#(\d+)=IFCDIRECTION\(\(([^)]*)\)\);/.exec(line))) dir.set(+m[1], m[2].split(",").map(Number));
    else if ((m = /^#(\d+)=IFCAXIS2PLACEMENT3D\(#(\d+),(\$|#\d+),(\$|#\d+)\);/.exec(line))) place.set(+m[1], { p: pt.get(+m[2]), a: m[3] === "$" ? [0, 0, 1] : dir.get(+m[3].slice(1)) });
    else if ((m = /^#(\d+)=IFCCIRCLEPROFILEDEF\(.*,(-?[\d.eE+-]+)\);/.exec(line))) circ.set(+m[1], +m[2]);
    else if ((m = /^#(\d+)=IFCRECTANGLEPROFILEDEF\(.*,(-?[\d.eE+-]+),(-?[\d.eE+-]+)\);/.exec(line))) rect.set(+m[1], [+m[2], +m[3]]);
    else if ((m = /^#(\d+)=IFCPOLYLINE\(\(([^)]*)\)\);/.exec(line))) poly.set(+m[1], m[2].split(",").map((x) => +x.slice(1)));
    else if ((m = /^#(\d+)=IFCARBITRARYCLOSEDPROFILEDEF\(.*,#(\d+)\);/.exec(line))) arb.set(+m[1], +m[2]);
    else if ((m = /^#(\d+)=IFCEXTRUDEDAREASOLID\(#(\d+),#(\d+),#\d+,([\d.eE+-]+)\);/.exec(line))) solids.push({ prof: +m[2], pl: +m[3], len: +m[4] });
  }
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const s of solids) {
    const { p, a } = place.get(s.pl);
    const end = [p[0] + a[0] * s.len, p[1] + a[1] * s.len, p[2] + a[2] * s.len];
    if (arb.has(s.prof)) {
      // Outline: local x = IFC X, local y = IFC Z (axis along IFC -Y, reference direction IFC X).
      for (const id of poly.get(arb.get(s.prof))) { const [u, v] = pt.get(id); for (const base of [p, end]) { const q = [base[0] + u, base[1], base[2] + v]; for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], q[i]); mx[i] = Math.max(mx[i], q[i]); } } }
      continue;
    }
    let ext;
    if (circ.has(s.prof)) { const r = circ.get(s.prof); ext = a.map((c) => (Math.abs(c) > 0.5 ? 0 : r)); }
    else { const [w, d] = rect.get(s.prof); ext = [w / 2, d / 2, 0]; }
    for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], p[i] - ext[i], end[i] - ext[i]); mx[i] = Math.max(mx[i], p[i] + ext[i], end[i] + ext[i]); }
  }
  return { mn, mx, count: solids.length };
}

t("the IFC written for another type carries that type's overall size, not the first type's", () => {
  const sizes = sizesOf(sheet);
  const fam = familyOf(sizes);
  const ifcFor = (i) => {
    const spec = sizes.specs[i].spec;
    const built = deps.buildInEngine(fam, fam.types[i]);
    assert.deepStrictEqual(built.errors, [], sizes.specs[i].variantId);
    const parts = L.resolveParts(B.templateFor(spec), built.params);
    const out = P.writeCreatorIfc(fam, spec, built.params, parts);
    assert.deepStrictEqual(P.checkIfcStructure(out.text, parts.length), [], "written IFC is well formed");
    const e = ifcExtents(out.text);
    return { size: [e.mx[0] - e.mn[0], e.mx[1] - e.mn[1], e.mx[2] - e.mn[2]], spec };
  };
  const first = ifcFor(0), second = ifcFor(4); // full flow 1-3~230 against half flow 1-3~230: different width and depth
  near(second.size[0], second.spec.widthM, 1e-4, "second type IFC width");
  near(second.size[1], second.spec.depthM, 1e-4, "second type IFC depth");
  near(second.size[2], second.spec.heightM, 1e-4, "second type IFC height");
  near(first.size[0], first.spec.widthM, 1e-4, "first type IFC width");
  near(first.size[1], first.spec.depthM, 1e-4, "first type IFC depth");
  assert.ok(Math.abs(second.size[0] - first.size[0]) > 0.005, "the second type's IFC is not the first type's width");
  assert.ok(Math.abs(second.size[1] - first.size[1]) > 0.05, "the second type's IFC is not the first type's depth");
});

t("an unknown shown type falls back to the first type; a known one is found by id", () => {
  const fam = familyOf(sizesOf(sheet));
  assert.strictEqual(B.typeById(fam, fam.types[3].id), fam.types[3]);
  assert.strictEqual(B.typeById(fam, "no-such-type"), fam.types[0]);
  assert.strictEqual(B.typeById(fam, null), fam.types[0]);
  assert.strictEqual(B.typeById(fam, undefined), fam.types[0]);
  assert.strictEqual(B.typeById(fam, ""), fam.types[0]);
  assert.strictEqual(B.typeById({ ...fam, types: [] }, "anything"), null);
  // A type removed from the family (a rebuilt family without it) also falls back, rather than showing nothing.
  const without = { ...fam, types: fam.types.filter((x) => x.id !== fam.types[3].id) };
  assert.strictEqual(B.typeById(without, fam.types[3].id), without.types[0]);
});

// ── The library round trip: what is stored next to a multi-size family, and
//    what comes back when it is reopened. The store itself is not exercised
//    here; these are the pure mappings the panel uses either side of it.
t("a one-size family stores nothing extra: creatorSpec already holds that size", () => {
  const one = sizesOf(sheet);
  one.specs = one.specs.slice(0, 1);
  const fam = familyOf(one);
  assert.strictEqual(TS.storeTypeSpecs(fam.types, new Map([[fam.types[0].id, one.specs[0].spec]])), null);
});

t("a half map is refused rather than stored, because reopening it would mix sizes", () => {
  const fam = familyOf(sizesOf(sheet));
  const partial = new Map([[fam.types[0].id, sizesOf(sheet).specs[0].spec]]);
  assert.strictEqual(TS.storeTypeSpecs(fam.types, partial), null);
});

t("every type's own spec and sheet lines survive the round trip, in the family's type order", () => {
  const all = sizesOf(sheet);
  const fam = familyOf(all);
  const specs = new Map(fam.types.map((ty, i) => [ty.id, all.specs[i].spec]));
  const prov = new Map(fam.types.map((ty, i) => [ty.id, [{ param: "Width", valueM: all.specs[i].spec.widthM, source: `column ${i + 1}` }]]));
  const stored = TS.storeTypeSpecs(fam.types, specs, prov);
  assert.ok(stored, "stored");
  const back = TS.restoreTypeSpecs(stored, fam.types.map((x) => ({ id: x.id, name: x.name })));
  assert.ok(back, "restored");
  assert.strictEqual(back.ordered.length, fam.types.length);
  assert.deepStrictEqual(back.labels, fam.types.map((x) => x.name));
  for (let i = 0; i < fam.types.length; i++) {
    near(back.ordered[i].widthM, all.specs[i].spec.widthM, 1e-12, `type ${i} width`);
    near(back.ordered[i].depthM, all.specs[i].spec.depthM, 1e-12, `type ${i} depth`);
    assert.strictEqual(back.byType.get(fam.types[i].id).heightM, all.specs[i].spec.heightM);
    assert.strictEqual(back.provByType.get(fam.types[i].id)[0].source, `column ${i + 1}`);
  }
  // Deep-cloned: editing the restored spec does not rewrite what is stored.
  back.ordered[0].widthM = 1;
  assert.notStrictEqual(stored.specs[fam.types[0].id].widthM, 1);
});

t("a stored map that misses a type restores nothing, and neither does a one-type family", () => {
  const all = sizesOf(sheet);
  const fam = familyOf(all);
  const specs = new Map(fam.types.map((ty, i) => [ty.id, all.specs[i].spec]));
  const stored = TS.storeTypeSpecs(fam.types, specs);
  const missing = { specs: { ...stored.specs } };
  delete missing.specs[fam.types[2].id];
  assert.strictEqual(TS.restoreTypeSpecs(missing, fam.types), null);
  assert.strictEqual(TS.restoreTypeSpecs(stored, fam.types.slice(0, 1)), null);
  assert.strictEqual(TS.restoreTypeSpecs(null, fam.types), null);
  // Sheet lines are optional: a stored map without them still restores, with empty rows.
  const noProv = TS.restoreTypeSpecs(stored, fam.types);
  assert.deepStrictEqual(noProv.provByType.get(fam.types[1].id), []);
});

console.log(`\n${pass} passed, ${fail} failed`);
