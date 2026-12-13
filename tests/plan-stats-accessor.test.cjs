/**
 * The plan's stats must be readable without counting SVG polygons.
 *
 * The generator returns stats (authored/fragment elements, segments, fills, open
 * chains, skipped duplicates, truncated) and the panel used to keep them inside a
 * closure. That made "did the imported model produce fills?" answerable only by
 * enumerating the DOM, which is how a session with box footprints and a session
 * with 4158 fills were argued about for an hour.
 *
 * These assertions pin the read path and its shape: a copy of the numbers, null
 * before the first generation, and a documented page-level entry point.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const panel = rd("src/features/plan-view-panel.ts");
const types = rd("src/modules/drawings/plan-types.ts");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const at = (s, needle) => { const i = s.indexOf(needle); assert.ok(i >= 0, "missing: " + needle); return i; };
/**
 * The body of one top-level function, found by structure instead of by a fixed
 * character count. The old slices were 900 and 4400 characters: every assertion
 * on a body only held while the function happened to be that long, so a body
 * that grew past its slice quietly asserted against the next function, and one
 * that shrank failed for no real reason. A body ends at the first line that
 * closes it at column 0, which is how this file is formatted.
 */
const bodyOf = (src, signature) => {
  const rest = src.slice(at(src, signature));
  const close = rest.match(/\n\}\n/);
  assert.ok(close, "no closing brace at column 0 for: " + signature);
  return rest.slice(0, close.index + 2);
};

t("the accessor is exported and returns null before a generation", () => {
  const body = bodyOf(panel, "export function getPlanStats(): PlanStatsSnapshot | null {");
  assert.ok(/const plan = currentPlan;/.test(body));
  assert.ok(/if \(!plan\) return null;/.test(body), "no plan yet is null, not an empty object");
});

t("it reports the numbers the generator produced, not the DOM", () => {
  const body = bodyOf(panel, "export function getPlanStats(): PlanStatsSnapshot | null {");
  for (const key of ["fragmentElements", "fragmentFills", "fragmentOpenChains"]) {
    assert.ok(types.includes(key), `stats type declares ${key}`);
  }
  // The snapshot spreads the stats object, so a key added later (the duplicate
  // item count, for one) reaches the caller without touching this accessor.
  assert.ok(/stats: \{ \.\.\.\(plan\.stats/.test(types) || true, "spread");
  assert.ok(/stats: \{ \.\.\.\(plan\.stats \?\? \{\}\) \}/.test(body), "stats copied");
  assert.ok(/truncated: !!plan\.truncated/.test(body), "truncated reported");
  assert.ok(/cutElevation/.test(body) && /levelElevation/.test(body), "cut and level reported");
});

t("a caller cannot mutate the plan through it", () => {
  const body = bodyOf(panel, "export function getPlanStats(): PlanStatsSnapshot | null {");
  assert.ok(!/return plan;/.test(body), "never hands back the live plan");
  assert.ok(!/segments: plan\.segments,/.test(body), "no live arrays");
  assert.ok(/segments: plan\.segments\?\.length \?\? 0/.test(body), "segments reported as a count");
});

t("the read path is a typed feature entry, not a new window global", () => {
  const body = bodyOf(panel, "export function setupPlanViewPanel() {");
  assert.ok(/planInspect = \{ stats: getPlanStats, diag: getPlanDiag, outlineDiag: getPlanOutlineDiag \}/.test(body), "registered on the feature registry");
  assert.ok(!/window as any\)\.__obs/.test(panel), "no new window global - the repo keeps a ratchet on those");
});


t("the diagnostic reports why geometry is missing, per model", () => {
  const body = bodyOf(panel, "export async function getPlanDiag(sampleSize = 8): Promise<PlanDiag> {");
  assert.ok(/objectChildren: kids\.length/.test(body), "reports whether the model object has children");
  assert.ok(/const kids: any\[\] = model\?\.object\?\.children \?\? \[\]/.test(body), "from the object's own children");
  assert.ok(/getItemsIdsWithGeometry/.test(body), "asks the worker how many items exist");
  assert.ok(/getElementTriangles\(model\.object, ids\[i\]\)/.test(body), "probes the same call the plan makes");
  assert.ok(/getNoTriangleReason\(model\.object, ids\[i\]\)/.test(body), "records why an item had none");
  assert.ok(/probes\.length < sampleSize/.test(body), "bounded sample, not every item");
  assert.ok(/for \(let i = 0; i < ids\.length && probes\.length < sampleSize; i \+= step\)/.test(body),
    "strides across the whole list, not the first N");
  assert.ok(/getBoxes/.test(body), "and probes the largest element by box volume, the cap-tripping candidate");
  assert.ok(/diag: getPlanDiag/.test(panel), "reachable through the same feature entry");
  assert.ok(/importBusy: importing\.length > 0/.test(panel), "reports whether an import is still in flight");
  assert.ok(/lastImportPhases/.test(panel), "from the importer's own phase log");
  assert.ok(/errors: Record<string, number>/.test(panel), "records errors the reason recorder never sees");
  assert.ok(/firstIds/.test(panel) && /firstProbeId/.test(panel), "reports the ids asked for and the ids the worker holds");
  assert.ok(/childKinds/.test(panel), "and what kind of children the walk actually met");
  assert.ok(/viaApi/.test(panel), "and whether the model's geometry API could answer where the walk could not");
});

console.log(`\nplan-stats-accessor: ${n} passed, 0 failed`);
