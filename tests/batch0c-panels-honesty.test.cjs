#!/usr/bin/env node
/**
 * Batch 0c — panels honesty: no command may claim success and do nothing.
 *
 * Pins, per surface:
 *  1. Batch 3 Wave 1 flipped this: drafting / legend views have
 *     generators and authoring, so creation menus offer them; detail
 *     is callout-created only and stored-3d still has no 2D generator,
 *     so neither is offered bare. Existing saved views of every kind
 *     still list and open.
 *  2. Project Browser Duplicate of a stored view: since Batch 2 Wave 3
 *     the menu offers all three flavours (plain / with detailing /
 *     dependent) and the plain-duplicate toast still says annotations
 *     were not copied.
 *  3. VG Detail Level is disabled (no renderer reads it); category
 *     Transparent was labelled 3D-only until Batch 4 Wave 1 made 2D render it.
 *  4. Batch Plot seeds identity from the current project, invents none in
 *     fallbacks, plots schedule viewports, and refuses an empty plot.
 *  5. Project template notes admit what each choice seeds (Batch 8 Wave 4).
 *  6. Schedules panel wires export/import to the store, honestly.
 *  7. View Tools Manager can apply/remove a scope box on plan views.
 *  8. Titleblock dialog says the edit applies to all sheets sharing it.
 *
 * Behavioural where the module is pure (menu/tree model, VG resolver,
 * schedule store — compiled with tsc and executed), static pins for the
 * DOM panels, in the house style.
 */
const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), assert = require("assert");
const os = require("os");

const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

/* ── Compile the pure modules and execute them ────────────────────────── */
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), "batch0c-"));
process.on("exit", () => { try { fs.rmSync(OUT, { recursive: true, force: true }); } catch { /* best effort */ } });
fs.writeFileSync(path.join(OUT, "package.json"), JSON.stringify({ type: "commonjs" }));
execSync(
  `npx tsc src/features/project-browser-menu.ts src/features/project-browser-tree.ts ` +
  `src/modules/view-templates/vg-apply.ts src/modules/schedules/schedule-store.ts ` +
  `--outDir "${OUT}" --module commonjs --target es2020 --moduleResolution node --skipLibCheck`,
  { cwd: ROOT, stdio: "pipe" },
);
const findJs = (name) => {
  const hits = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === name) hits.push(p);
    }
  };
  walk(OUT);
  assert.strictEqual(hits.length, 1, `compiled ${name} not found uniquely`);
  return hits[0];
};
const { menuItemsForNode } = require(findJs("project-browser-menu.js"));
const tree = require(findJs("project-browser-tree.js"));
const vg = require(findJs("vg-apply.js"));

// schedule-store persists to localStorage; stub it before requiring.
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const schedules = require(findJs("schedule-store.js"));

const node = (kind, id, label, meta) => ({ id, kind, label, icon: "·", ...(meta ? { meta } : {}) });
const ids = (items) => (items ?? []).map((i) => i.id);

/* ── 1. Empty view kinds are not creatable ────────────────────────────── */
t("creation menus offer drafting / legend / 3d-from-camera, never bare detail (Batch 1b)", () => {
  for (const [id, label] of [
    ["views-drafting", "Drafting Views"],
    ["views-legend", "Legends"],
    // Batch 1b: a 3D view is created from the current camera and
    // carries it in the project document, so creation is real.
    ["views-3d", "3D Views"],
  ]) {
    const items = menuItemsForNode(node("view-group", id, label));
    assert.ok(ids(items).includes("new-view"), `${label} must offer creation now`);
  }
  const detailItems = menuItemsForNode(node("view-group", "views-detail", "Detail Views"));
  assert.ok(!ids(detailItems).includes("new-view"), "Detail Views must not offer bare creation");
  assert.deepStrictEqual(
    [...tree.NON_CREATABLE_VIEW_KINDS].sort(),
    ["detail"],
  );
});

t("creatable kinds still offer New View (plan / rcp / section / elevation)", () => {
  for (const [id, label] of [
    ["views-plan", "Floor Plans"],
    ["views-rcp", "Ceiling Plans"],
    ["views-section", "Sections"],
    ["views-elevation", "Elevations"],
  ]) {
    assert.ok(ids(menuItemsForNode(node("view-group", id, label))).includes("new-view"), label);
  }
});

t("existing saved views of every kind still list in the tree (not vanished)", () => {
  const built = tree.buildProjectBrowserTree({
    links: [], savedViews: [], sheets: [], materials: [], families: [],
    groups: [], phases: [],
    views: [
      { id: "d1", kind: "detail", name: "Old Detail" },
      { id: "l1", kind: "legend", name: "Old Legend" },
      { id: "t1", kind: "3d", name: "Old 3D" },
    ],
  });
  const views = built.find((n) => n.id === "views");
  const groupIds = views.children.map((n) => n.id);
  for (const g of ["views-detail", "views-legend", "views-3d"]) {
    assert.ok(groupIds.includes(g), `${g} subgroup must still render for existing views`);
  }
  const detail = views.children.find((n) => n.id === "views-detail");
  assert.deepStrictEqual(detail.children.map((n) => n.label), ["Old Detail"]);
});

