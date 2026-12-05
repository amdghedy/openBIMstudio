// BIM-gaps wiring: the 31 palette commands that only existed in the
// never-invoked setupBimGaps() command table must be registered by the
// main.ts boot step (setupBimGapsWiring in bim-gaps-wiring.ts), and the
// setup steps their handlers depend on must run there too — otherwise
// the commands would exist in the palette but do nothing real
// (M2 elements would be invisible without setupM2Register, hide /
// isolate / phase would change filter state with no listener to apply
// it). setupBimGaps() itself is deleted: the pack setups have no
// idempotency guard, so invoking it after the individual main.ts steps
// would double-register their commands and listeners.
//
// The five plan-graphics toggles (rg-pl-*) were deliberately NOT wired
// until the M3 view-generator anchors existed (PR #450): they flip
// plan-option flags that nothing read. The anchors are in now —
// generatePlanScene calls window.__obsViewExt.planFilter/plan — so the
// toggles are registered here like the rest, and this file asserts they
// are registered exactly once, in bim-gaps-wiring.ts.
//
// Static wiring checks in the tool catalog gate's style: no DOM, OBC or
// Three.js needed. Follows the repo test pattern: assert, print
// PASS/FAIL, exit non-zero on failure.
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const wiring = read("src/modules/bim-gaps/bim-gaps-wiring.ts");
const boot = read("src/modules/bim-gaps/bim-gaps-boot.ts");
const main = read("src/main.ts");
const catalog = JSON.parse(read("documentation/tool-catalog.json"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// id, label, category, handler fragment the registration must contain.
const COMMANDS = [
  ["rg-room-place", "Room: place (click inside walls)", "Rooms", "startRoomTool"],
  ["rg-room-auto", "Room: place rooms automatically", "Rooms", "placeRoomsAutomatically()"],
  ["rg-floor-walls", "Floor: create from wall loops", "Architecture", "createFloorsFromWalls()"],
  ["rg-roof-walls", "Roof: create from wall loops", "Architecture", "createRoofsFromWalls()"],
  ["rg-ceiling-walls", "Ceiling: create from wall loops", "Architecture", "createCeilingsFromWalls()"],
  ["rg-stairs-levels", "Stairs: between levels (auto)", "Architecture", "placeStairsBetweenLevels()"],
  ["rg-rail-stair", "Railing: on last stair", "Architecture", "placeRailingsOnStair()"],
  ["rg-stairs", "Stairs: straight run", "Architecture", 'startM2Tool("stairs", "straight")'],
  ["rg-stairs-l", "Stairs: L-shape (quarter turn)", "Architecture", 'startM2Tool("stairs", "L")'],
  ["rg-stairs-u", "Stairs: U-shape (half turn)", "Architecture", 'startM2Tool("stairs", "U")'],
  ["rg-railing", "Railing: draw path", "Architecture", 'startM2Tool("railing")'],
  ["rg-ramp", "Ramp: place", "Architecture", 'startM2Tool("ramp")'],
  ["rg-curtain-wall", "Curtain wall: place", "Architecture", 'startM2Tool("curtain-wall")'],
  ["rg-roof", "Roof: draw footprint (gable / shed)", "Architecture", 'startM2Tool("roof")'],
  ["rg-ceiling", "Ceiling: draw outline", "Architecture", 'startM2Tool("ceiling")'],
  ["rg-ceilings-rooms", "Ceiling: place one in every room of this level", "Architecture", "ceilingsFromRooms()"],
  ["rg-views-refresh", "Views: regenerate all views and sheets", "Documentation", "refreshViews()"],
  ["rg-pl-poche", "Plan graphics: toggle wall poche", "Documentation", 'togglePlanOption("poche", "Wall poche")'],
  ["rg-pl-rooms", "Plan graphics: toggle room tags", "Documentation", 'togglePlanOption("roomTags", "Room tags")'],
  ["rg-pl-roomlines", "Plan graphics: toggle room boundaries", "Documentation", 'togglePlanOption("roomBoundaries", "Room boundaries")'],
  ["rg-pl-doors", "Plan graphics: toggle door and window marks", "Documentation", 'togglePlanOption("doorTags", "Door/window marks")'],
  ["rg-pl-stairs", "Plan graphics: toggle stair symbols", "Documentation", 'togglePlanOption("stairSymbols", "Stair symbols")'],
  ["rg-hide", "Visibility: hide selection", "Visibility", "hideSelection"],
  ["rg-isolate", "Visibility: isolate selection", "Visibility", "isolateSelection"],
  ["rg-reset-vis", "Visibility: reset temporary hide/isolate", "Visibility", "resetTemporaryVisibility"],
  ["rg-phase-created", "Phase: set 'phase created' on selection", "Phasing", 'promptAssignPhase("created")'],
  ["rg-phase-demolished", "Phase: set 'phase demolished' on selection", "Phasing", 'promptAssignPhase("demolished")'],
  ["rg-design-option", "Design option: assign selection", "Phasing", "promptAssignDesignOption"],
  ["rg-export-ifc4", "Export: model to IFC4", "Export", 'exportIfc("IFC4")'],
  ["rg-export-ifc2x3", "Export: model to IFC2X3 (BIM 2020)", "Export", 'exportIfc("IFC2X3")'],
  ["rg-status", "BIM gaps: show status", "Help", "console.table(status)"],
];

t("all 31 commands are registered in bim-gaps-wiring.ts with exact label, category and handler", () => {
  assert.equal(COMMANDS.length, 31);
  for (const [id, label, cat, handler] of COMMANDS) {
    const re = new RegExp(`\\["${esc(id)}", "${esc(label)}", "${esc(cat)}",[^\\]]*${esc(handler)}`, "s");
    assert.match(wiring, re, `${id} is missing or has the wrong label/category/handler`);
  }
});

t("each of the 31 ids has a single registration site (none left in the deleted setupBimGaps table)", () => {
  for (const [id] of COMMANDS) {
    assert.equal((boot.match(new RegExp(esc(id), "g")) || []).length, 0, `bim-gaps-boot.ts still mentions ${id}`);
  }
  assert.equal((boot.match(/registerCommand/g) || []).length, 0, "bim-gaps-boot.ts still registers commands");
});

t("setupBimGaps() itself is gone: no setup function, step runner or status array left in bim-gaps-boot.ts", () => {
  const code = boot.replace(/\/\*[\s\S]*?\*\//g, ""); // header comment may mention it historically
  assert.ok(!/setupBimGaps/.test(code), "setupBimGaps still referenced in code");
  assert.ok(!/const status: StepStatus/.test(code), "dead status array still present");
});

t("bim-gaps-boot.ts still exports what others need: buildModelIfc, exportIfc, BIM_GAPS_VERSION", () => {
  assert.match(boot, /export async function buildModelIfc/);
  assert.match(boot, /export async function exportIfc/);
  assert.match(boot, /export const BIM_GAPS_VERSION/);
});

t("the wiring runs the setup steps the commands depend on", () => {
  for (const fn of ["setupProjectScope", "setupVisibilityBridge", "setupFloorFromWalls", "setupRoofCeilingFromWalls", "setupStairsBetweenLevels", "setupM2Register", "installM2Redirects", "setupM3"]) {
    assert.ok(wiring.includes(fn), `bim-gaps-wiring.ts never calls ${fn}`);
  }
});

t("the wiring exposes window.__obsBIMGaps with the visibility key bim-experience.ts reads", () => {
  assert.match(wiring, /\(window as Any\)\.__obsBIMGaps = \{/);
  assert.match(wiring, /visibility: \{ hideSelection, isolateSelection/);
  assert.match(wiring, /exportIfc, buildModelIfc,/);
});

t("the main.ts bim-gaps-wiring boot step exists", () => {
  assert.match(main, /step\("bim-gaps-wiring"/);
  assert.match(main, /setupBimGapsWiring\(\)/);
});

t("the five plan-graphics toggles are registered exactly once, in bim-gaps-wiring.ts (their flags are read by the M3 anchors now)", () => {
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); }
      else if (/\.tsx?$/.test(e.name)) {
        const src = fs.readFileSync(p, "utf8");
        for (const id of ["rg-pl-poche", "rg-pl-rooms", "rg-pl-roomlines", "rg-pl-doors", "rg-pl-stairs"]) {
          if (src.includes(`"${id}"`)) hits.push(`${id} in ${path.relative(root, p)}`);
        }
      }
    }
  };
  walk(path.join(root, "src"));
  assert.strictEqual(hits.length, 5, "expected one registration site per toggle, got: " + hits.join("; "));
  assert.ok(hits.every((h) => h.endsWith("src/modules/bim-gaps/bim-gaps-wiring.ts")), "toggle registered outside bim-gaps-wiring.ts: " + hits.join("; "));
});

t("tool catalog contains all 31 wired ids", () => {
  const ids = new Set(catalog.tools.map((x) => x.id));
  for (const [id] of COMMANDS) assert.ok(ids.has(id), `catalog is missing ${id}`);
});

t("Place Stair / Railing / Curtain wall create model elements, not loose scene meshes", () => {
  const bridge = read("src/features/bim-compatibility-bridge.ts");
  // The compatibility commands used to build a THREE mesh into
  // `obs-compatibility-placed`: only pixels, gone on reload, invisible to the
  // model tree / schedules / IFC export and un-undoable. They must route to
  // the M2 interactive tools, which create a real authored element through
  // the history stack.
  assert.ok(!bridge.includes("obs-compatibility-placed"), "the loose placement group is back in bim-compatibility-bridge.ts");
  assert.match(bridge, /import\("\.\.\/modules\/bim-gaps\/m2-tools"\)/);
  assert.match(bridge, /startM2Tool\(kind, shape\)/);
  for (const kind of ["stairs", "railing", "curtain-wall"]) {
    assert.ok(bridge.includes(`startM2Placement("${kind}"`), `no M2 placement for ${kind}`);
  }
});

console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
