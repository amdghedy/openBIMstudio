/**
 * Views-panel annotation interaction wiring tests (Batch 0b fix 5).
 *
 * Regression locked here: attachAnnotationInteractions and
 * bootAnnotationStore were imported by the Views panel with zero call
 * sites, so canonical dimensions/tags placed from the panel toolbar
 * were write-once — no select, no drag, no delete, no rotate. The
 * interactions are now attached in renderCurrent for plan/RCP views.
 * bootAnnotationStore stays unwired on purpose: annotations persist in
 * the project file, and its global localStorage snapshot would
 * resurrect another project's annotations into the open one.
 *
 * Static source assertions (house style) plus unit tests of the pure
 * drag arithmetic in annotation-drag-math.ts.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const panel = read("src/features/views-panel.ts");
const sheets = read("src/features/sheets-2d-panel.ts");
const interactions = read("src/modules/views/annotation-interactions.ts");
const store = read("src/modules/views/annotation-store.ts");
const defaultShortcuts = read("src/shell/default-shortcuts.ts");
const registry = read("src/features/shortcuts.ts");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "anndrag-"));
execSync(
  `npx tsc src/modules/views/annotation-drag-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const math = require(path.join(out, "annotation-drag-math.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} !~= ${b}`);

// ── drag arithmetic (pure) ────────────────────────────────────────────
t("dimension drag converts px through worldPerPx and view scale to paper mm", () => {
  // 10 px * 0.01 m/px = 0.1 m world; at 1:50 that is 2 paper mm.
  near(math.dimensionOffsetFromDrag(400, 10, 0.01, 50), 402);
  near(math.dimensionOffsetFromDrag(400, -10, 0.01, 50), 398);
  near(math.dimensionOffsetFromDrag(400, 0, 0.01, 50), 400);
});

t("dimension drag clamps at ±2000 paper mm", () => {
  assert.strictEqual(math.dimensionOffsetFromDrag(1900, 100000, 1, 50), 2000);
  assert.strictEqual(math.dimensionOffsetFromDrag(-1900, -100000, 1, 50), -2000);
  assert.strictEqual(math.DIM_OFFSET_LIMIT_MM, 2000);
});

t("tag drag converts to paper mm, screen-down is world-down", () => {
  // worldToPaper at 1:100 is 10; dx 5px*0.02=0.1m -> +1mm.
  // dy -3px (drag up) -> z offset grows: 20 + 0.6.
  const [x, z] = math.tagOffsetFromDrag([10, 20], 5, -3, 0.02, 100);
  near(x, 11);
  near(z, 20.6);
  const [x2, z2] = math.tagOffsetFromDrag([10, 20], 0, 5, 0.02, 100);
  near(x2, 10);
  near(z2, 19);
});

t("note drag moves in world metres", () => {
  const [x, z] = math.notePositionFromDrag([1, 2], 10, 5, 0.01);
  near(x, 1.1);
  near(z, 1.95);
});

// ── Views panel wiring ────────────────────────────────────────────────
t("attachAnnotationInteractions is called in the render path, gated plan/rcp", () => {
  const render = panel.slice(panel.indexOf("async function renderCurrentOnce(): Promise<void> {"));
  const append = render.indexOf("canvasHost.appendChild(svg)");
  // The same gate string also selects the scene generator earlier in the
  // function; the interaction gate is the one after the SVG is appended.
  const gate = render.indexOf('view.kind === "plan" || view.kind === "rcp"', append);
  const attach = render.indexOf("attachAnnotationInteractions({");
  assert.ok(append >= 0 && gate > append, "gate after appendChild");
  assert.ok(attach > gate, "attach inside the plan/rcp gate");
});

t("bootAnnotationStore is neither imported nor called by the panel", () => {
  assert.ok(!/import[^;]*bootAnnotationStore/.test(panel), "no boot import");
  assert.ok(!/bootAnnotationStore\s*\(/.test(panel), "no boot call");
});

t("isActive gates on panel visibility and the select tool; onCommit invalidates sheets", () => {
  assert.ok(panel.includes('visible && toolState.active === "select"'));
  assert.ok(panel.includes("isActive: annotationInteractionsActive"));
  assert.ok(panel.includes("onCommit: commitAnnotations"));
  assert.ok(panel.includes("onRerender: rerenderAnnotations"));
  const commit = panel.slice(panel.indexOf("const commitAnnotations"), panel.indexOf("const annotationInteractionsActive"));
  assert.ok(commit.includes("sheets2dPanel"), "commit reaches the sheets panel");
  assert.ok(commit.includes("invalidateCache"), "commit invalidates cached sheet scenes");
});

t("renderCurrent coalesces overlapping renders (drag mousemove storm)", () => {
  assert.ok(panel.includes("renderInFlight") && panel.includes("renderQueued"));
  const wrapper = panel.slice(panel.indexOf("async function renderCurrent()"), panel.indexOf("async function renderCurrentOnce"));
  assert.ok(wrapper.includes("await renderCurrentOnce()"));
  assert.ok(wrapper.includes("while (renderQueued)"), "queued render re-runs with fresh state");
});

t("selection overlay drawn for the current view; selection cleared on switch and close", () => {
  assert.ok(panel.includes("drawAnnotationSelection(svg, view)"));
  const draw = panel.slice(panel.indexOf("function drawAnnotationSelection"));
  assert.ok(draw.includes("getSelection()") && draw.includes("annotationBounds(view, sel)"));
  assert.ok(draw.includes("sel.viewId !== view.id"), "overlay only in its own view");
  assert.ok(draw.includes("stroke-dasharray"), "dashed overlay");
  const setView = panel.slice(panel.indexOf("function setCurrentView"), panel.indexOf("function refreshToolbar"));
  assert.ok(setView.includes("clearSelection()"), "view switch clears selection");
  const close = panel.slice(panel.indexOf("export function closeViewsPanel"));
  assert.ok(close.includes("clearSelection()"), "panel close clears selection");
  const toggle = panel.slice(panel.indexOf("export function toggleViewsPanel"), panel.indexOf("export function openViewsPanel"));
  assert.ok(toggle.includes("if (!visible) clearSelection()"), "toggle-hide clears selection");
});

// ── Sheets panel invalidation ─────────────────────────────────────────
t("sheets panel subscribes to annotation changes and invalidates its caches", () => {
  assert.ok(/import \{ onAnnotationChange \} from "\.\.\/modules\/views\/annotation-store"/.test(sheets));
  const setup = sheets.slice(sheets.indexOf("export function setupSheets2dPanel"));
  const sub = setup.indexOf("onAnnotationChange(() => { invalidateSceneCaches(); if (visible) scheduleRender(); });");
  assert.ok(sub >= 0, "subscription mirrors the revision-cloud line");
});

// ── Interaction internals ─────────────────────────────────────────────
t("window drag listeners register on mousedown and are removed on mouseup", () => {
  const attach = interactions.slice(interactions.indexOf("export function attachAnnotationInteractions"));
  const mousedown = attach.indexOf('svg.addEventListener("mousedown"');
  const addMove = attach.indexOf('window.addEventListener("mousemove", onMove)');
  assert.ok(mousedown >= 0 && addMove > mousedown, "mousemove registered inside mousedown, not bare in attach");
  assert.strictEqual(attach.split('window.addEventListener("mousemove"').length - 1, 1, "exactly one registration site");
  assert.ok(attach.includes('window.removeEventListener("mousemove", onMove)'));
  assert.ok(attach.includes('window.removeEventListener("mouseup", onUp)'));
});

t("drag uses worldPerPx cached at mousedown, never the replaced SVG", () => {
  assert.ok(interactions.includes("worldPerPx: p.worldPerPx"), "cached in the drag candidate");
  const onMove = interactions.slice(
    interactions.indexOf("const onMove"),
    interactions.indexOf("const onUp"),
  );
  assert.ok(!onMove.includes("svgPointToWorld"), "no geometry read off the detached SVG");
  assert.ok(!onMove.includes("getBoundingClientRect"), "no rect read mid-drag");
  assert.ok(onMove.includes("candidate.worldPerPx"));
  assert.ok(!onMove.includes("onCommit"), "no sheet invalidation per mousemove");
});

t("isActive and view-only/review guards stand down mousedown, menu and Delete key", () => {
  assert.ok(interactions.includes("return isViewOnly() || isReviewMode()"));
  assert.ok(interactions.includes("if (ev.button !== 0 || !active() || editingBlocked()) return;"));
  const menu = interactions.slice(interactions.indexOf('svg.addEventListener("contextmenu"'));
  assert.ok(menu.includes("if (!active()) return;"));
  assert.ok(menu.includes("editingBlocked()"), "no edit menu while view-only/review");
  const key = interactions.slice(
    interactions.indexOf("export function annotationDeleteClaimed"),
    interactions.indexOf("// ── Attach"),
  );
  assert.ok(key.includes("latestIsActive"), "claim reads the latest isActive");
  assert.ok(key.includes("isContentEditable"), "key handler spares editable targets");
  assert.ok(/input\|textarea\|select/.test(key), "key handler spares form fields");
  assert.ok(key.includes("editingBlocked()"));
});

t("select/drag click is suppressed so the tool click cannot run underneath", () => {
  assert.ok(interactions.includes("suppressClickUntil = Date.now() + 500"));
  const click = interactions.slice(
    interactions.indexOf('svg.addEventListener("click"'),
    interactions.indexOf('svg.addEventListener("contextmenu"'),
  );
  assert.ok(click.includes("Date.now() < suppressClickUntil"));
  assert.ok(click.includes("ev.stopPropagation()"));
  assert.ok(click.includes("clearSelection()"), "click on empty canvas still clears");
});

t("context-menu delete and Delete key share one history path; menu edits commit", () => {
  assert.ok(interactions.split("deleteWithHistory(ref").length - 1 >= 2, "both delete entry points");
  for (const label of ["Delete annotation", "Rotate tag", "Add tag leader", "Remove tag leader", "Reset dimension offset", "Move annotation"]) {
    assert.ok(interactions.includes(`"${label}"`), `history label ${label}`);
  }
  const commit = interactions.slice(
    interactions.indexOf("function commitMutation"),
    interactions.indexOf("function captureForUndo"),
  );
  assert.ok(commit.includes("onCommit?.()"), "committed mutations notify");
  assert.ok(commit.includes("history.push"), "committed mutations are undoable");
});

t("hit test measures distance to drawn geometry, not the AABB centre", () => {
  assert.ok(!interactions.includes("(bb.minX + bb.maxX) / 2"), "AABB-centre hijack removed");
  assert.ok(interactions.includes("function entityDistance"));
  assert.ok(interactions.includes("distToSegment"));
  const hit = interactions.slice(
    interactions.indexOf("function hitTest"),
    interactions.indexOf("function svgPointToWorld"),
  );
  assert.ok(hit.includes("entityDistance(e, worldX, worldZ, view.scale)"));
  assert.ok(hit.includes("d <= tolerance"), "nearest geometry within tolerance wins");
});

t("annotationBounds is exported for the selection overlay", () => {
  assert.ok(interactions.includes("export function annotationBounds(view: ViewDef, ref: AnnotationRef)"));
});

// ── Annotation store ──────────────────────────────────────────────────
t("deleteAnnotation no longer writes the orphan global localStorage snapshot", () => {
  const del = store.slice(
    store.indexOf("export function deleteAnnotation"),
    store.indexOf("function removeNoteById"),
  );
  assert.ok(!/^\s*saveToLocalStorage\(\);/m.test(del), "orphan LS write removed");
  assert.ok(del.includes("emit()"), "change still emitted");
});

// ── Delete key vs the shortcut registry (live-proof bug A) ───────────
// The registry listens capture-phase and stopImmediatePropagation()s, so
// the bubble-phase annotation listener never saw Delete (Backspace was
// unclaimed and worked). The fix uses the registry's own `when`
// context: delete-annotation registers ahead of delete-selection and
// claims the key only while the panel is active with a selection.
t("delete-annotation claims Delete/Backspace ahead of delete-selection via when", () => {
  const ann = defaultShortcuts.indexOf('id: "delete-annotation"');
  const annBs = defaultShortcuts.indexOf('id: "delete-annotation-backspace"');
  const sel = defaultShortcuts.indexOf('id: "delete-selection"');
  assert.ok(ann >= 0 && annBs > ann && sel > annBs,
    "annotation shortcuts registered before delete-selection (matchExact: first passing when wins)");
  const block = defaultShortcuts.slice(ann, sel);
  assert.strictEqual(block.split("when: annotationDeleteClaimed").length - 1, 2,
    "both keys gated on the annotation claim");
  assert.ok(block.includes('keys: "delete"') && block.includes('keys: "backspace"'));
  assert.strictEqual(block.split("deleteSelectedAnnotation()").length - 1, 2,
    "both keys run the one history delete path");
  // delete-selection itself is untouched: no when, element path as before.
  const selBlock = defaultShortcuts.slice(sel, defaultShortcuts.indexOf("/* ── Modal gizmo"));
  assert.ok(!selBlock.includes("when:"), "delete-selection stays unconditional fallback");
  assert.ok(selBlock.includes("deleteSelectedElement"));
  // Registry mechanics the ordering relies on.
  assert.ok(registry.includes('window.addEventListener("keydown", this.onKeyDown, true)'),
    "registry is capture-phase");
  assert.ok(registry.includes("e.stopImmediatePropagation()"),
    "registry fire stops downstream listeners (no double-delete)");
  const match = registry.slice(registry.indexOf("private matchExact"), registry.indexOf("private matchLonger"));
  assert.ok(match.includes("if (s.when && !s.when()) continue;"),
    "matchExact skips shortcuts whose when fails");
});

t("annotationDeleteClaimed requires attach + active + selection, spares fields and blocked editing", () => {
  const claim = interactions.slice(
    interactions.indexOf("export function annotationDeleteClaimed"),
    interactions.indexOf("export function deleteSelectedAnnotation"),
  );
  assert.ok(claim.includes("if (!latestOnRerender) return false;"), "no attach, no claim");
  assert.ok(claim.includes("latestIsActive && !latestIsActive()"), "panel hidden/tool armed: no claim");
  assert.ok(claim.includes("editingBlocked()"), "view-only/review: no claim");
  assert.ok(claim.includes("document.activeElement"), "form-field focus checked");
  assert.ok(/input\|textarea\|select/.test(claim), "select spared too (registry only spares input/textarea)");
  assert.ok(claim.includes("return getSelection() !== null;"), "selection required");
  const del = interactions.slice(
    interactions.indexOf("export function deleteSelectedAnnotation"),
    interactions.indexOf("function installKeyHandler"),
  );
  assert.ok(del.includes("if (!annotationDeleteClaimed()) return false;"),
    "delete re-checks the claim (handler cannot fire unclaimed)");
  assert.ok(del.includes("deleteWithHistory(ref, latestOnRerender, latestOnCommit ?? undefined)"),
    "history + onCommit path, same as context menu");
  // No capture-phase racing in the fallback listener.
  const fallback = interactions.slice(
    interactions.indexOf("function installKeyHandler"),
    interactions.indexOf("// ── Attach"),
  );
  assert.ok(!fallback.includes(", true)"), "fallback stays bubble-phase");
  assert.ok(fallback.includes("deleteSelectedAnnotation()"), "fallback shares the claim+delete path");
});

console.log(`\n=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