t("Views panel dropdown creates generator kinds plus 3d-from-camera (Batch 1b)", () => {
  const src = read("src/features/views-panel.ts");
  const m = src.match(/const kinds: ViewKind\[\] = \[([^\]]+)\]/);
  assert.ok(m, "kinds array not found");
  assert.strictEqual(m[1].replace(/\s+/g, ""), '"plan","rcp","section","elevation","3d","drafting","legend"');
  // Rendering goes through the one shared dispatch (Batch 3).
  assert.ok(/generateSceneForView\(view\)/.test(src), "shared dispatch must render the view");
});

t("Project Browser create action itself refuses bare detail; 3d captures the camera (defence in depth)", () => {
  const src = read("src/features/project-browser.ts");
  assert.ok(/NON_CREATABLE_VIEW_KINDS\.includes\(kind\)/.test(src));
  assert.ok(/Callout tool on a plan view/.test(src), "refusal must explain why");
  assert.ok(/kind === "3d"[\s\S]{0,400}saveCurrentView\(name\)/.test(src),
    "3D creation must capture the current camera, not create a bare view");
});

/* ── 2. Duplicate label ───────────────────────────────────────────────── */
t("stored-view Duplicate flavours are labelled for what they copy; other leaves stay plain", () => {
  const viewItems = menuItemsForNode(node("view-def", "viewdef-p1", "Level 0 Plan", { viewId: "p1" }));
  assert.strictEqual(viewItems.find((i) => i.id === "duplicate").label, "Duplicate view");
  assert.strictEqual(viewItems.find((i) => i.id === "duplicate-detailing").label, "Duplicate with Detailing");
  assert.strictEqual(viewItems.find((i) => i.id === "duplicate-dependent").label, "Duplicate as Dependent View");
  const sheetItems = menuItemsForNode(node("sheet", "sheet-s1", "A-101", { sheetId: "s1" }));
  assert.strictEqual(sheetItems.find((i) => i.id === "duplicate").label, "Duplicate");
  const src = read("src/features/project-browser.ts");
  assert.ok(/annotations not copied/.test(src), "duplicate toast must say annotations were not copied");
});

/* ── 3. VG dialog honesty ─────────────────────────────────────────────── */
t("VG Detail Level is enabled (Batch 1 made it real); Model Display is disabled with the reason", () => {
  // Flipped deliberately in Batch 1: detailLevel now scales stroke
  // weights in the plan/section/elevation generators + annotation
  // layer, so its select is live. modelDisplay is still applied by no
  // renderer, so IT is now the disabled-with-reason select.
  const src = read("src/modules/view-templates/vg-dialog.ts");
  assert.ok(/<select data-opt="detailLevel"(?! disabled)/.test(src), "detail level must be enabled");
  assert.ok(!/Detail level is not applied by any renderer yet/.test(src));
  assert.ok(/<select data-opt="modelDisplay" disabled/.test(src), "model display must be disabled");
  assert.ok(/Model display is not applied by any renderer yet/.test(src));
});

t("category Transparent is real in 2D and labelled with its opacity (Batch 4 Wave 1)", () => {
  const src = read("src/modules/view-templates/vg-dialog.ts");
  assert.ok(!src.includes("3D only"), "the 3D-only label is gone — 2D renders it now");
  assert.ok(src.includes("Draws at 35% opacity in 2D views (stroke and fill)"));
});

t("VG resolver carries category transparency (2D generators and 3D filter consume it)", () => {
  const state = {
    categoryOverrides: { Walls: { visible: true, halftone: false, transparent: true } },
    filters: [], showAnnotations: true, showModel: true,
    detailLevel: "medium", modelDisplay: "hiddenLine",
  };
  const r = vg.resolveElementVisibility({ id: "w1", type: "wall" }, state);
  assert.strictEqual(r.visible, true);
  assert.strictEqual(r.transparent, true, "category transparent must not be dropped by the resolver");
});

/* ── 4. Batch Plot honesty ────────────────────────────────────────────── */
t("batch plot defaults contain no invented identity", () => {
  const panel = read("src/features/batch-plot-panel.ts");
  const plotter = read("src/modules/export/batch-plotter.ts");
  for (const invented of [
    "OpenBIM Headquarters Project", "Ministry of Infrastructure",
    "Architecture &amp; Structure", "BIM Engineering Dept",
    "OPENBIM ARCHITECTURAL PROJECT", "ENTERPRISE CLIENT", "BIM Dept",
    "GENERAL ARCHITECTURE", "APPROVED FOR ISSUE", "REV: P01", '"P01"',
  ]) {
    assert.ok(!panel.includes(invented), `panel still invents: ${invented}`);
    assert.ok(!plotter.includes(invented), `plotter still invents: ${invented}`);
  }
});

