/**
 * Section markers in the plan (documented limitation: plan-annotations —
 * "the section cut line is stored on the created view but is not drawn as a
 * section marker in the plan").
 *
 * The callout model and its renderer already existed; nothing ever created a
 * callout, and the annotation store did not persist them. This suite pins the
 * behaviour that closes the gap: a real callout model (compiled from the real
 * TypeScript), the tool wiring that creates one when a section is drawn, and
 * the persistence path that keeps it after a reload.
 */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const assert = require("assert");

const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };
const tAsync = async (name, fn) => { try { await fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const OUT = fs.mkdtempSync(path.join(ROOT, ".section-marker-"));
fs.writeFileSync(path.join(OUT, "package.json"), JSON.stringify({ type: "module" }));
execSync(
  // annotations.ts imports the annotation store (it marks the store changed), so
  // the compile has to name it too: a single-file compile emits the import but
  // not the module it points at, and the import then fails at load.
  `npx tsc src/modules/views/annotations.ts src/modules/views/annotation-store.ts --outDir "${OUT}" --module es2020 --target es2020 --moduleResolution node --skipLibCheck`,
  { cwd: ROOT, stdio: "inherit" },
);
// The compile keeps the source's extensionless relative specifiers, and Node's
// ESM resolver needs the extension: annotations.ts imports the annotation store
// as "./annotation-store" (it marks the store changed), so the emitted import
// fails to resolve without this. Before #883 annotations.ts had only type
// imports, which are erased, so nothing ever asked.
const addJsExtensions = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { addJsExtensions(p); continue; }
    if (!e.name.endsWith(".js")) continue;
    const src = fs.readFileSync(p, "utf8");
    const fixed = src.replace(/(from\s+["'])(\.{1,2}\/[^"']*?)(["'])/g, (m, a, spec, b) =>
      /\.(js|json|mjs|cjs)$/.test(spec) ? m : `${a}${spec}.js${b}`);
    if (fixed !== src) fs.writeFileSync(p, fixed);
  }
};
addJsExtensions(OUT);
const findFile = (d, n) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { const r = findFile(p, n); if (r) return r; }
    else if (e.name === n) return p;
  }
  return null;
};
const annotationsJs = findFile(OUT, "annotations.js");
assert.ok(annotationsJs, "compiled annotations.js not found");

const callout = (over = {}) => ({
  id: "c1", viewId: "view-plan", start: [0, 0], end: [5, 0], direction: "right",
  label: "A", linkedViewId: "view-section", color: "#dc2626", createdAt: 1, ...over,
});

