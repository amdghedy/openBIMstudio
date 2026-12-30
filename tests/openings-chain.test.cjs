// Source-level guards for the plan-view openings chain (walls → hosted
// doors/windows → schedules/quantities) and the Escape pipeline.
//
// The modules involved are browser-coupled (THREE scene, ctx.world), so these
// are structural guards: every regression below shipped as a silent break that
// only a real browser run caught.
const fs = require("fs"), assert = require("assert");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const read = (p) => fs.readFileSync(p, "utf8");

const plan = read("src/features/plan-view-panel.ts");
const auth = read("src/features/authoring.ts");
const esc = read("src/core/escape-all.ts");
const qty = read("src/modules/cost/quantities.ts");
const wallQty = read("src/modules/cost/wall-quantity.ts");
const sheets = read("src/features/sheets-2d-panel.ts");
const planGen = read("src/modules/drawings/plan-generator.ts");

t("plan door/window tools map to hosted types, not equipment", () => {
  assert.ok(/door: \{ type: "door" \}/.test(plan), "door must map to type door");
  assert.ok(/window: \{ type: "window" \}/.test(plan), "window must map to type window");
  assert.ok(!/door: \{ type: "equipment", preset: "door" \}/.test(plan), "old equipment mapping must stay dead");
});

t("plan point placement routes door/window through addHostedOpening", () => {
  assert.ok(/planPointType === "door" \|\| planPointType === "window"[\s\S]{0,200}addHostedOpening/.test(plan));
  assert.ok(/click on a wall to insert/.test(plan), "no-wall failure must tell the user to click on a wall");
});

