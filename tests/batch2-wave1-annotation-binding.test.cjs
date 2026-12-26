/**
 * Batch 2 Wave 1 — annotation honesty/binding.
 *
 * Two annotation stores (plan workspace records + canonical store) had
 * drifted: creation paths that never stamped a viewId, a Views panel that
 * overwrote the generator's annotation layer and blanked legend/schedule
 * views, a section cut recorded twice, keynote/dim/tag writers binding to
 * "" or the first plan in the store, legacy unbound records splashed over
 * every view kind, batch plots dropping sheet notes, clear-annotations
 * wiping every view, and sheet projection dropping textOverride/EQ/ticks.
 *
 * Behavioural where the module is pure (plan-annotation-geometry, compiled
 * from the real TypeScript); static scans where the surface is DOM-bound
 * (plan panel, views panel, tools, batch plotter).
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch2w1-"));
execSync(`npx tsc src/modules/views/plan-annotation-geometry.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { cwd: ROOT, stdio: "inherit" });
function findJs(dir, name) { const r = []; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) r.push(...findJs(p, name)); else if (e.name === name) r.push(p); } return r; }
const m = require(findJs(out, "plan-annotation-geometry.js")[0]);
const texts = (ents) => ents.filter((e) => e.kind === "text").map((e) => e.text);

// ── 5. Legacy unbound records draw only on plan-kind views ──────────────
const legacy = {
  dims: [{ style: "aligned", x1: 0, z1: 0, x2: 4, z2: 0 }],
  tags: [{ x: 1, z: 1, text: "D1" }],
  notes: [{ x: 2, z: 2, text: "note" }],
  callouts: [{ start: [0, 3], end: [4, 3], label: "A", direction: "left" }],
};
t("legacy unbound records draw on a plan view", () => {
  assert.deepStrictEqual(texts(m.planAnnotationEntities(legacy, "plan-1", 100, [], () => true, "plan")).sort(),
    ["4000", "A", "D1", "note"]);
});
for (const kind of ["section", "elevation", "legend", "schedule", "rcp", "detail", "drafting", "3d", "unknown"]) {
  t(`legacy unbound records do not draw on a ${kind} view`, () => {
    assert.strictEqual(m.planAnnotationEntities(legacy, "v-1", 100, [], () => true, kind).length, 0);
  });
}
t("a record bound to the view draws on plan-frame kinds; bound elsewhere never", () => {
  const set = { dims: [], tags: [{ viewId: "sec-1", x: 1, z: 1, text: "S" }, { viewId: "plan-9", x: 1, z: 1, text: "P" }], notes: [], callouts: [] };
  // Wave 2 item 5: plan-frame annotation bound to a section is preserved
  // but not drawn (no frame transform yet); plan/RCP draw it.
  assert.deepStrictEqual(texts(m.planAnnotationEntities(set, "sec-1", 100, [], () => true, "section")), []);
  assert.deepStrictEqual(texts(m.planAnnotationEntities(set, "plan-9", 100, [], () => true, "plan")), ["P"]);
  assert.deepStrictEqual(texts(m.planAnnotationEntities(set, "plan-9", 100, [], () => true, "rcp")), ["P"]);
  assert.deepStrictEqual(texts(m.planAnnotationEntities(set, "plan-1", 100, [], () => true, "plan")), []);
});
t("annotation layer passes the view kind into the projection", () => {
  const src = read("src/modules/views/annotation-layer.ts");
  assert.ok(/displayedView\?\.kind/.test(src), "layer must resolve the displayed view kind (Wave 4 per-view hiding)");
  // viewKind is passed, followed by the linked-lookDir resolver
  // (Batch 3 Wave 2 marker direction sync).
  assert.ok(/viewKind,\s*\n\s*\/\/ Marker direction sync/.test(src), "layer must pass viewKind to planAnnotationEntities");
});

// ── 8. Projection fidelity: textOverride / EQ / ticks ───────────────────
t("textOverride prints on the sheet instead of the measured value, marked", () => {
  // Batch 5 Wave 1: an override prints with the " *" marker so a typed
  // number can never pass for a measured one on a sheet.
  const set = { dims: [{ style: "aligned", x1: 0, z1: 0, x2: 4, z2: 0, textOverride: "VERIFY IN FIELD" }], tags: [], notes: [], callouts: [] };
  assert.deepStrictEqual(texts(m.planAnnotationEntities(set, "plan-1", 100, [], () => true, "plan")), ["VERIFY IN FIELD *"]);
});
const eqSet = (second) => ({
  dims: [
    { style: "linear", x1: 0, z1: 0, x2: 2, z2: 0, chainId: "c1", eq: true },
    { style: "linear", x1: 2, z1: 0, x2: second, z2: 0, chainId: "c1", eq: true },
  ],
  tags: [], notes: [], callouts: [],
});
t("EQ chain shows EQ on every segment while segments are equal", () => {
  assert.deepStrictEqual(texts(m.planAnnotationEntities(eqSet(4), "plan-1", 100, [], () => true, "plan")), ["EQ", "EQ"]);
});
t("EQ chain shows real numbers once segments diverge", () => {
  assert.deepStrictEqual(texts(m.planAnnotationEntities(eqSet(5), "plan-1", 100, [], () => true, "plan")), ["2000", "3000"]);
});
t("textOverride wins over EQ (canvas precedence)", () => {
  const set = eqSet(4); set.dims[0].textOverride = "TYP.";
  assert.deepStrictEqual(texts(m.planAnnotationEntities(set, "plan-1", 100, [], () => true, "plan")), ["TYP. *", "EQ"]);
});
t("projected aligned dimension carries tick termini", () => {
  const set = { dims: [{ style: "aligned", x1: 0, z1: 0, x2: 4, z2: 0 }], tags: [], notes: [], callouts: [] };
  const lines = m.planAnnotationEntities(set, "plan-1", 100, [], () => true, "plan").filter((e) => e.kind === "line");
  // dimension line + 2 extension lines + 2 ticks
  assert.strictEqual(lines.length, 5);
});
t("VG category predicate still gates projected kinds", () => {
  assert.strictEqual(m.planAnnotationEntities(legacy, "plan-1", 100, [], () => false, "plan").length, 0);
  assert.ok(!texts(m.planAnnotationEntities(legacy, "plan-1", 100, [], (k) => k !== "dimensions", "plan")).includes("4000"));
});

// ── 1. Every PW creation push stamps viewId ─────────────────────────────
t("every planDims/planTags/planNotes/planCallouts creation literal carries viewId", () => {
  const src = read("src/features/plan-view-panel.ts");
  const re = /plan(?:Dims|Tags|Notes|Callouts)\.push\(\{/g;
  let match, count = 0;
  while ((match = re.exec(src))) {
    count++;
    // The object literal: up to its closing "})" at the same nesting is
    // hard to scan exactly; the creation literals are short, so the
    // viewId key must appear within the next 500 chars and before the
    // next push site.
    const window = src.slice(match.index, match.index + 500);
    assert.ok(/viewId:/.test(window), `push site at offset ${match.index} lacks viewId: ${window.slice(0, 120)}`);
  }
  assert.ok(count >= 12, `expected many creation sites, found ${count}`);
  // The three-point aligned/linear dim is built as a variable first.
  const dimObj = src.slice(src.indexOf("const dim: PlanDimension = {"));
  assert.ok(/viewId: annoSourceViewId\(\)/.test(dimObj.slice(0, 200)), "three-point dim must stamp the annotation source (primary when a dependent is open, Batch 2b)");
});

// ── 2. Views panel merges + legend/schedule dispatch ────────────────────
t("views panel merges the annotation layer instead of overwriting it", () => {
  const src = read("src/features/views-panel.ts");
  assert.ok(!/scene\.layers\.annotation\s*=/.test(src), "overwrite assignment must be gone");
  assert.ok(/withAnnotationLayer\(scene, annotation\.entities, annotation\.detailEntities\)/.test(src));
});
t("views panel dispatches legend and schedule generators", () => {
  // Batch 3 Wave 1: one shared dispatch for every surface; the
  // legend/schedule cases live in generators/index.ts.
  const src = read("src/features/views-panel.ts");
  assert.ok(/generateSceneForView\(view\)/.test(src));
  const idx = read("src/modules/views/generators/index.ts");
  assert.ok(/case "schedule":\s*\n\s*return generateScheduleScene\(view\)/.test(idx));
  assert.ok(/case "legend":\s*\n\s*return generateLegendScene\(view\)/.test(idx));
});

// ── 3+4. One section record; writers never bind "" or first plan ────────
t("tools.ts never resolves annotation binding via firstPlanViewId", () => {
  const src = read("src/modules/views/tools.ts");
  assert.ok(!src.includes("firstPlanViewId"), "first-plan fallback must be gone");
});
t("tools.ts refuses annotation writes with no active view", () => {
  const src = read("src/modules/views/tools.ts");
  assert.ok(/if \(!viewId\) \{\s*\n\s*return \{ feedback: "No active view/.test(src));
});
t("canonical callout is skipped when the caller owns the marker", () => {
  const src = read("src/modules/views/tools.ts");
  assert.ok(/if \(mods\?\.sectionMarkerOwner !== "caller"\) addCallout\(/.test(src));
});
t("keynote binds to the caller's view id", () => {
  const src = read("src/modules/views/tools.ts");
  const seg = src.slice(src.indexOf('this.active === "keynote"'), src.indexOf('this.active === "tag-category"'));
  assert.ok(/assignKeynote\(\{[^}]*viewId,/.test(seg), "assignKeynote must receive the passed viewId");
});
t("plan workspace forwards annoSourceViewId() and owns the section marker", () => {
  const src = read("src/features/plan-view-panel.ts");
  assert.ok(/toolState\.click\(w\.x, w\.z, annoSourceViewId\(\), planViewScale, tol, "plan", \{ sectionMarkerOwner: "caller" \}\)/.test(src));
  assert.ok(!/toolState\.click\([^)]*""/.test(src), "no empty viewId forward");
});
t("section label counting includes plan-workspace markers", () => {
  const src = read("src/modules/views/tools.ts");
  assert.ok(/nextCalloutLabel\(markerViewId, planMarkers\)/.test(src));
});

// ── 6. Batch plotter draws sheet notes ──────────────────────────────────
t("batch plotter renders sheet-level notes like the single-sheet PDF", () => {
  const src = read("src/modules/export/batch-plotter.ts");
  assert.ok(/drawSheetAnnotations\(page, sheet, regular, plotText(, bold)?\)/.test(src));
  assert.ok(/export function drawSheetAnnotations/.test(read("src/modules/export/sheet-pdf.ts")));
});

// ── 7. Clear scoped to the current view ─────────────────────────────────
t("clear-annotations keeps records bound to other views", () => {
  const src = read("src/features/plan-view-panel.ts");
  const seg = src.slice(src.indexOf('tool === "clear-annotations"'));
  const branch = seg.slice(0, seg.indexOf("} else {"));
  assert.ok(/keepOther/.test(branch) && /r\.viewId !== clearView/.test(branch));
  assert.ok(!/planDims\.length = 0;\s*\n\s*recordDims/.test(branch), "must not wipe all dims");
  assert.ok(/other views untouched/.test(branch), "feedback must say the scope");
});

console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