(async () => {
  const A = await import(pathToFileURL(annotationsJs).href);

  await tAsync("a fresh view labels its first marker A, then B", async () => {
    assert.strictEqual(A.nextCalloutLabel("view-plan"), "A");
    A.addCallout(callout());
    assert.strictEqual(A.nextCalloutLabel("view-plan"), "B");
    // A second view counts on its own.
    assert.strictEqual(A.nextCalloutLabel("view-other"), "A");
  });

  await tAsync("callouts are stored per view, with their geometry and link", async () => {
    A.setCallouts("view-plan", []);
    A.addCallout(callout());
    const list = A.getCallouts("view-plan");
    assert.strictEqual(list.length, 1);
    assert.deepStrictEqual(list[0].start, [0, 0]);
    assert.deepStrictEqual(list[0].end, [5, 0]);
    assert.strictEqual(list[0].linkedViewId, "view-section");
    assert.deepStrictEqual(A.getCallouts("view-other"), []);
  });

  await tAsync("a marker can be flipped, relabelled and removed", async () => {
    A.setCallouts("view-plan", [callout()]);
    assert.strictEqual(A.updateCallout("view-plan", "c1", { direction: "left", label: "C" }), true);
    const [c] = A.getCallouts("view-plan");
    assert.strictEqual(c.direction, "left");
    assert.strictEqual(c.label, "C");
    assert.strictEqual(A.updateCallout("view-plan", "nope", { label: "Z" }), false);
    A.removeCallout("view-plan", "c1");
    assert.deepStrictEqual(A.getCallouts("view-plan"), []);
  });

  t("drawing a section creates a marker in the plan, linked to the new view", () => {
    const src = read("src/modules/views/tools.ts");
    // The click branch, not the kind-gate refusal that also names the
    // tool (Batch 3 Wave 2 added a section-specific gate message).
    const at = src.indexOf('if (this.active === "section-line")');
    assert.ok(at > 0, "section-line branch missing");
    const branch = src.slice(at, at + 2200);
    assert.ok(/const markerViewId = viewId;/.test(branch), "the marker binds to the plan on screen, named by the caller");
    assert.ok(!/firstPlanViewId/.test(src), "no first-plan fallback: an empty view id is refused, not rebound");
    assert.ok(/nextCalloutLabel\(markerViewId, planMarkers\)/.test(branch), "label must count canonical and plan-workspace markers");
    assert.ok(/createView\("section", `Section \$\{label\}`\)/.test(branch), "the view must be named after its marker");
    assert.ok(/sectionMarkerOwner !== "caller"\) addCallout\(\{/.test(branch), "canonical marker only when the caller does not own the record (one marker per cut)");
    assert.ok(/viewId: markerViewId,/.test(branch), "the marker belongs to the plan view the user drew in");
    assert.ok(/linkedViewId: sv\.id/.test(branch), "the marker must point at the section view it created");
    assert.ok(/direction: sv\.section\?\.lookDir/.test(branch), "marker arrows must match the section's look direction");
  });

  t("the annotation store persists markers and restores them", () => {
    const src = read("src/modules/views/annotation-store.ts");
    assert.ok(/callouts\?: SectionCallout\[\]/.test(src), "payload must carry markers");
    // Batch 2b item 8: serialize sweeps every record (allCallouts),
    // incl. orphan-view markers the listViews() loop silently dropped.
    assert.ok(/callouts: allCallouts\(\)/.test(src), "serialize must include markers");
    assert.ok(/for \(const c of data\.callouts \?\? \[\]\)/.test(src), "deserialize must read markers, tolerating old payloads");
    assert.ok(/clearAllCanonicalAnnotations\(\)/.test(src), "deserialize must clear stale markers first (incl. orphans)");
    assert.ok(/setCallouts\(viewId, arr\)/.test(src), "deserialize must restore markers per view");
  });


  t("the plan canvas draws the markers it stored", () => {
    const src = read("src/features/plan-view-panel.ts");
    assert.ok(/const planCallouts: PlanCallout\[\] = \[\]/.test(src), "the plan keeps its own marker list");
    assert.ok(/callouts: planCallouts/.test(src), "markers must be part of the plan's annotation snapshot");
    // The stored marker also carries the plan view it belongs to, so a viewId
    // line may come before the fields the tool reported; those fields must
    // still be the tool's, not re-derived here.
    assert.ok(/planCallouts\.push\(\{\s*\n\s*viewId: result\.sectionMarker\.viewId,\s*\n\s*start: result\.sectionMarker\.start/.test(src), "the pick handler must store the marker the tool reported, bound to its view");
    assert.ok(/sectionMarkerOwner: "caller"/.test(src), "the plan canvas owns its marker record; tools must not write a second one");
    assert.ok(/recordAnno\(`Section \$\{result\.sectionMarker\.label\}`/.test(src), "placing a marker must be undoable like other annotations");
    const at = src.indexOf("-- Section markers: drawn where the section was cut");
    assert.ok(at > 0, "the plan renderer must draw section markers");
    const block = src.slice(at, at + 5000);
    assert.ok(/for \(const c of catVis\("Sections"\) \? planCallouts : \[\]\)/.test(block),
      "markers must come from the plan's own list only when Sections is visible");
    assert.ok(/if \(!annoInView\(c, annoView\)\) continue;/.test(block), "markers must belong to this view");
    assert.ok(/createElementNS\(SVGNS, "line"\)/.test(block), "the cut line must be drawn");
    assert.ok(/createElementNS\(SVGNS, "circle"\)/.test(block), "each end must carry a label bubble");
    assert.ok(/lab\.textContent = c\.label/.test(block), "the marker letter must be drawn");
  });

  t("the tool reports the marker it created so the canvas can draw it", () => {
    const src = read("src/modules/views/tools.ts");
    assert.ok(/sectionMarker\?:/.test(src), "the click result must carry the marker");
    assert.ok(/sectionMarker: \{\s*\n\s*viewId: markerViewId,/.test(src), "the marker must name its plan view");
  });

  t("the caller names the plan view; the tool never guesses one", () => {
    const tools = read("src/modules/views/tools.ts");
    assert.ok(!/firstPlanViewId/.test(tools), "the tool must not rebind to the first plan in the store");
    assert.ok(/No active view/.test(tools), "an empty view id is refused honestly");
    const panel = read("src/features/plan-view-panel.ts");
    assert.ok(/toolState\.click\(w\.x, w\.z, annoSourceViewId\(\)/.test(panel), "the plan canvas forwards the annotation source (primary for a dependent, Batch 2b)");
  });

  t("the plan renderer draws markers (line, arrows, label)", () => {
    const src = read("src/modules/views/annotation-layer.ts");
    const at = src.indexOf("for (const callout of planLike && catVisible(\"Sections\") ? getCallouts(sourceId) : [])");
    assert.ok(at >= 0, "the layer must read this view's markers only when Sections is visible");
    const block = src.slice(at, at + 2000);
    assert.ok(/kind: "line"/.test(block), "the cut line must be drawn");
    assert.ok(/Direction arrows at both ends/.test(block), "both ends must carry direction arrows");
    assert.ok(/callout\.label/.test(block), "the marker must show its label");
  });

  console.log(`\nsection-marker-plan: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