t("authoring exports a hosted opening placement API", () => {
  assert.ok(/export async function addHostedOpening\(/.test(auth));
  assert.ok(/hostedWallAt\(/.test(auth), "host detection helper must exist");
  assert.ok(/doorPanel: kind === "door" \? "swing" : undefined/.test(auth), "doors must carry a panel type like the 3D path");
});

t("mistyped plan openings are repaired on project load", () => {
  assert.ok(/function repairMistypedOpenings\(\)/.test(auth));
  const setEl = auth.slice(auth.indexOf("export function setElements"), auth.indexOf("export function setElements") + 900);
  assert.ok(/repairMistypedOpenings\(\)/.test(setEl), "setElements must run the repair");
});

t("repair never creates hostless (invisible) doors", () => {
  const block = auth.slice(auth.indexOf("function repairMistypedOpenings"), auth.indexOf("const followPending"));
  assert.ok(/if \(!host\) continue;/.test(block), "no wall under the point → leave the element alone");
});

t("takeoff deducts hosted openings from wall quantities", () => {
  // The host filter moved into the shared measurement (hostedOpeningRects in
  // cost/wall-quantity.ts) so the schedule and the takeoff cannot disagree about
  // which opening belongs to which wall. The rule it protects is the same: only a
  // door or window whose hostId is this wall is deducted.
  assert.ok(/op\.hostId !== hostId/.test(wallQty), "only this wall's openings may be deducted");
  assert.ok(/op\.type !== "door" && op\.type !== "window"/.test(wallQty),
    "only doors and windows punch the wall");
  assert.ok(/openingUnionArea\(/.test(wallQty), "the quantity must deduct the openings' union");
  // The subtraction itself lives in wallQuantity: the reader hands it the hosted
  // openings and books what it returns, so the deduction cannot drift away from the
  // length it is measured against (a curved wall is an arc, not its chord).
  // The reader no longer assembles the run itself: wallRunFromElement builds it and
  // measureWallRun measures it, once, for both panels. The rule is unchanged - the
  // takeoff still books what that one measurement returns.
  assert.ok(/wallRunFromElement\(/.test(qty), "wall rows must book through the shared wall-run assembly");
  assert.ok(!/measureWallRun\(/.test(qty), "the takeoff must not measure the wall a second way");
  assert.ok(/return input \? measureWallRun\(input\) : null;/.test(wallQty),
    "the assembly must measure through measureWallRun, not rebuild it");
  assert.ok(/openings: hostedOpeningRects\(/.test(wallQty), "the run must deduct through the shared helper");
  assert.ok(/volume: netFace \* T/.test(wallQty), "wall volume must subtract punched openings");
});

t("escape-all CAD-query fallback requires a visible panel", () => {
  assert.ok(!/getElementById\("obs-cad-query-panel"\)\?\.style\.display !== "none"/.test(esc),
    "the null-element lie (undefined !== 'none') must not come back");
  assert.ok(/cqDomOpen = !!cqDom && \(cqDom\.offsetWidth > 0 \|\| cqDom\.offsetHeight > 0\)/.test(esc));
});

t("plan Escape consumes the key only when something was canceled", () => {
  const block = plan.slice(plan.indexOf("// Esc: cancel EVERY active order"), plan.indexOf("// drawing-style command entry"));
  assert.ok(/if \(cancelAllPlan\(\)\) \{/.test(block), "must gate consumption on cancelAllPlan()");
  assert.ok(!/footerStatus\("Nothing to cancel"\)/.test(block), "the swallow-and-lie branch must stay dead");
});

t("sheets panel registers the 'sheetsPanel' service key the palette uses", () => {
  assert.ok(/registerService\("sheetsPanel"/.test(sheets), "palette 'Toggle Sheets' resolves this key — unregistered = dead command");
  assert.ok(/\(ctx\.features as any\)\.sheetsPanel = /.test(sheets), "drafting-bridge reads ctx.features.sheetsPanel");
});

t("sheets panel stacks above the plan workspace overlay", () => {
  assert.ok(/"z-index:340"/.test(sheets), "plan overlay is z=200; the old z=36 opened the panel invisibly behind it");
});

t("plan cut-plane label is unit-aware from first paint (no hard-coded metres)", () => {
  assert.ok(!/cutLabel\.textContent\s*=\s*"Cut: 1\.20 m"/.test(plan), "the initial label must not be a literal metric string");
  assert.ok(/cutLabel\.textContent\s*=\s*`Cut: \$\{fmtLength\(1\.2\)\}`/.test(plan), "initial label must go through fmtLength");
});

t("plan cut-plane label follows later unit changes (units hydrate after the panel is built)", () => {
  assert.ok(/units\.onChange\(\(\) => \{ cutLabel\.textContent = `Cut: \$\{fmtLength\(cutHeight\)\}`/.test(plan), "label must refresh on units.onChange");
});

t("plan cut-plane label is refreshed when the plan opens (units.boot reads saved units silently, after the panel is built)", () => {
  // The open path calls populateLevels(), then refreshes the cut label after units.boot()
  // has read the saved unit config. Batch 1b inserted per-view work between the two, so the
  // anchor is the units.boot comment rather than immediate adjacency to populateLevels();
  // what the check pins is unchanged: the label is refreshed in the open path, after the boot.
  const i = plan.indexOf("// units.boot() reads the saved unit config");
  assert.ok(i >= 0 && /cutLabel\.textContent = `Cut: \$\{fmtLength\(cutHeight\)\}`/.test(plan.slice(i, i + 400)), "label must be refreshed in the open path");
});


// The ribbon "Hosted Opening" dialog used to validate and then throw the
// result away: it reported "Opening Placed" while nothing entered the model.
// It now creates a real hosted "opening" element, which the wall cutter,
// the host-following grips and the IFC export must all treat as hosted.
t("the Hosted Opening dialog writes a real opening element", () => {
  const ui = read("src/features/engine-ui.ts");
  const dialog = ui.slice(ui.indexOf("export async function openHostedOpeningDialog"), ui.indexOf("export async function openHostFamilyDialog"));
  assert.ok(/createElementByType\?\.\(\s*"opening"/.test(dialog) || /createElementByType\?\.\([\s\S]{0,80}"opening"/.test(dialog),
    "the dialog must create the opening instead of only reporting it");
  assert.ok(!/Placement validated against host length and layer bounds by the hosting engine\."\);\s*notify\(\s*"success", `Opening placed on/.test(dialog),
    "the validation-only success path must stay dead");
});

t("a wall-hosted opening is cut, gripped and exported like a door opening", () => {
  assert.ok(/\(e\.type === "door" \|\| e\.type === "window" \|\| e\.type === "opening"\) && e\.hostId === wallId/.test(auth),
    "openingsForWall must include opening elements or the wall is never cut");
  const ifc = read("src/modules/bim-gaps/authored-ifc.ts");
  assert.ok(/el\.type === "door" \|\| el\.type === "window" \|\| el\.type === "opening"/.test(ifc),
    "the IFC export must emit an IfcOpeningElement for an opening element");
  assert.ok(/if \(el\.type === "opening"\) \{[\s\S]{0,400}continue;/.test(ifc),
    "a plain opening must not also emit a filling product (that is a door/window)");
});

t("plain wall openings cut the plan drawing, not just the 3D wall", () => {
  // The hosted-opening dialog writes an element of type "opening". If the plan
  // generator only knows door/window it draws the wall solid straight across
  // the hole, so the hole exists in 3D and the IFC but not in the drawing.
  assert.ok(/\(el\.type === "door" \|\| el\.type === "window" \|\| el\.type === "opening"\) && el\.hostId/.test(planGen),
    "hosted map must collect openings, or the wall never learns about them");
  assert.ok(/\(h\.type === "door" \|\| h\.type === "window" \|\| h\.type === "opening"\)/.test(planGen),
    "per-wall host filter must keep openings");
  assert.ok(/openingEl\?\.type === "window" \|\| openingEl\?\.type === "opening"/.test(planGen),
    "an opening must emit its two jambs so the gap reads as a real hole");
});

t("the opening element itself is not drawn as a plan object", () => {
  // Window is 1400, not 400: R7's standalone door/window block sits between
  // the door/window cases and the opening case, so the opening case is ~1200
  // chars on. The assertion is unchanged — opening must still sit in this
  // same switch, drawn by its host, not on its own.
  const kase = planGen.slice(planGen.indexOf('case "door":'), planGen.indexOf('case "door":') + 1400);
  assert.ok(/case "opening":/.test(kase), "opening belongs with door/window: drawn by its host, not on its own");
});
// The plan view could only place door/window points: there was no way to put a
// plain opening on a wall from the Floor Plan. Architecture -> Opening with the
// plan open, and the plan command line OPENING / OP, now arm the 2D opening
// tool, which routes through the same hosted path as a door.
t("the Floor Plan can place a plain opening on a wall", () => {
  const cmds = read("src/modules/plan/plan-commands.ts");
  assert.ok(/c\("Place", "OPENING", \["OP", "OPG"\][\s\S]{0,160}?\{ tool: "opening" \}/.test(cmds),
    "the plan command table needs an OPENING command that arms the opening tool");
  assert.ok(/type PointKind = [^;]*"opening"/.test(plan),
    "PointKind must include opening");
  assert.ok(/opening: \{ type: "opening" \}/.test(plan),
    "the plan tool -> point mapping must map opening to the opening type");
  assert.ok(/planPointType === "door" \|\| planPointType === "window" \|\| planPointType === "opening"/.test(plan),
    "createAuthoredPoint must route opening through the hosted path");
  assert.ok(/kind: "door" \| "window" \| "opening"/.test(auth),
    "addHostedOpening must accept the opening kind");
  const ribbon = read("src/shell/ribbon.ts");
  assert.ok(/setTool\?\.\("opening"\)/.test(ribbon),
    "the ribbon Opening button must arm the plan tool when the Floor Plan is open");
});

// The plan type-defaults panel shows Width / Height for the armed point tool.
// Those values used to be a generic 0.3 x 0.3 while the hosted placement used
// its own defaults, so the panel disagreed with what got placed.
t("the plan type-defaults size is the size the hosted placement uses", () => {
  assert.ok(/door: \{ w: 0\.9, h: 2\.1 \}/.test(plan) && /opening: \{ w: 0\.9, h: 2\.1 \}/.test(plan),
    "DEFAULT_SIZES must carry real door/window/opening sizes");
  const armBlock = plan.slice(plan.indexOf('} else if (points[tool]) {'), plan.indexOf('} else if (points[tool]) {') + 700);
  assert.ok(/applyDefaultSizeForTool\(tool\);/.test(armBlock),
    "arming a point tool must seed planWidth / planHeight from its defaults");
  assert.ok(/addHostedOpening\(kind, x, z, elev, \{ width: planWidth, height: planHeight \}\)/.test(plan),
    "the plan must pass its panel size into the hosted placement");
  assert.ok(/size\?: \{ width\?: number; height\?: number \}/.test(auth),
    "addHostedOpening must accept the caller's size");
  assert.ok(/width: size\?\.width \?\?/.test(auth) && /height: size\?\.height \?\?/.test(auth),
    "the caller's size must win over the type defaults");
  // The panel must show the seeded size in the Width / Height fields and an
  // edit there must reach the placement. The point-tool schemas key the plan
  // width as "width", so a field map that only knew "thickness" left Width
  // blank and ignored the edit.
  assert.ok(/if \(field\.key === "thickness" \|\| field\.key === "width"\) return planFieldText\(planWidth\)/.test(plan),
    "the type-defaults panel must read its Width field from planWidth");
  const applyBlock = plan.slice(plan.indexOf('if (!el) {'), plan.indexOf('if (!el) {') + 700);
  assert.ok(/if \(field\.key === "thickness" \|\| field\.key === "width"\) \{[\s\S]{0,80}?planWidth = Number\(raw\)/.test(applyBlock),
    "editing Width in the type-defaults panel must set planWidth");
});

console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
