/**
 * Batch 5 Wave 1 — dimension types, chains and curve dimensions.
 *
 * Behavioural where the modules are pure (dimension-types registry,
 * plan-annotation-geometry sheet projection, dimension-engine canonical
 * resolution — compiled from the real TypeScript); static scans where
 * the surface is DOM-bound (Plan Workspace properties, Views-panel
 * context menu, ribbon, dialog).
 *
 * Pins: seed types migrate both preset lists; create/duplicate/rename/
 * edit/delete with honest refusals; a type edit restyles only its
 * dimensions; override marker; one-record chains (add/remove reference,
 * EQ equal/unequal, lock refusals); angular arc spans the actual angle;
 * arc length is radius x sweep, never the chord, and a centre-less
 * legacy arc reads "ARC ?"; radial/diameter glyphs; ordinate X/Z;
 * text offset; Line/Text subcategories for VG.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch5w1-"));
execSync(
  `npx tsc src/modules/views/dimension-types.ts src/modules/views/plan-annotation-geometry.ts src/modules/views/dimension-engine.ts src/modules/views/references.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: ROOT, stdio: "inherit" },
);
function findJs(dir, name) {
  const r = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) r.push(...findJs(p, name));
    else if (e.name === name) r.push(p);
  }
  return r;
}
const dt = require(findJs(out, "dimension-types.js")[0]);
const geom = require(findJs(out, "plan-annotation-geometry.js")[0]);
const eng = require(findJs(out, "dimension-engine.js")[0]);
const refs = require(findJs(out, "references.js")[0]);
const texts = (ents) => ents.filter((e) => e.kind === "text").map((e) => e.text);
const planEnts = (dims, elements = []) =>
  geom.planAnnotationEntities({ dims, tags: [], notes: [], callouts: [] }, "plan-1", 100, elements, () => true, "plan");

// ── Types: migration + CRUD ───────────────────────────────────────────
t("seed types migrate both preset lists with their ids", () => {
  const ids = dt.listDimensionTypes().map((x) => x.id);
  for (const id of ["bim-aligned", "bim-engineering", "decimal-m", "aligned-mm", "eng-mm", "dot-mm", "imperial-ft"]) {
    assert.ok(ids.includes(id), id);
  }
  assert.strictEqual(dt.getDimensionType("dot-mm").tick, "dot");
  assert.strictEqual(dt.getDimensionType("decimal-m").unit, "m");
  assert.strictEqual(dt.serializeDimensionTypes(), undefined, "all-seed registry serializes to nothing");
});
t("create / duplicate / rename / edit / delete a type", () => {
  const created = dt.createDimensionType({ name: "Site metres", unit: "m", precision: 2, textSizePt: 3.5, tick: "arrow" });
  assert.ok(created.id && created.id !== "bim-aligned");
  const copy = dt.duplicateDimensionType(created.id);
  assert.strictEqual(copy.name, "Site metres copy");
  assert.strictEqual(copy.unit, "m");
  assert.strictEqual(dt.renameDimensionType(copy.id, "Site metres"), "A dimension type named \"Site metres\" already exists.");
  assert.ok(dt.renameDimensionType(copy.id, "  "));
  assert.strictEqual(dt.renameDimensionType(copy.id, "Site m large"), null);
  const edited = dt.updateDimensionType(created.id, { precision: 99, textSizePt: 0.1, color: "red", tick: "dot" });
  assert.strictEqual(edited.precision, 6, "precision clamps");
  assert.strictEqual(edited.textSizePt, 1, "text size clamps");
  assert.notStrictEqual(edited.color, "red", "invalid colour refused");
  assert.strictEqual(edited.tick, "dot");
  assert.strictEqual(dt.deleteDimensionType(copy.id), null);
  assert.ok(!dt.hasDimensionType(copy.id));
  dt.deleteDimensionType(created.id);
});
t("types persist through serialize/restore and reset reseeds", () => {
  const created = dt.createDimensionType({ name: "Persisted", unit: "cm", precision: 1 });
  const snap = dt.serializeDimensionTypes();
  assert.ok(Array.isArray(snap) && snap.some((x) => x.id === created.id));
  dt.resetDimensionTypes();
  assert.ok(!dt.hasDimensionType(created.id), "reset drops project types (no leak)");
  dt.restoreDimensionTypes(snap);
  assert.strictEqual(dt.getDimensionType(created.id).unit, "cm");
  assert.ok(dt.hasDimensionType("bim-aligned"), "seeds survive restore");
  dt.restoreDimensionTypes([{ id: "x1", name: "Only", unit: "m" }]);
  assert.ok(dt.hasDimensionType("aligned-mm"), "missing seeds are restored");
  dt.resetDimensionTypes();
});
t("unit formatting incl. ft-in carry and project following", () => {
  const mm = dt.getDimensionType("bim-aligned");
  assert.strictEqual(dt.formatDimensionTypeValue(3.6, mm, "mm"), "3600");
  assert.strictEqual(dt.formatDimensionTypeValue(3.6, mm, "ft-in"), "11'-10\"", "seed precision 0");
  const ftin = { ...mm, unit: "ft-in", precision: 2, unitFollowsProject: false };
  assert.strictEqual(dt.formatDimensionTypeValue(0.3047, ftin), "1'-0.00\"", "inches carry into feet");
  const dec = dt.getDimensionType("decimal-m");
  assert.strictEqual(dt.formatDimensionTypeValue(3.6, dec, "ft-in"), "3.600 m", "explicit unit ignores project");
});
t("override text is marked, measured text is not", () => {
  assert.strictEqual(dt.dimensionDisplayText("VERIFY", "3600"), "VERIFY *");
  assert.strictEqual(dt.dimensionDisplayText("", "3600"), "3600");
  assert.strictEqual(dt.dimensionDisplayText(null, "3600"), "3600");
});

// ── Curve maths ───────────────────────────────────────────────────────
t("angular span is the minor arc, labelled on it (wrap-safe)", () => {
  const span = dt.angularArcSpan({ x: 0, z: 0 }, { x: 1, z: 0.1 }, { x: 1, z: -0.1 });
  near(span.deg, 11.421, 0.01);
  near(Math.cos(span.mid), 1, 0.01, "mid points between the rays, not opposite");
  const right = dt.angularArcSpan({ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 0, z: 1 });
  near(right.deg, 90);
  near(right.a1 - right.a0, Math.PI / 2);
});
t("arc length is radius x sweep, never the chord", () => {
  const len = dt.arcLengthMetres({ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 0, z: 2 });
  near(len, Math.PI, 1e-9, "quarter of r=2");
  assert.ok(len > Math.hypot(2, 2), "longer than the chord");
  near(dt.arcLengthMetres({ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 0, z: 2 }, true), 3 * Math.PI);
  const circle = dt.circleThroughPoints({ x: 2, z: 0 }, { x: Math.SQRT2, z: Math.SQRT2 }, { x: 0, z: 2 });
  near(circle.cx, 0, 1e-9); near(circle.cz, 0, 1e-9); near(circle.r, 2, 1e-9);
  assert.strictEqual(dt.circleThroughPoints({ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 2, z: 0 }), null);
  assert.strictEqual(dt.arcIsMajor({ x: 0, z: 0 }, { x: 2, z: 0 }, { x: -2, z: 0 }, { x: 0, z: 2 }), true);
  assert.strictEqual(dt.arcIsMajor({ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 1.4, z: 1.4 }, { x: 0, z: 2 }), false);
});
t("chain reference insert/remove with lock and duplicate refusals", () => {
  const refsArr = [{ x: 0, z: 0 }, { x: 4, z: 0 }];
  assert.strictEqual(dt.insertChainReference(refsArr, { x: 2, z: 0 }, { x: 1, z: 0 }, false), null);
  assert.deepStrictEqual(refsArr.map((r) => r.x), [0, 2, 4], "inserted in drawing order");
  assert.ok(dt.insertChainReference(refsArr, { x: 2, z: 5 }, { x: 1, z: 0 }, false), "duplicate refused");
  assert.ok(dt.insertChainReference(refsArr, { x: 3, z: 0 }, { x: 1, z: 0 }, true), "locked refused");
  assert.ok(dt.removeChainReference(refsArr, 1, true), "locked remove refused");
  assert.strictEqual(dt.removeChainReference(refsArr, 1, false), null);
  assert.ok(dt.removeChainReference(refsArr, 0, false), "last two references stay");
  assert.strictEqual(dt.chainSegmentsEqual([2, 2, 2.0005]), true);
  assert.strictEqual(dt.chainSegmentsEqual([2, 3]), false);
});
t("ordinate label measures from the origin along its axis", () => {
  const mm = dt.getDimensionType("bim-aligned");
  assert.strictEqual(dt.ordinateLabel({ x: 1, z: 1 }, { x: 4.6, z: 9 }, "x", mm, "mm"), "X 3600");
  assert.strictEqual(dt.ordinateLabel({ x: 1, z: 1 }, { x: 4.6, z: 0.4 }, "z", mm, "mm"), "Z -600");
});

// ── Sheet projection: types, chains, curves ───────────────────────────
t("a dimension renders in its type; editing the type restyles only its dimensions", () => {
  const site = dt.createDimensionType({ name: "Sheet metres", unit: "m", precision: 2, textSizePt: 4, tick: "dot", lineWeightPt: 0.5 });
  const dims = [
    { style: "aligned", x1: 0, z1: 0, x2: 3.6, z2: 0, typeId: site.id },
    { style: "aligned", x1: 0, z1: 2, x2: 3.6, z2: 2 },
  ];
  let ents = planEnts(dims);
  assert.deepStrictEqual(texts(ents).sort(), ["3.60 m", "3600"]);
  const siteText = ents.find((e) => e.kind === "text" && e.text === "3.60 m");
  assert.strictEqual(siteText.sizePt, 4);
  assert.strictEqual(siteText.subcategory, "Text");
  assert.ok(ents.some((e) => e.kind === "circle" && e.fill), "dot tick termini");
  dt.updateDimensionType(site.id, { unit: "cm", precision: 0 });
  ents = planEnts(dims);
  assert.deepStrictEqual(texts(ents).sort(), ["360 cm", "3600"], "only the typed dimension restyled");
  dt.deleteDimensionType(site.id);
});
t("arrow tick type draws arrow termini with Line subcategory", () => {
  const ents = planEnts([{ style: "aligned", x1: 0, z1: 0, x2: 4, z2: 0, typeId: "decimal-m" }]);
  assert.ok(ents.some((e) => e.kind === "polyline" && e.closed && e.subcategory === "Line"));
  assert.deepStrictEqual(texts(ents), ["4.000 m"]);
});
t("override prints marked on the sheet; moved text moves", () => {
  const ents = planEnts([{
    style: "aligned", x1: 0, z1: 0, x2: 4, z2: 0,
    textOverride: "VERIFY IN FIELD", textOffset: { dx: 1, dz: 0.5 },
  }]);
  const txt = ents.find((e) => e.kind === "text");
  assert.strictEqual(txt.text, "VERIFY IN FIELD *");
  near(txt.x, 3); near(txt.z, 1.7, 1e-9); // 1.2 dim-line offset + 0.5 moved
});
t("one-record chain: segment labels, EQ equal and unequal, baseline", () => {
  const chain = {
    style: "chain", chainKind: "continuous", eq: true,
    x1: 0, z1: 0, x2: 4, z2: 0, offsetMm: 12,
    refs: [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 4, z: 0 }],
  };
  assert.deepStrictEqual(texts(planEnts([chain])), ["EQ", "EQ"]);
  chain.refs[1] = { x: 1, z: 0 };
  assert.deepStrictEqual(texts(planEnts([chain])), ["1000", "3000"], "unequal shows real values");
  const base = { ...chain, chainKind: "baseline", eq: false, refs: [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 4, z: 0 }] };
  assert.deepStrictEqual(texts(planEnts([base])), ["1000", "4000"], "baseline measures from origin");
  const segOverride = { ...base, chainKind: "continuous", segmentOverrides: ["TYP.", null] };
  assert.deepStrictEqual(texts(planEnts([segOverride])), ["TYP. *", "3000"]);
});
t("angular sheet entity is an arc spanning the actual angle", () => {
  const ents = planEnts([{
    style: "angular", x1: 1, z1: 0, x2: 0, z2: 1, vx: 0, vz: 0,
    seg1: [0, 0, 2, 0], seg2: [0, 0, 0, 2],
  }]);
  const arc = ents.find((e) => e.kind === "arc");
  assert.ok(arc, "arc entity, not a straight line");
  near(arc.a1 - arc.a0, Math.PI / 2, 1e-9);
  assert.deepStrictEqual(texts(ents), ["90.0°"]);
});
t("arc sheet label is true arc length; legacy centre-less arc is honest", () => {
  const ents = planEnts([{
    style: "arc", x1: 2, z1: 0, x2: 0, z2: 2, vx: 0, vz: 0, offsetMm: 0,
  }]);
  assert.ok(ents.some((e) => e.kind === "arc"));
  assert.deepStrictEqual(texts(ents), ["ARC 3142"], "pi metres in mm, not the 2828 chord");
  const legacy = planEnts([{ style: "arc", x1: 0, z1: 0, x2: 3, z2: 4, value: 5 }]);
  assert.deepStrictEqual(texts(legacy), ["ARC ?"]);
});
t("radial/diameter glyphs and ordinate on the sheet", () => {
  assert.deepStrictEqual(texts(planEnts([{ style: "radial", x1: 0, z1: 0, x2: 1.5, z2: 0 }])), ["R 1500"]);
  assert.deepStrictEqual(texts(planEnts([{ style: "diameter", x1: 0, z1: 0, x2: 1.5, z2: 0 }])), ["Ø 3000"]);
  assert.deepStrictEqual(
    texts(planEnts([{ style: "ordinate", ordinateAxis: "z", x1: 1, z1: 1, x2: 5, z2: 3.6, offsetMm: 12 }])),
    ["Z 2600"],
  );
});

// ── Canonical engine ──────────────────────────────────────────────────
const model = () => [
  { id: "wall-a", type: "wall", name: "A", params: { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2, elevation: 0 } },
  { id: "col-1", type: "column", name: "C", params: { point: [5, 5], height: 3, thickness: 0.4, depth: 0.6, elevation: 0 } },
];
const endRef = (i) => refs.makeReference("element-endpoint", "wall-a", { endpointIndex: i });
const cdim = (over) => ({ id: "d1", viewId: "v1", kind: "aligned", styleId: "aligned-mm", offsetMm: 10, createdAt: 1, ...over });

t("canonical chain resolves segments and EQ from one record", () => {
  const els = model();
  const chain = cdim({
    kind: "chain", chainKind: "continuous", eq: true,
    ref1: endRef(0),
    refs: [endRef(0), refs.makeReference("grid", "g", {}), endRef(1)],
  });
  // Middle reference: hosted-free point via column centre at (5,5)
  // projects to t=5 along the wall: segments 5000 / 1000, unequal.
  chain.refs[1] = refs.makeReference("element-center", "col-1");
  const r = eng.resolveDimension(chain, els, 100);
  assert.ok(r.valid);
  assert.strictEqual(r.text, "5000 · 1000");
  const eqChain = cdim({
    kind: "chain", eq: true, ref1: endRef(0),
    refs: [endRef(0), endRef(1)],
  });
  assert.strictEqual(eng.resolveDimension(eqChain, els, 100).valid, true);
});
t("canonical ordinate, arc centre and angular span", () => {
  const els = model();
  const ord = cdim({ kind: "ordinate", ordinateAxis: "x", ref1: endRef(0), ref2: endRef(1) });
  assert.strictEqual(eng.resolveDimension(ord, els, 100).text, "X 6000");
  const arc = cdim({
    kind: "arc", ref1: endRef(0), ref2: endRef(1),
    vertexRef: refs.makeReference("element-center", "col-1"),
  });
  const arcR = eng.resolveDimension(arc, els, 100);
  assert.ok(arcR.valid && arcR.text.startsWith("ARC "), arcR.text);
  assert.ok(arcR.entities.some((e) => e.kind === "arc"));
  const noCentre = cdim({ kind: "arc", ref1: endRef(0), ref2: endRef(1) });
  assert.strictEqual(eng.resolveDimension(noCentre, els, 100).text, "ARC ?");
  const ang = cdim({
    kind: "angular", ref1: endRef(1),
    ref2: refs.makeReference("element-center", "col-1"),
    vertexRef: endRef(0),
  });
  const angR = eng.resolveDimension(ang, els, 100);
  const arcEnt = angR.entities.find((e) => e.kind === "arc");
  near(arcEnt.a1 - arcEnt.a0, Math.atan2(5, 5), 1e-9);
  assert.strictEqual(angR.text, "45.0°");
});
t("canonical override marker and per-type restyle", () => {
  const els = model();
  const d1 = cdim({ ref1: endRef(0), ref2: endRef(1), override: "TYP." });
  assert.strictEqual(eng.resolveDimension(d1, els, 100).text, "TYP. *");
  const site = dt.createDimensionType({ name: "Canon metres", unit: "m", precision: 1 });
  const d2 = cdim({ styleId: site.id, ref1: endRef(0), ref2: endRef(1) });
  assert.strictEqual(eng.resolveDimension(d2, els, 100).text, "6.0 m");
  assert.strictEqual(eng.resolveDimension(cdim({ ref1: endRef(0), ref2: endRef(1) }), els, 100).text, "6000");
  dt.deleteDimensionType(site.id);
});

// ── DOM surfaces (static pins) ────────────────────────────────────────
t("Plan Workspace: properties panel, one-record chain, lock/EQ/ordinate wiring", () => {
  const src = read("src/features/plan-view-panel.ts");
  assert.ok(src.includes("function renderDimensionProperties"), "dimension properties panel");
  assert.ok(src.includes('style: "chain"'), "chain placed as one record");
  assert.ok(src.includes("insertChainReference") && src.includes("removeChainReference"), "add/remove reference");
  assert.ok(src.includes("This dimension is locked"), "lock refusal message");
  assert.ok(src.includes('"dim-ordinate"'), "ordinate tool armed");
  assert.ok(src.includes("circleThroughPoints"), "arc centre from 3 picks");
  assert.ok(src.includes("openDimensionTypesDialog"), "types dialog reachable");
  assert.ok(!src.includes("Simple open arc indicator"), "fixed quarter arc gone");
  assert.ok(!src.includes("approx chord"), "chord arc gone");
});
t("Views panel context menu edits dimensions; dialog manages types", () => {
  const src = read("src/modules/views/annotation-interactions.ts");
  for (const label of ["Dimension type:", "Edit text override", "Reset text override", "EQ display:", "Lock dimension", "Reset text position"]) {
    assert.ok(src.includes(label), label);
  }
  const dlg = read("src/modules/views/dimension-types-dialog.ts");
  for (const label of ["New", "Duplicate", "Delete", "Assign to selected dimension", "Workspace ink only"]) {
    assert.ok(dlg.includes(label), label);
  }
});
t("types persist via module-state; ribbon exposes ordinate + types", () => {
  const prov = read("src/modules/projects/module-state-providers.ts");
  assert.ok(prov.includes('registerModuleState("dimensionTypes"'));
  const ribbon = read("src/shell/ribbon.ts");
  assert.ok(ribbon.includes('"Ordinate"') && ribbon.includes('"Dim Types"'));
});

console.log(`batch5-wave1: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
