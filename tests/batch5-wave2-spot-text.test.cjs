/**
 * Batch 5 Wave 2 — spot annotations and text types/leaders.
 *
 * Behavioural where the modules are pure (text-types registry + wrap,
 * spot-annotations live resolution, plan-annotation-geometry sheet
 * projection, dimension-engine canonical resolution — compiled from
 * the real TypeScript); static scans where the surface is DOM-bound
 * (Plan Workspace placement/properties, Views-panel toolbar/context
 * menu, ribbon, dialog, PDF/SVG renderers).
 *
 * Pins: seed text types migrate both old defaults; create/duplicate/
 * rename/edit/delete with honest refusals; legacy notes keep frozen
 * style; wrapping/alignment/leader entities on the sheet projection;
 * spot elevation/coordinate/slope recompute live from element/level,
 * orphan honestly, legacy records read stale "~"; spot coordinate
 * states survey N/E/EL when georeferenced and (model) when not.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch5w2-"));
execSync(
  `npx tsc src/modules/views/text-types.ts src/modules/views/spot-annotations.ts src/modules/views/plan-annotation-geometry.ts src/modules/views/dimension-engine.ts src/modules/views/references.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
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
const tt = require(findJs(out, "text-types.js")[0]);
const spot = require(findJs(out, "spot-annotations.js")[0]);
const geom = require(findJs(out, "plan-annotation-geometry.js")[0]);
const eng = require(findJs(out, "dimension-engine.js")[0]);
const refs = require(findJs(out, "references.js")[0]);
const texts = (ents) => ents.filter((e) => e.kind === "text").map((e) => e.text);
const planEnts = (set, elements = [], spotCtx) =>
  geom.planAnnotationEntities(
    { dims: [], tags: [], notes: [], callouts: [], ...set },
    "plan-1", 100, elements, () => true, "plan", () => null, null, spotCtx,
  );
const fmtMm = (m) => String(Math.round(m * 1000));

// ── Text types: migration + CRUD ──────────────────────────────────────
t("seed text types migrate both old defaults", () => {
  const ids = tt.listTextTypes().map((x) => x.id);
  for (const id of ["text-2.5", "text-3", "text-title"]) assert.ok(ids.includes(id), id);
  const plan = tt.getTextType("text-2.5");
  assert.strictEqual(plan.sizeMm, 2.5);
  assert.strictEqual(plan.color, "#334155");
  const canon = tt.getTextType("text-3");
  assert.strictEqual(canon.sizeMm, 3);
  assert.strictEqual(canon.color, "#111827");
  assert.strictEqual(tt.serializeTextTypes(), undefined, "all-seed registry serializes to nothing");
});
t("create / duplicate / rename / edit / delete a text type", () => {
  const created = tt.createTextType({ name: "Callout note", sizeMm: 3.5, bold: true, align: "centre" });
  assert.ok(created.id && created.id !== "text-2.5");
  assert.strictEqual(tt.getTextType(created.id).bold, true);
  const copy = tt.duplicateTextType(created.id);
  assert.ok(copy && copy.id !== created.id && /copy/.test(copy.name));
  assert.strictEqual(tt.renameTextType(created.id, "Callout note"), null);
  assert.ok(tt.renameTextType(copy.id, "Callout note"), "duplicate name refused");
  assert.ok(tt.renameTextType(copy.id, "  "), "empty name refused");
  const edited = tt.updateTextType(created.id, { sizeMm: 99, widthFactor: 0.8, leaderArrow: "dot" });
  assert.strictEqual(edited.sizeMm, 25, "size clamped to honest range");
  assert.strictEqual(edited.widthFactor, 0.8);
  assert.strictEqual(tt.deleteTextType(copy.id), null);
  assert.strictEqual(tt.deleteTextType(created.id), null);
});
t("last text type cannot be deleted; registry persists and reseeds", () => {
  const created = tt.createTextType({ name: "Persisted", sizeMm: 4, italic: true });
  const saved = tt.serializeTextTypes();
  assert.ok(Array.isArray(saved) && saved.some((x) => x.id === created.id));
  tt.resetTextTypes();
  assert.ok(!tt.hasTextType(created.id), "reset reseeds");
  tt.restoreTextTypes(saved);
  assert.strictEqual(tt.getTextType(created.id).italic, true);
  tt.restoreTextTypes([{ id: "only", name: "Only" }]);
  assert.ok(tt.hasTextType("text-2.5"), "lost seeds are restored");
  tt.resetTextTypes();
});
t("note style: type governs, note overrides win, legacy keeps frozen style", () => {
  const typed = tt.resolveNoteStyle({ typeId: "text-title" });
  assert.strictEqual(typed.sizeMm, 5);
  assert.strictEqual(typed.bold, true);
  const overridden = tt.resolveNoteStyle({ typeId: "text-title", align: "right", leaderArrow: "none" });
  assert.strictEqual(overridden.align, "right");
  assert.strictEqual(overridden.leaderArrow, "none");
  // Pre-type canonical note: frozen size/colour/anchor survive.
  const legacy = tt.resolveNoteStyle({ sizePt: 4, color: "#ff0000", anchor: "middle" });
  assert.strictEqual(legacy.sizeMm, 4);
  assert.strictEqual(legacy.color, "#ff0000");
  assert.strictEqual(legacy.align, "centre");
  // Pre-type plan note: the 2.5 mm seed, exactly as it drew before.
  const planLegacy = tt.resolveNoteStyle({});
  assert.strictEqual(planLegacy.sizeMm, 2.5);
  assert.strictEqual(planLegacy.color, "#334155");
  // Deleted type: fallback, never invisible.
  const gone = tt.resolveNoteStyle({ typeId: "no-such-type" });
  assert.strictEqual(gone.sizeMm, 2.5);
});

// ── Wrapping ──────────────────────────────────────────────────────────
t("wrap breaks at the paper width, keeps paragraphs, breaks long words", () => {
  const lines = tt.wrapNoteText("the quick brown fox jumps over", 20, 2.5, 1);
  assert.ok(lines.length >= 2, lines.join("|"));
  for (const l of lines) assert.ok(tt.textWidthMm(l, 2.5, 1) <= 20.01, l);
  assert.deepStrictEqual(tt.wrapNoteText("one\ntwo", null, 2.5, 1), ["one", "two"]);
  assert.deepStrictEqual(tt.wrapNoteText("one two", 0, 2.5, 1), ["one two"]);
  const long = tt.wrapNoteText("supercalifragilisticexpialidocious", 15, 2.5, 1);
  assert.ok(long.length >= 2 && long.join("") === "supercalifragilisticexpialidocious");
  // Condensed type wraps later than expanded at the same width.
  const condensed = tt.wrapNoteText("the quick brown fox jumps over the lazy dog", 25, 2.5, 0.6);
  const expanded = tt.wrapNoteText("the quick brown fox jumps over the lazy dog", 25, 2.5, 1.4);
  assert.ok(condensed.length < expanded.length);
});

// ── Spot labels ───────────────────────────────────────────────────────
t("spot coordinate states its frame: survey N/E/EL or (model)", () => {
  const survey = { easting: 512345.678, northing: 4012345.123, elevation: 123.456, unit: "metre", source: "test" };
  assert.strictEqual(
    spot.spotCoordinateLabel(1, 3, 2, fmtMm, survey),
    "N 4012345.123  E 512345.678  EL 123.456",
  );
  assert.strictEqual(
    spot.spotCoordinateLabel(1, 3, 2, fmtMm, null),
    "X 1000  Z 2000  EL 3000 (model)",
  );
  const feet = spot.spotCoordinateLabel(1, 3, 2, fmtMm, { ...survey, unit: "foot" });
  assert.ok(/ft$/.test(feet), feet);
  assert.strictEqual(spot.spotElevationLabel(3, fmtMm), "EL 3000");
});
t("slope label: direction, percent, ratio, flat reads 0.00%", () => {
  assert.strictEqual(spot.spotSlopeLabel(2), "↗ 2.00%  1:50");
  assert.strictEqual(spot.spotSlopeLabel(-1), "↘ 1.00%  1:100");
  assert.strictEqual(spot.spotSlopeLabel(0), "→ 0.00%");
});

// ── Live resolution ───────────────────────────────────────────────────
const levels = [{ id: "lvl-1", elevation: 3 }, { id: "lvl-2", elevation: 6 }];
t("element-bound spot follows move and elevation change", () => {
  const el = { id: "col-1", params: { point: [2, 4], elevation: 3.5 } };
  const binding = { spotElementId: "col-1" };
  let r = spot.planSpotLabel("elevation", binding, { x: 2, z: 4, elev: 3.5 }, [el], levels, fmtMm, null);
  assert.strictEqual(r.text, "EL 3500");
  el.params.point = [5, 4];
  el.params.elevation = 4.25;
  r = spot.planSpotLabel("elevation", binding, { x: 2, z: 4, elev: 3.5 }, [el], levels, fmtMm, null);
  assert.strictEqual(r.text, "EL 4250", "label recomputes, not frozen");
  assert.strictEqual(r.resolved.x, 5, "marker follows the element");
});
t("level-bound spot follows the level; lost level/element orphans", () => {
  const binding = { spotLevelId: "lvl-1", spotLevelOffset: 0.5 };
  let r = spot.planSpotLabel("elevation", binding, { x: 1, z: 1, elev: 3.5 }, [], levels, fmtMm, null);
  assert.strictEqual(r.text, "EL 3500");
  r = spot.planSpotLabel("elevation", binding, { x: 1, z: 1, elev: 3.5 }, [],
    [{ id: "lvl-1", elevation: 3.6 }], fmtMm, null);
  assert.strictEqual(r.text, "EL 4100", "level change moves the spot");
  r = spot.planSpotLabel("elevation", binding, { x: 1, z: 1, elev: 3.5 }, [], [], fmtMm, null);
  assert.strictEqual(r.text, "?", "lost level orphans, never prints frozen");
  r = spot.planSpotLabel("elevation", { spotElementId: "gone" }, { x: 1, z: 1, elev: 3 }, [], levels, fmtMm, null);
  assert.strictEqual(r.text, "?");
});
t("legacy unbound spot keeps its label behind the stale marker", () => {
  const r = spot.planSpotLabel("elevation", {}, { x: 1, z: 1, elev: 3, label: "EL 3000" }, [], levels, fmtMm, null);
  assert.strictEqual(r.text, "~EL 3000");
  assert.strictEqual(r.resolved.stale, true);
});
t("coordinate spot uses the survey lookup when georeferenced", () => {
  const lookup = (x, y, z) => ({ easting: 100 + x, northing: 200 + z, elevation: 50 + y, unit: "metre", source: "test" });
  const r = spot.planSpotLabel("coordinate", { spotLevelId: "lvl-1" },
    { x: 1, z: 2, elev: 3 }, [], levels, fmtMm, lookup);
  assert.strictEqual(r.text, "N 202.000  E 101.000  EL 53.000");
  const model = spot.planSpotLabel("coordinate", { spotLevelId: "lvl-1" },
    { x: 1, z: 2, elev: 3 }, [], levels, fmtMm, null);
  assert.ok(/\(model\)$/.test(model.text), model.text);
});
t("slope recomputes live, flattening reads 0.00%, deletion orphans", () => {
  const pipe = { id: "pipe-1", params: { start: [0, 0], end: [10, 0], elevation: 3, endElevation: 3.2 } };
  let r = spot.planSlopeLabel({ slopeElementId: "pipe-1" }, { label: "↗ 2.00%  1:50" }, [pipe]);
  assert.strictEqual(r.text, "↗ 2.00%  1:50");
  pipe.params.endElevation = 3;
  r = spot.planSlopeLabel({ slopeElementId: "pipe-1" }, { label: "↗ 2.00%  1:50" }, [pipe]);
  assert.strictEqual(r.text, "→ 0.00%", "flattened run does not keep its slope");
  r = spot.planSlopeLabel({ slopeElementId: "pipe-1" }, { label: "x" }, []);
  assert.strictEqual(r.text, "?");
  r = spot.planSlopeLabel({}, { label: "↗ 2.00%  1:50" }, [pipe]);
  assert.strictEqual(r.text, "~↗ 2.00%  1:50", "legacy slope reads stale");
});

// ── Sheet projection (plan-annotation-geometry) ───────────────────────
t("sheet: typed note carries size/colour/bold/align/wrap/leader", () => {
  const ents = planEnts({
    notes: [{
      viewId: "plan-1", x: 1, z: 2, typeId: "text-title", align: "centre",
      text: "the quick brown fox jumps over the lazy dog",
      widthMm: 30, leaderTarget: [0, 0],
    }],
  });
  const text = ents.find((e) => e.kind === "text");
  assert.strictEqual(text.sizePt, 5);
  assert.strictEqual(text.bold, true);
  assert.strictEqual(text.anchor, "middle");
  assert.ok(text.text.includes("\n"), "wrapped to width");
  assert.ok(ents.some((e) => e.kind === "line" && e.subcategory === "Leader"), "leader line");
  assert.ok(ents.some((e) => e.kind === "polyline" && e.subcategory === "Leader"), "arrowhead");
});
t("sheet: pre-type note prints exactly as before (2.5 mm seed)", () => {
  const ents = planEnts({ notes: [{ viewId: "plan-1", x: 0, z: 0, text: "Note" }] });
  const text = ents.find((e) => e.kind === "text");
  assert.strictEqual(text.sizePt, 2.5);
  assert.strictEqual(text.color, "#334155");
  assert.strictEqual(text.anchor, "start");
});
t("sheet: spot elevation/coordinate/slope are live, orphan and stale honest", () => {
  const el = { id: "col-1", params: { point: [2, 4], elevation: 3.5 } };
  const dims = [
    { viewId: "plan-1", style: "elevation", x1: 2, z1: 4, x2: 2, z2: 4, value: 3.5, label: "EL 3500", spotElementId: "col-1" },
    { viewId: "plan-1", style: "coordinate", x1: 1, z1: 2, x2: 1, z2: 2, value: 3, spotLevelId: "lvl-1" },
    { viewId: "plan-1", style: "elevation", x1: 0, z1: 0, x2: 0, z2: 0, value: 3, label: "EL 3000" },
    { viewId: "plan-1", style: "elevation", x1: 9, z1: 9, x2: 9, z2: 9, value: 3, label: "EL 3000", spotElementId: "gone" },
  ];
  let out2 = texts(planEnts({ dims }, [el], { levels }));
  assert.ok(out2.includes("EL 3500"), out2.join("|"));
  assert.ok(out2.some((x) => /\(model\)$/.test(x)), out2.join("|"));
  assert.ok(out2.includes("~EL 3000"), "legacy stale");
  assert.ok(out2.includes("?"), "orphan marked");
  el.params.elevation = 4;
  out2 = texts(planEnts({ dims }, [el], { levels }));
  assert.ok(out2.includes("EL 4000"), "sheet follows the element: " + out2.join("|"));
  const surveyCtx = {
    levels,
    surveyLookup: (x, y, z) => ({ easting: 100 + x, northing: 200 + z, elevation: 50 + y, unit: "metre", source: "t" }),
  };
  out2 = texts(planEnts({ dims }, [el], surveyCtx));
  assert.ok(out2.includes("N 202.000  E 101.000  EL 53.000"), out2.join("|"));
});
t("sheet: slope label recomputes from the element", () => {
  const pipe = { id: "pipe-1", params: { start: [0, 0], end: [10, 0], elevation: 3, endElevation: 3.1 } };
  const dims = [{ viewId: "plan-1", style: "slope", x1: 0, z1: 0, x2: 10, z2: 0, label: "↗ 9.99%  1:10", slopeElementId: "pipe-1" }];
  assert.deepStrictEqual(texts(planEnts({ dims }, [pipe])), ["↗ 1.00%  1:100"]);
  assert.deepStrictEqual(texts(planEnts({ dims }, [])), ["?"]);
});

// ── Canonical engine ──────────────────────────────────────────────────
const wall = { id: "wall-a", type: "wall", params: { start: [0, 0], end: [6, 0], elevation: 0 } };
const pipeEl = { id: "pipe-1", type: "pipe", params: { start: [0, 0], end: [10, 0], elevation: 3, endElevation: 3.2 } };
const cdim = (patch) => ({
  id: "d1", viewId: "v1", styleId: "bim-aligned", offsetMm: 12, createdAt: 0, ...patch,
});
t("canonical spot coordinate labels model frame; elevation live from level", () => {
  const ctx = { levels: [{ id: "lvl-1", name: "L1", elevation: 3 }] };
  const elev = eng.resolveDimension(cdim({
    kind: "spot-elevation", ref1: refs.makeReference("level", "lvl-1"),
  }), [wall], 100, ctx);
  assert.strictEqual(elev.text, "EL 3000");
  const coord = eng.resolveDimension(cdim({
    kind: "spot-coordinate",
    ref1: refs.makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
  }), [wall], 100, ctx);
  assert.ok(/\(model\)$/.test(coord.text), coord.text);
  assert.ok(coord.text.startsWith("X 6000"), coord.text);
});
t("canonical spot slope is live; flat and slope-less are honest", () => {
  const dim = cdim({
    kind: "spot-slope",
    ref1: refs.makeReference("element-center", "pipe-1"),
  });
  let r = eng.resolveDimension(dim, [pipeEl], 100);
  assert.strictEqual(r.text, "↗ 2.00%  1:50");
  const flat = { ...pipeEl, params: { ...pipeEl.params, endElevation: 3 } };
  r = eng.resolveDimension(dim, [flat], 100);
  assert.strictEqual(r.text, "→ 0.00%");
  const noSlope = { ...pipeEl, params: { start: [0, 0], end: [10, 0], elevation: 3 } };
  r = eng.resolveDimension(dim, [noSlope], 100);
  assert.strictEqual(r.text, "?", "slope data gone reads ?, not frozen");
});

// ── DOM surfaces (static scans) ───────────────────────────────────────
t("plan workspace: spot/slope placement binds and is undoable", () => {
  const panel = read("src/features/plan-view-panel.ts");
  assert.ok(panel.includes("spotElementId: picked.elementId"));
  assert.ok(panel.includes("spotLevelId: selected?.id"));
  assert.ok(panel.includes('recordDims(planDimStyle === "elevation" ? "Place spot elevation"'));
  assert.ok(panel.includes("slopeElementId: hit.element"));
  assert.ok(panel.includes("planSpotLabel(") && panel.includes("planSlopeLabel("));
});
t("plan workspace: text leader placement, note properties, type picker", () => {
  const panel = read("src/features/plan-view-panel.ts");
  assert.ok(panel.includes("planTextLeaderTarget"));
  assert.ok(panel.includes("typeId: activeTextTypeId"));
  assert.ok(panel.includes("function renderNoteProperties"));
  assert.ok(panel.includes("planNoteLeaderFor"));
  assert.ok(panel.includes('"Add leader…"') && panel.includes('"Remove leader"'));
  assert.ok(panel.includes("openTextTypesDialog"));
  assert.ok(panel.includes('makeGroup("Text", textTypeSelect, textTypesBtn, textLeaderLabel)'));
});
t("views panel + tools: text type picker, leader two-click, note menu", () => {
  const vp = read("src/features/views-panel.ts");
  assert.ok(vp.includes("setPendingNoteType") && vp.includes("setPendingNoteLeader"));
  assert.ok(vp.includes("openTextTypesDialog"));
  const tools = read("src/modules/views/tools.ts");
  assert.ok(tools.includes("pendingNoteLeaderTarget"));
  assert.ok(tools.includes("typeId: type.id"));
  const inter = read("src/modules/views/annotation-interactions.ts");
  assert.ok(inter.includes('"Edit text…"') && inter.includes('"Remove leader"'));
  assert.ok(inter.includes("openTextTypesDialog"));
});
t("ribbon, persistence, layer, renderers carry the wave", () => {
  const ribbon = read("src/shell/ribbon.ts");
  assert.ok(ribbon.includes('"Text Types"') && ribbon.includes("text-types-dialog"));
  const providers = read("src/modules/projects/module-state-providers.ts");
  assert.ok(providers.includes('registerModuleState("textTypes"'));
  const layer = read("src/modules/views/annotation-layer.ts");
  assert.ok(layer.includes("setSpotSurveyLookup"));
  assert.ok(layer.includes("leaderEntities("));
  assert.ok(layer.includes("{ levels: getLevels(), hiddenKeys:"), "spot ctx + Wave 4 hidden keys");
  const svg = read("src/modules/views/renderers/svg.ts");
  assert.ok(svg.includes('el.setAttribute("font-weight", "700")'));
  assert.ok(svg.includes("widthFactor"));
  const pdf = read("src/modules/export/pdf.ts");
  assert.ok(pdf.includes("HelveticaBoldOblique"));
  assert.ok(pdf.includes("firstBaseline"), "PDF multi-line text");
  const dicts = read("src/core/i18n-dicts.ts");
  assert.ok(dicts.includes('"Text Types":'), "Arabic entry for Text Types");
});
t("VG: spot records draw under Dimensions (documented reuse)", () => {
  const spotSrc = read("src/modules/views/spot-annotations.ts");
  assert.ok(/Dimensions annotation category/.test(spotSrc));
  const geomSrc = read("src/modules/views/plan-annotation-geometry.ts");
  assert.ok(geomSrc.includes('d.style === "elevation" || d.style === "coordinate"'));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
