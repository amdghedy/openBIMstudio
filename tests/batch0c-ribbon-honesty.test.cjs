// Batch 0c — "No command may claim success and do nothing" (ribbon /
// plan-tool / bim-experience slice). Static pins: each command either
// wires to a real effect or warns honestly and changes nothing.
const fs = require("fs");
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log("  PASS " + name); } else { fail++; console.log("  FAIL " + name + (detail ? " — " + detail : "")); } };

const ribbon = fs.readFileSync("src/shell/ribbon.ts", "utf8");
const plan = fs.readFileSync("src/features/plan-view-panel.ts", "utf8");
const bim = fs.readFileSync("src/features/bim-experience.ts", "utf8");

// Slice of ribbon source starting at a button label, for scoped checks.
const around = (label, len = 700) => {
  const i = ribbon.indexOf(label);
  return i < 0 ? "" : ribbon.slice(i, i + len);
};
const count = (hay, needle) => hay.split(needle).length - 1;

// 1. Plan-closed annotation buttons open the plan and arm the real tool.
for (const [tool, label] of [
  ["tag", "Tag"], ["text", "Text"], ["tag-multi", "Multi-Category tag"],
  ["tag-area", "Area tag"], ["material-tag", "Material tag"], ["room-tag", "Room tag"],
]) {
  ok(`ribbon ${label} opens plan + arms "${tool}"`,
    ribbon.includes(`openPlanAnnotationTool("${tool}"`));
}
ok("openPlanAnnotationTool opens the plan before arming",
  /function openPlanAnnotationTool[\s\S]{0,300}togglePlanView\(\)/.test(ribbon));
ok("no phantom \"Text note saved\" toast", !ribbon.includes("Text note saved"));
ok("material tag no longer opens the family library",
  !around('"Material", safe').includes("openFamilyLibrary"));
ok("room tag no longer arms equipment",
  !around('"Room tag", safe').includes('setAuthoringTool("equipment")'));

// 2/3. Visibility / Filters / Create Filter open the real VG dialog.
ok("Visibility opens the VG dialog", around('"Visibility", safe').includes("openVg()"));
ok("Filters opens VG on the Filters tab", around('"Filters", safe').includes('openVg("filters")'));
ok("Create Filter opens VG Filters tab", around('"Create Filter", safe').includes('openVg("filters")'));
ok("Create Filter does not write the legacy view-filters store",
  !ribbon.includes("viewFilters") && !ribbon.includes("vf.create"));
ok("openVg uses the real vg-dialog opener", ribbon.includes('import("../modules/view-templates/vg-dialog")'));

// 4. New Sheet actually creates a sheet (File + Output + View Sheet).
ok("createNewSheet calls createSheet()", /async function createNewSheet[\s\S]{0,400}m\.createSheet\(\)/.test(ribbon));
ok("New Sheet buttons use createNewSheet", count(ribbon, 'b("new-sheet", "New Sheet", safe(() => createNewSheet()') === 2);
ok("no \"Sheets panel open\" fake-creation toast", !ribbon.includes("Sheets panel open — create"));

// 5-8. Honest warnings, nothing created/armed.
ok("Legends creates-and-opens a legend view (Batch 3), does not open Schedules",
  around('"Legends", safe', 900).includes("createLegendView") &&
  around('"Legends", safe', 900).includes("openViewInPanel") &&
  !ribbon.includes("Legend views are not available yet") &&
  !around('"Legends", safe').includes("toggleSchedules"));
ok("Callout arms the detail-callout tool beside Section Line",
  around('"Callout", safe', 700).includes('setTool("detail-callout")'));
// Dependent is real since Batch 2 Wave 3: it creates a dependent of the
// active stored view, and warns honestly (creating nothing) when no view
// is active. Still no hard-coded primary-view-1.
ok("Dependent creates a real dependent of the active view, warns when none",
  around('"Dependent", safe', 1200).includes("createDependentView(activeId)") &&
  around('"Dependent", safe', 1200).includes("Select a view first") &&
  !ribbon.includes("Dependent views are not available yet") &&
  !ribbon.includes("primary-view-1"));
// The matchline row is real now (a saved record with A/B labels drawn on the
// plan and every sheet), so the ribbon button places one through the workflow
// pack instead of warning - and still carries no fixed demo coordinates.
ok("Matchline places a real one through the pack, no fixed demo points",
  around('"Matchline", safe').includes("workflowPack?.createMatchline?.()") &&
  !ribbon.includes("Matchlines are not available yet") &&
  !/\{ x: 10, z: 0 \}, \{ x: 12, z: 2 \}/.test(ribbon));
// The Detail Comp button is the real route to the catalogue now: it seeds the
// open drawing, or opens one and seeds that, through cad-viewer/detail-route.
ok('"Detail Comp…" seeds the catalogue instead of warning',
  around('"Detail Comp…", safe', 900).includes("placeDetailCatalog({") &&
  !ribbon.includes("Detail components cannot be placed yet"));
