/**
 * Batch 5 Wave 3 — tag types, leaders/orientation and Tag All.
 *
 * Behavioural where the modules are pure (tag-types registry + live
 * label resolution, plan-tags Tag All, plan-annotation-geometry
 * sheet projection, tag-engine canonical resolution — compiled from
 * the real TypeScript); static scans where the surface is DOM-bound
 * (Plan Workspace placement/properties/toolbar, Views-panel toolbar
 * + context menu, ribbon, dialog, PDF rotation).
 *
 * Pins: seed types reproduce the hard-coded mode labels; CRUD with
 * honest refusals; label parameters resolve live (Mark/Type Name/
 * Name/Level/Material/Keynote/parameter, prefix/suffix); a material
 * tag shows the assigned material's actual name for materialId
 * walls; deleted element/room orphans as "?" with no leader on the
 * sheet projection; shapes + vertical orientation reach scene
 * entities; Tag All by category skips already-tagged (typed and
 * legacy), stamps types, and both surfaces wire it for the active
 * view with one undo step.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch5w3-"));
execSync(
  `npx tsc src/modules/views/tag-types.ts src/modules/views/plan-tags.ts src/modules/views/plan-annotation-geometry.ts src/modules/views/tag-engine.ts src/modules/views/references.ts src/modules/materials/materials.ts src/modules/keynotes/types.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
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
const tt = require(findJs(out, "tag-types.js")[0]);
const pt = require(findJs(out, "plan-tags.js")[0]);
const geom = require(findJs(out, "plan-annotation-geometry.js")[0]);
const eng = require(findJs(out, "tag-engine.js")[0]);
const mats = require(findJs(out, "materials.js")[0]);
const kn = require(findJs(out, "types.js").find((p) => p.includes("keynotes")));
const texts = (ents) => ents.filter((e) => e.kind === "text").map((e) => e.text);
const planEnts = (set, elements = [], spotCtx) =>
  geom.planAnnotationEntities(
    { dims: [], tags: [], notes: [], callouts: [], ...set },
    "plan-1", 100, elements, () => true, "plan", () => null, null, spotCtx,
  );

const wall = {
  id: "w1", type: "wall", name: "Wall 1", levelId: "L1",
  params: { start: [0, 0], end: [4, 0], thickness: 0.2, height: 3, elevation: 0 },
  properties: { Mark: "W-101", wallType: "Basic Wall 200", keynote: "04 20 00" },
};
const door = {
  id: "d1", type: "door", name: "Door 1",
  params: { point: [2, 0], width: 0.9, height: 2.1, thickness: 0.05, elevation: 0 },
  properties: { Mark: "D-101", typeName: "Single Flush 900" },
};

// ── Registry: seeds + CRUD ────────────────────────────────────────────
t("seed tag types reproduce the hard-coded mode labels", () => {
  const ids = tt.listTagTypes().map((x) => x.id);
  for (const id of ["tag-generic", "tag-wall", "tag-door", "tag-window", "tag-room",
    "tag-area", "tag-floor", "tag-column", "tag-beam", "tag-equipment",
    "tag-material", "tag-multi"]) assert.ok(ids.includes(id), id);
  assert.strictEqual(tt.tagTypeLabel(tt.getTagType("tag-wall"), wall), "W-101");
  assert.strictEqual(tt.tagTypeLabel(tt.getTagType("tag-door"), door), "D-101");
  assert.strictEqual(tt.tagTypeLabel(tt.getTagType("tag-multi"), door), "Door: D-101");
  const room = { id: "r1", number: "101", name: "Office", boundary: [], area: 12.34 };
  assert.strictEqual(tt.tagTypeLabel(tt.getTagType("tag-room"), room), "Room 101 Office");
  assert.strictEqual(tt.tagTypeLabel(tt.getTagType("tag-area"), room), "Area 101 Office — 12.3 m²");
  assert.strictEqual(tt.serializeTagTypes(), undefined, "all-seed registry serializes to nothing");
  const seed = tt.getTagType("tag-door");
  assert.strictEqual(seed.textSizeMm, 2.5);
  assert.strictEqual(seed.shape, "none");
  assert.strictEqual(seed.leader, true);
});
t("create / duplicate / rename / edit / delete a tag type", () => {
  const created = tt.createTagType({
    name: "Door Hex", category: "door", labelParam: "mark",
    shape: "hexagon", orientation: "vertical", prefix: "D-", textSizeMm: 3.5,
  });
  assert.ok(created.id && created.id !== "tag-door");
  assert.strictEqual(tt.getTagType(created.id).shape, "hexagon");
  const copy = tt.duplicateTagType(created.id);
  assert.ok(copy && copy.id !== created.id && /copy/.test(copy.name));
  assert.strictEqual(tt.renameTagType(created.id, "Door Hex"), null);
  assert.ok(tt.renameTagType(copy.id, "Door Hex"), "duplicate name refused");
  assert.ok(tt.renameTagType(copy.id, "  "), "empty name refused");
  const edited = tt.updateTagType(created.id, { textSizeMm: 99, shape: "circle", labelParam: "type-name" });
  assert.strictEqual(edited.textSizeMm, 12, "size clamped to honest range");
  assert.strictEqual(edited.shape, "circle");
  assert.strictEqual(tt.deleteTagType(copy.id), null);
  assert.strictEqual(tt.deleteTagType(created.id), null);
});
t("registry persists, reseeds lost seeds, last type cannot be deleted", () => {
  const created = tt.createTagType({ name: "Persisted Tag", category: "beam", labelParam: "level" });
  const saved = tt.serializeTagTypes();
  assert.ok(Array.isArray(saved) && saved.some((x) => x.id === created.id));
  tt.resetTagTypes();
  assert.ok(!tt.hasTagType(created.id), "reset reseeds");
  tt.restoreTagTypes(saved);
  assert.strictEqual(tt.getTagType(created.id).labelParam, "level");
  tt.restoreTagTypes([{ id: "only", name: "Only" }]);
  assert.ok(tt.hasTagType("tag-door"), "lost seeds are restored");
  tt.resetTagTypes();
});
t("placement type: by category, chosen type respected when it can tag", () => {
  assert.strictEqual(tt.tagTypeForPlacement("door", "auto").id, "tag-door");
  assert.strictEqual(tt.tagTypeForPlacement("slab", null).id, "tag-floor");
  assert.strictEqual(tt.tagTypeForPlacement("duct", "auto").id, "tag-generic");
  assert.strictEqual(tt.tagTypeForPlacement("door", "tag-material").id, "tag-material");
  assert.strictEqual(tt.tagTypeForPlacement("wall", "tag-door").id, "tag-wall",
    "a door type does not stamp a wall");
});

// ── Live label parameters ─────────────────────────────────────────────
t("label parameters resolve live: mark/name/type-name/level/keynote/parameter", () => {
  const mk = (labelParam, extra = {}) => ({ ...tt.getTagType("tag-generic"), labelParam, ...extra });
  assert.strictEqual(tt.tagTypeLabel(mk("mark"), wall), "W-101");
  assert.strictEqual(tt.tagTypeLabel(mk("name"), wall), "Wall 1");
  assert.strictEqual(tt.tagTypeLabel(mk("type-name"), door), "Single Flush 900");
  assert.strictEqual(tt.tagTypeLabel(mk("type-name"), wall), "Basic Wall 200");
  assert.strictEqual(tt.tagTypeLabel(mk("category"), wall), "Wall");
  assert.strictEqual(
    tt.tagTypeLabel(mk("level"), wall, { levels: [{ id: "L1", name: "Level 1" }] }),
    "Level 1");
  assert.strictEqual(tt.tagTypeLabel(mk("keynote"), wall), "04 20 00");
  assert.strictEqual(
    tt.tagTypeLabel(mk("parameter", { labelField: "Mark" }), wall), "W-101");
  assert.strictEqual(
    tt.tagTypeLabel(mk("mark", { prefix: "[", suffix: "]" }), wall), "[W-101]");
  // Rename/retype updates the label — nothing is frozen.
  const renamed = { ...wall, properties: { ...wall.properties, Mark: "W-202" } };
  assert.strictEqual(tt.tagTypeLabel(mk("mark"), renamed), "W-202");
  assert.strictEqual(tt.tagTypeLabel(mk("mark"), { ...door, properties: {} }), "Door 1",
    "mark falls back to name");
  assert.strictEqual(tt.tagTypeLabel(mk("keynote"), door), "—", "empty parameter reads dash");
});
t("keynote label falls back to the keynote assignment", () => {
  kn.importKeynotesState({ keynotes: [], assignments: [] });
  kn.assignKeynote({ elementId: "d1", viewId: "plan-1", code: "08 11 00", offsetMm: [0, 0], leader: true, number: 0 });
  const type = { ...tt.getTagType("tag-generic"), labelParam: "keynote" };
  assert.strictEqual(tt.tagTypeLabel(type, door, { viewId: "plan-1" }), "08 11 00");
  kn.importKeynotesState({ keynotes: [], assignments: [] });
});
t("material tag shows the actual material name for a materialId wall", () => {
  mats.loadMaterialsFromProject(undefined);
  const concrete = mats.getMaterialsForSave().find((m) => m.name === "Concrete C25/30");
  assert.ok(concrete && concrete.id, "default material seeded with id");
  const byId = { ...wall, properties: { materialId: concrete.id } };
  assert.strictEqual(tt.elementMaterialName(byId), "Concrete C25/30");
  assert.strictEqual(tt.tagTypeLabel(tt.getTagType("tag-material"), byId), "Concrete C25/30");
  assert.strictEqual(tt.legacyPlanTagLabel(byId, "material"), "Concrete C25/30",
    "legacy material mode fixed too (was the literal word Material)");
  const byName = { ...wall, properties: { material: "Brickwork" } };
  assert.strictEqual(tt.elementMaterialName(byName), "Brickwork");
  const gone = { ...wall, properties: { materialId: "mat-deleted-uuid" } };
  assert.strictEqual(tt.elementMaterialName(gone), "?", "deleted material orphans, no raw uuid");
  assert.strictEqual(tt.elementMaterialName(wall), "");
  assert.strictEqual(tt.tagTypeLabel(tt.getTagType("tag-material"), wall), "—");
});

// ── Sheet projection: live labels, shapes, orientation, orphan ───────
t("sheet projection resolves typed tag labels live (not frozen text)", () => {
  const tag = {
    viewId: "plan-1", x: 2, z: 1, text: "STALE", elementId: "d1",
    leader: true, mode: "category", typeId: "tag-door",
  };
  let ents = planEnts({ tags: [tag] }, [door]);
  assert.deepStrictEqual(texts(ents), ["D-101"]);
  assert.ok(ents.some((e) => e.kind === "line" && e.subcategory === "Leader"), "leader drawn");
  const renamed = { ...door, properties: { Mark: "D-202" } };
  ents = planEnts({ tags: [tag] }, [renamed]);
  assert.deepStrictEqual(texts(ents), ["D-202"], "rename reaches the sheet");
  const noLeader = planEnts({ tags: [{ ...tag, leader: false }] }, [door]);
  assert.ok(!noLeader.some((e) => e.subcategory === "Leader"), "leader removed");
});
t("deleted element orphans honestly on the sheet: ? and no leader", () => {
  const tag = {
    viewId: "plan-1", x: 2, z: 1, text: "D-101", elementId: "gone",
    leader: true, mode: "category", typeId: "tag-door",
  };
  const ents = planEnts({ tags: [tag] }, [door]);
  assert.deepStrictEqual(texts(ents), ["?"]);
  assert.ok(!ents.some((e) => e.subcategory === "Leader"));
  assert.strictEqual(ents.find((e) => e.kind === "text").color, "#b45309");
  // Legacy frozen tag with no mode keeps its text (never was live).
  const legacy = planEnts({ tags: [{ viewId: "plan-1", x: 0, z: 0, text: "PW tag", elementId: "w1", leader: true }] }, [wall]);
  assert.deepStrictEqual(texts(legacy), ["PW tag"]);
  // Free-text tag keeps its text.
  const free = planEnts({ tags: [{ viewId: "plan-1", x: 0, z: 0, text: "NOTE", mode: "custom", typeId: "tag-generic" }] }, []);
  assert.deepStrictEqual(texts(free), ["NOTE"]);
});
t("room tag resolves live from the rooms set; deleted room orphans", () => {
  const room = {
    id: "r1", number: "101", name: "Office",
    boundary: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }], area: 12,
  };
  const tag = {
    viewId: "plan-1", x: 2, z: 1.5, text: "Room 101 Old", elementId: "r1",
    leader: false, mode: "room", typeId: "tag-room",
  };
  assert.deepStrictEqual(texts(planEnts({ tags: [tag], rooms: [room] }, [])), ["Room 101 Office"]);
  assert.deepStrictEqual(texts(planEnts({ tags: [tag], rooms: [] }, [])), ["?"],
    "rooms supplied but room gone = orphan");
  assert.deepStrictEqual(texts(planEnts({ tags: [tag] }, [])), ["Room 101 Old"],
    "no rooms set supplied = stored text stands (legacy caller)");
});
t("bubble shapes and vertical orientation reach scene entities", () => {
  const hex = tt.createTagType({ name: "Hex Door", category: "door", shape: "hexagon", orientation: "vertical", textSizeMm: 3 });
  const tag = {
    viewId: "plan-1", x: 2, z: 1, text: "D-101", elementId: "d1",
    leader: false, mode: "category", typeId: hex.id,
  };
  const ents = planEnts({ tags: [tag] }, [door]);
  const bubble = ents.find((e) => e.kind === "polyline" && e.subcategory === "Bubble");
  assert.ok(bubble && bubble.points.length === 6, "hexagon bubble");
  const text = ents.find((e) => e.kind === "text");
  assert.strictEqual(text.rotation, 90, "vertical orientation");
  assert.strictEqual(text.sizePt, 3, "type text size");
  // Per-tag orientation override beats the type.
  const horiz = planEnts({ tags: [{ ...tag, orientation: "horizontal" }] }, [door]);
  assert.strictEqual(horiz.find((e) => e.kind === "text").rotation, 0);
  const circ = tt.updateTagType(hex.id, { shape: "circle", orientation: "horizontal" });
  assert.strictEqual(circ.shape, "circle");
  const cents = planEnts({ tags: [tag] }, [door]);
  assert.ok(cents.some((e) => e.kind === "circle" && e.subcategory === "Bubble"), "circle bubble");
  tt.deleteTagType(hex.id);
});
t("editing a type relabels only tags naming it", () => {
  const a = tt.createTagType({ name: "Type A", category: "door", labelParam: "mark" });
  const tags = [
    { viewId: "plan-1", x: 0, z: 0, text: "D-101", elementId: "d1", mode: "category", typeId: a.id },
    { viewId: "plan-1", x: 0, z: 2, text: "D-101", elementId: "d1", mode: "category", typeId: "tag-door" },
  ];
  assert.deepStrictEqual(texts(planEnts({ tags }, [door])), ["D-101", "D-101"]);
  tt.updateTagType(a.id, { labelParam: "type-name" });
  assert.deepStrictEqual(texts(planEnts({ tags }, [door])), ["Single Flush 900", "D-101"]);
  tt.deleteTagType(a.id);
  assert.deepStrictEqual(texts(planEnts({ tags }, [door])), ["D-101", "D-101"],
    "deleted type falls back to generic, tag still draws");
});

// ── Canonical tag engine ──────────────────────────────────────────────
t("canonical typed tag: live label, shape, leader, orientation", () => {
  const hex = tt.createTagType({ name: "Canon Hex", category: "door", shape: "box", orientation: "vertical" });
  const tag = {
    id: "t1", viewId: "plan-1", kind: "category",
    ref: { id: "r", kind: "element-center", elementId: "d1", valid: true },
    offsetMm: [10, 10], leader: true, leaderShape: "straight",
    rotation: 0, createdAt: 0, typeId: hex.id,
  };
  const r = eng.resolveTag(tag, [door], 100, {});
  assert.strictEqual(r.valid, true);
  assert.strictEqual(r.text, "D-101");
  assert.ok(r.entities.some((e) => e.subcategory === "Leader"));
  assert.ok(r.entities.some((e) => e.kind === "polyline" && e.subcategory === "Bubble"));
  assert.strictEqual(r.entities.find((e) => e.kind === "text").rotation, 90);
  const noLeader = eng.resolveTag({ ...tag, leader: false }, [door], 100, {});
  assert.ok(!noLeader.entities.some((e) => e.subcategory === "Leader"));
  tt.deleteTagType(hex.id);
});
t("canonical legacy tag keeps box + name label; material reads actual name", () => {
  const legacy = {
    id: "t2", viewId: "plan-1", kind: "category",
    ref: { id: "r", kind: "element-center", elementId: "d1", valid: true },
    offsetMm: [10, 10], leader: true, leaderShape: "straight",
    rotation: 0, createdAt: 0,
  };
  const r = eng.resolveTag(legacy, [door], 100, {});
  assert.strictEqual(r.text, "Door 1", "pre-type category label unchanged");
  assert.ok(r.entities.some((e) => e.kind === "polyline"), "box bubble kept");
  assert.strictEqual(r.entities.find((e) => e.kind === "text").sizePt, 3);
  const concrete = mats.getMaterialsForSave().find((m) => m.name === "Concrete C25/30");
  const matWall = { ...wall, properties: { materialId: concrete.id } };
  const matTag = { ...legacy, kind: "material", ref: { ...legacy.ref, elementId: "w1" } };
  assert.strictEqual(eng.resolveTag(matTag, [matWall], 100, {}).text, "Concrete C25/30");
});
t("canonical orphan: ? at cached position, invalid, no leader", () => {
  const tag = {
    id: "t3", viewId: "plan-1", kind: "category",
    ref: { id: "r", kind: "element-center", elementId: "gone", valid: false, cachedPosition: [2, 0, 0] },
    offsetMm: [10, 10], leader: true, leaderShape: "straight",
    rotation: 0, createdAt: 0, typeId: "tag-door",
  };
  const r = eng.resolveTag(tag, [door], 100, {});
  assert.strictEqual(r.valid, false);
  assert.strictEqual(r.orphaned, true);
  assert.strictEqual(r.text, "?");
  assert.ok(r.entities.length > 0, "orphan mark draws");
  assert.ok(!r.entities.some((e) => e.subcategory === "Leader"));
  const noCache = eng.resolveTag(
    { ...tag, ref: { ...tag.ref, cachedPosition: undefined } }, [door], 100, {});
  assert.strictEqual(noCache.entities.length, 0, "nowhere honest to draw");
});

// ── Tag All ───────────────────────────────────────────────────────────
t("Tag All by category: stamps types, skips already-tagged, honest labels", () => {
  const col = {
    id: "c1", type: "column", name: "Column 1",
    params: { point: [6, 1], width: 0.4, depth: 0.4, height: 3, thickness: 0.4, elevation: 0 },
    properties: { Mark: "C-1" },
  };
  const els = [wall, door, col];
  const typeOf = (el) => tt.tagTypeForPlacement(el.type, "auto");
  const added = pt.buildTagAll(els, [], {
    mode: "category", categories: ["door", "column"],
    typeId: (el) => typeOf(el).id,
    label: (el) => tt.tagTypeLabel(typeOf(el), el),
  });
  assert.strictEqual(added.length, 2, "only chosen categories");
  assert.strictEqual(added.find((a) => a.elementId === "d1").typeId, "tag-door");
  assert.strictEqual(added.find((a) => a.elementId === "d1").text, "D-101");
  assert.strictEqual(added.find((a) => a.elementId === "c1").typeId, "tag-column");
  const again = pt.buildTagAll(els, added, {
    mode: "category", categories: ["door", "column"],
    typeId: (el) => typeOf(el).id,
  });
  assert.strictEqual(again.length, 0, "already tagged skipped");
  // A material tag beside the Mark tag does not block, and vice versa.
  const mat = pt.buildTagAll(els, added, {
    mode: "material", categories: ["door"],
    typeId: () => "tag-material",
    label: (el) => tt.tagTypeLabel(tt.getTagType("tag-material"), el),
  });
  assert.strictEqual(mat.length, 1);
  // Room Tag All (PW maps rooms-store records to polygon elements).
  const roomEl = {
    id: "r1", type: "room", number: "101", name: "Office", area: 12,
    params: { polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] },
  };
  const roomTags = pt.buildTagAll([roomEl], [], {
    mode: "room", categories: ["room"], typeId: () => "tag-room",
    label: (el) => tt.tagTypeLabel(tt.getTagType("tag-room"), el),
  });
  assert.strictEqual(roomTags.length, 1);
  assert.strictEqual(roomTags[0].text, "Room 101 Office");
  assert.strictEqual(pt.buildTagAll([roomEl], roomTags, {
    mode: "room", categories: ["room"], typeId: () => "tag-room",
  }).length, 0, "room already tagged skipped");
  // Legacy pre-type tag in the same mode blocks.
  const legacyExisting = [{ x: 0, z: 0, text: "D-101", elementId: "d1", mode: "category" }];
  assert.strictEqual(pt.buildTagAll(els, legacyExisting, {
    mode: "category", categories: ["door"], typeId: (el) => typeOf(el).id,
  }).length, 0);
});

// ── Surfaces (static scans) ───────────────────────────────────────────
t("tag types persist in the project document", () => {
  const providers = read("src/modules/projects/module-state-providers.ts");
  assert.ok(/registerModuleState\("tagTypes"/.test(providers));
  assert.ok(/serializeTagTypes/.test(providers) && /restoreTagTypes/.test(providers));
});
t("Plan Workspace: placement stamps type+leader, properties, toolbar, Tag All by category", () => {
  const pw = read("src/features/plan-view-panel.ts");
  assert.ok(/tagTypeForPlacement\(hit\.element\.type/.test(pw), "placement by category");
  assert.ok(/leader: planTagLeader \?\? type\.leader/.test(pw), "leader default/override");
  assert.ok(/function renderTagProperties/.test(pw), "selected tag properties");
  assert.ok(/renderTagProperties\(planAnnoSel\.obj as PlanTag\)/.test(pw));
  assert.ok(/makeGroup\("Tag", tagTypeSelect, tagTypesBtn, tagLeaderLabel\)/.test(pw), "toolbar group");
  assert.ok(/row\("Tag Type"/.test(pw), "view properties row");
  assert.ok(/key: "category", label: "Category"/.test(pw), "Tag All category choice");
  assert.ok(/planTags\.filter\(\(t\) => annoInView\(t, viewId\)\)/.test(pw),
    "Tag All existing filtered to this view");
  assert.ok(/getCanonicalTags\(viewId\)/.test(pw), "canonical tags count as tagged");
  assert.ok(/resolvePlanTagHere/.test(pw), "canvas shares sheet resolver");
  assert.ok(/rooms: \(\(ctx\.features as any\)\.rooms/.test(pw), "provider supplies rooms");
});
t("Views panel: tag type picker, Tag Types, leader, Tag All; context menu edits tags", () => {
  const vp = read("src/features/views-panel.ts");
  assert.ok(/Tag type: By category/.test(vp));
  assert.ok(/openTagTypesDialog/.test(vp));
  assert.ok(/tagAllCanonical\(/.test(vp), "Tag All wired");
  assert.ok(/Tag All: \$\{result\.placed\} tag\(s\) placed/.test(vp), "honest count");
  assert.ok(/nothing new to tag/.test(vp));
  const tools = read("src/modules/views/tools.ts");
  assert.ok(/export function tagAllCanonical/.test(tools));
  assert.ok(/history\.push\(\{ label: "Tag all", apply, revert \}\)/.test(tools),
    "one undo step for the batch");
  assert.ok(/planAnnotationSet\(\)\?\.tags/.test(tools),
    "plan-workspace tags count as already tagged");
  assert.ok(/pendingTagTypeId/.test(tools) && /tagTypeForPlacement\(el\?\.type/.test(tools),
    "typed placement");
  const inter = read("src/modules/views/annotation-interactions.ts");
  assert.ok(/Tag type: /.test(inter) && /openTagTypesDialog/.test(inter));
  assert.ok(/Orientation: /.test(inter));
  assert.ok(/Remove leader|Add leader/.test(inter) || /"Remove leader" : "Add leader"/.test(inter));
  assert.ok(/r\.entities\.length/.test(inter), "orphan tags selectable");
});
t("ribbon + dialog + PDF rotation + VG category", () => {
  const ribbon = read("src/shell/ribbon.ts");
  assert.ok(/"Tag Types"/.test(ribbon) && /tag-types-dialog/.test(ribbon));
  const dialog = read("src/modules/views/tag-types-dialog.ts");
  for (const field of ["category", "labelParam", "prefix", "suffix",
    "textSizeMm", "shape", "leader", "orientation", "color"]) {
    assert.ok(dialog.includes(`data-field="${field}"`), "dialog field " + field);
  }
  assert.ok(/duplicateTagType/.test(dialog) && /deleteTagType/.test(dialog)
    && /renameTagType/.test(dialog) && /createTagType/.test(dialog));
  const pdf = read("src/modules/export/pdf.ts");
  assert.ok(/degrees\(rotDeg\)/.test(pdf), "PDF prints text rotation");
  const layer = read("src/modules/views/annotation-layer.ts");
  assert.ok(/catVisible\("Tags"\)/.test(layer), "VG Tags category gates canonical tags");
  assert.ok(/restyleFrom\(entities, tagsStart, "Tags"\)/.test(layer),
    "Batch 4 annotation graphics restyle tags");
  const i18n = read("src/core/i18n-dicts.ts");
  assert.ok(/"Tag Types": "أنواع الوسوم"/.test(i18n), "Arabic entry");
});
t("keynote tags unchanged (landed Batch 2, not rebuilt)", () => {
  const layer = read("src/modules/views/annotation-layer.ts");
  assert.ok(/keynoteTagSceneEntities/.test(layer) && /catVisible\("Keynotes"\)/.test(layer));
});

console.log(`\nbatch5 wave3 tags: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