t("batch plot panel seeds identity from the current project", () => {
  const panel = read("src/features/batch-plot-panel.ts");
  assert.ok(/getCurrentProject\(\)/.test(panel));
  assert.ok(/seedProjectName = project\?\.name/.test(panel));
  assert.ok(/seedClientName = project\?\.client/.test(panel));
  assert.ok(panel.includes('value="${esc(seedProjectName)}"'));
  assert.ok(panel.includes('value="${esc(seedClientName)}"'));
});

t("batch plotter dispatches schedule viewports to the schedule generator", () => {
  // Batch 3 Wave 1: through the shared dispatch, whose schedule case
  // is the schedule generator.
  const plotter = read("src/modules/export/batch-plotter.ts");
  assert.ok(/generateSceneForView\(v\)/.test(plotter));
  const idx = read("src/modules/views/generators/index.ts");
  assert.ok(/case "schedule":\s*\n\s*return generateScheduleScene\(view\)/.test(idx));
});

t("empty batch plot is blocked honestly in panel and plotter", () => {
  const panel = read("src/features/batch-plot-panel.ts");
  assert.ok(/Nothing to plot: this project has no sheets/.test(panel));
  assert.ok(/sheetIds: selectedIds,/.test(panel), "panel must pass the explicit selection, not undefined=all");
  const plotter = read("src/modules/export/batch-plotter.ts");
  assert.ok(/options\.sheetIds !== undefined/.test(plotter), "explicit empty selection must be honoured");
  assert.ok(/throw new Error\(\s*"Nothing to plot:/.test(plotter));
});

/* ── 5. Project template notes ────────────────────────────────────────── */
t("project template notes admit what each choice really seeds", () => {
  // Batch 8 Wave 4: Documentation now seeds the built-in starter and
  // Blank honestly starts empty; the remaining focus labels still
  // admit they are label only.
  const src = read("src/shell/home-screen.ts");
  const block = src.match(/const TEMPLATE_LABELS[\s\S]*?\n\};/);
  assert.ok(block, "TEMPLATE_LABELS not found");
  const notes = [...block[0].matchAll(/note: "([^"]+)"/g)].map((m) => m[1]);
  assert.strictEqual(notes.length, 5);
  assert.ok(/^Starts empty/.test(notes[0]), `blank note must be honest: ${notes[0]}`);
  for (const note of [notes[1], notes[2], notes[4]]) {
    assert.ok(/^Label only/.test(note), `note must be honest: ${note}`);
  }
  assert.ok(/^Seeds levels/.test(notes[3]) && /No model geometry/.test(notes[3]),
    `documentation note must name its seed: ${notes[3]}`);
  assert.ok(!src.includes("Views, sheets, schedules and production"));
});

/* ── 6. Schedule export/import ────────────────────────────────────────── */
t("schedules panel wires Export/Import to the store with honest outcomes", () => {
  const src = read("src/features/schedules-panel.ts");
  assert.ok(/exportSchedules,/.test(src) && /importSchedules,/.test(src), "store API must be imported");
  assert.ok(/new Blob\(\[exportSchedules\(\)\]/.test(src), "Export downloads the store JSON");
  assert.ok(/a\.download = "schedules\.json"/.test(src));
  assert.ok(/No saved schedules to export/.test(src), "empty export must not claim success");
  assert.ok(/input\.type = "file"/.test(src), "Import file-picks");
  assert.ok(/const count = importSchedules\(text\)/.test(src));
  assert.ok(/Import failed: no schedules imported/.test(src));
  assert.ok(/Imported \$\{count\} schedule/.test(src));
});

t("schedule store import rejects junk and counts only real definitions", () => {
  assert.strictEqual(schedules.importSchedules("not json"), 0);
  assert.strictEqual(schedules.importSchedules('{"name":"x"}'), 0, "non-array imports nothing");
  assert.strictEqual(schedules.importSchedules('[{"foo":1},{"name":"No columns"}]'), 0);
  const good = JSON.stringify([{ id: "sch-t1", name: "Doors", category: "IfcDoor", levelName: null, columns: [] }]);
  assert.strictEqual(schedules.importSchedules(good), 1);
  assert.strictEqual(schedules.listSavedSchedules().length, 1);
  assert.strictEqual(JSON.parse(schedules.exportSchedules())[0].name, "Doors");
});

/* ── 7. Scope box apply UI ────────────────────────────────────────────── */
t("view-tools-manager calls applyToView / removeFromView from a plan-view picker", () => {
  const src = read("src/features/view-tools-manager.ts");
  assert.ok(/applyToView\(sb\.id, picker\.value\)/.test(src), "Apply must call the engine");
  assert.ok(/removeFromView\(sb\.id, viewId\)/.test(src), "chip remove must call the engine");
  assert.ok(/v\.kind === "plan" \|\| v\.kind === "rcp"/.test(src), "picker lists plan/ceiling-plan views");
  assert.ok(/Apply to view:/.test(src));
});

/* ── 8. Titleblock label ──────────────────────────────────────────────── */
t("titleblock dialog says the edit applies to all sheets sharing it", () => {
  const src = read("src/features/sheets-2d-panel.ts");
  assert.ok(/applies to all sheets using it/.test(src)); // Wave 1 wording: type name + sheet count
});

console.log(`\nbatch0c-panels-honesty: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