for (const [label, msg] of [
  ['"Model Curve", safe', "Model curves cannot be drawn yet"],
  ['"3D text", safe', "3D model text is not available yet"],
]) {
  const seg = around(label, 350);
  ok(`${label} warns and arms nothing`,
    seg.includes(msg) && !seg.includes("setAuthoringTool") && !seg.includes('"success"'));
}

// 9/10. Honest labels.
ok("Guide grid relabelled to the Grid tool it arms",
  !ribbon.includes("Guide grid") && ribbon.includes('toolBtn("grid", "Grid", "grid", "GR")'));
ok("Title blk relabelled Sheets / Title blocks",
  !ribbon.includes('"Title blk"') && ribbon.includes('"Sheets / Title blocks"'));

// 11. View-tab Plan Region points at the real plan region tool.
ok("no discarded fixed plan region", !ribbon.includes("planRegion?.build"));
ok("Plan Region starts the real region tool",
  count(ribbon, 'startRegion("plan-region"') >= 2);

// 12. Keynotes: honest assign toast + real file loader.
// The toast told the truth when tags were not drawn; #840 draws them as
// numbered bubbles, so the pin now holds the honest replacement and the
// Legend group's Keynote button opens the panel instead of exporting blind.
ok("Assign Keynote toast says the tag draws on the plan",
  ribbon.includes("the tag draws as a numbered bubble on the plan"));
ok("Legend group Keynote opens the Keynotes panel",
  ribbon.includes("keynotesPanel") && ribbon.includes("panel.open?.()"));
ok("Load keynote file button wires loadFile",
  ribbon.includes('"Load keynote file"') && ribbon.includes("k.loadFile(text)"));
ok("keynote loader validates before loadFile clears the set",
  ribbon.indexOf("existing keynotes kept") > 0 &&
  ribbon.indexOf("existing keynotes kept") < ribbon.indexOf("k.loadFile(text)"));

// 13. Scope Box success is guarded on the module API existing.
ok("Scope Box guards the module API before claiming success",
  /typeof sb\?\.create !== "function"[\s\S]{0,200}nothing was created/.test(ribbon));

// 14. toolBtn dual-dispatch: success is conditional on plan handling.
ok("setPlanToolFromRibbon returns boolean handled",
  plan.includes("export function setPlanToolFromRibbon(tool: string): boolean"));
ok("ribbon suppresses success when the plan rejects the tool",
  /const handled = typeof pv\.setTool === "function" \? pv\.setTool\(tool\) : false;\s*\n\s*if \(handled === false\)/.test(ribbon));
const planFn = plan.slice(plan.indexOf("export function setPlanToolFromRibbon"));
const planBody = planFn.slice(0, planFn.indexOf("\n}\n"));
for (const id of [
  "duct-accessory", "pipe-accessory", "plumbing-fixture", "emergency-light",
  "fire-pump", "lighting-switch", "duct-fitting", "pipe-fitting",
  "conduit-fitting", "cable-tray-fitting",
]) {
  ok(`plan branch exists for ${id}`, planBody.includes(`"${id}": { type: "equipment"`));
}
for (const [id, kind] of [["flex-duct", "duct"], ["sprinkler-main", "pipe"], ["wire", "conduit"]]) {
  ok(`plan linear alias ${id} -> ${kind}`, planBody.includes(`"${id}": "${kind}"`));
}
for (const id of ["slab", "grid", "level", "ref-plane", "shaft", "ramp", "curtain-wall"]) {
  ok(`${id} is honestly 3D-only in plan`,
    new RegExp(`planThreeDOnly = new Set\\(\\[[^\\]]*"${id}"`).test(planBody));
}
ok("3D-only plan tools warn instead of arming nothing",
  planBody.includes("is 3D only — switch to 3D to place it"));
ok("ref-plane ribbon label is honest (places a level datum)",
  ribbon.includes('"Level datum", "ref-plane"') && !ribbon.includes('"Ref plane", "ref-plane"'));

// 15. bim-experience annotate commands + view-bar honesty.
ok("bim annotate commands open the plan when closed",
  /Batch 0c: every other annotation tool only exists in the Floor[\s\S]{0,600}togglePlanView\(\)/.test(bim));
ok("bim annotate no longer arms dead authoring tools",
  !/if \(tool === "insulation"\) \{[^}]*\} return;\s*\n\s*activateTool\(tool\);/.test(bim));
for (const v of ["scaleSelect", "detailSelect", "disciplineSelect", "cropButton"]) {
  ok(`view-bar ${v} disabled as not applied`,
    bim.includes(`${v}.disabled = true`));
}
ok("view-bar disabled reason is honest", bim.includes('"Not yet applied to views"'));

console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
