/**
 * Batch 7 Wave 1 — schedule sources and fields (audit 63, 64, 65 partly).
 *
 * Behavioural on the pure modules (schedule-category, schedule-fields,
 * schedule-catalog, schedule-builder, schedule-store — compiled from
 * the real TypeScript); static scans where the surface is DOM/store
 * bound (generator wiring, panel dialogs, templates, AI tool).
 *
 * The catalog cross-check is the class test: every catalog category
 * must classify to a real row source, none may return the whole
 * model, and the IFC-only set is pinned so a future catalog entry
 * cannot silently become an always-empty (or always-full) schedule.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch7w1-"));
execSync(
  `npx tsc src/modules/schedules/schedule-category.ts src/modules/schedules/schedule-fields.ts ` +
    `src/modules/schedules/schedule-catalog.ts src/modules/schedules/schedule-builder.ts ` +
    `src/modules/schedules/schedule-store.ts ` +
    `--outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: ROOT, stdio: "inherit" },
);
const cat = require(path.join(out, "schedules", "schedule-category.js"));
const fields = require(path.join(out, "schedules", "schedule-fields.js"));
const catalog = require(path.join(out, "schedules", "schedule-catalog.js"));
const builder = require(path.join(out, "schedules", "schedule-builder.js"));
const store = require(path.join(out, "schedules", "schedule-store.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const el = (type, extra = {}) => ({ type, params: {}, properties: {}, ...extra });

// ── Area source (audit 64) ──────────────────────────────────────────
t("AREAS is an explicit catalog category; IFCZONE stays zones-only", () => {
  const areas = catalog.CATEGORY_CATALOG.find((c) => c.ifc === "AREAS");
  assert.ok(areas, "Areas catalog entry missing");
  assert.strictEqual(areas.label, "Areas");
  assert.deepStrictEqual(areas.defaultColumns,
    ["number", "name", "level", "areaType", "area", "perimeter", "count"]);
  const zones = catalog.CATEGORY_CATALOG.find((c) => c.ifc === "IFCZONE");
  assert.ok(zones && /imported/i.test(zones.label), "Zones must be labelled imported-only");
  // An authored area is an Area, never a Zone; a wall is neither.
  assert.strictEqual(cat.authoredMatchesCategory(el("area"), "AREAS"), true);
  assert.strictEqual(cat.authoredMatchesCategory(el("area"), "IFCZONE"), false);
  assert.strictEqual(cat.authoredMatchesCategory(el("wall"), "AREAS"), false);
  assert.strictEqual(cat.authoredMatchesCategory(el("room"), "AREAS"), false);
  // No imported IFC class ever matches AREAS, and vice versa.
  assert.strictEqual(cat.ifcMatchesCategory("IFCZONE", "AREAS"), false);
  assert.strictEqual(cat.ifcMatchesCategory("IFCZONE", "IFCZONE"), true);
});

t("area row values: number/name/level/type/area/perimeter, blanks not invented", () => {
  const v = fields.areaRowValues(
    { number: "A-01", name: "Gross L1", area: 412.3456, perimeter: 88.1, areaType: "gross", properties: {} },
    "Level 1",
  );
  assert.strictEqual(v.number, "A-01");
  assert.strictEqual(v.mark, "A-01");
  assert.strictEqual(v.name, "Gross L1");
  assert.strictEqual(v.level, "Level 1");
  assert.strictEqual(v.type, "gross");
  assert.strictEqual(v.areaType, "gross");
  assert.strictEqual(v.category, "AREAS");
  assert.strictEqual(v.area, 412.346);
  assert.strictEqual(v.perimeter, 88.1);
  assert.strictEqual(v.count, 1);
  // The Area record has no scheme/department/occupancy fields:
  // blank unless properties actually carry them.
  assert.strictEqual(v.scheme, "");
  assert.strictEqual(v.department, "");
  assert.strictEqual(v.occupancy, "");
  const v2 = fields.areaRowValues(
    { number: "A-02", name: "Rentable", area: 10, perimeter: 14, areaType: "rentable",
      properties: { areaScheme: "Rentable", department: "Retail" } },
    "",
  );
  assert.strictEqual(v2.scheme, "Rentable");
  assert.strictEqual(v2.department, "Retail");
  assert.strictEqual(v2.level, "");
});

t("room row values keep department/occupancy and gain scheme", () => {
  const v = fields.roomRowValues(
    { number: "101", name: "Office", area: 20, perimeter: 18, height: 3,
      department: "Admin", occupancy: "Office", properties: {} },
    "Level 0",
  );
  assert.strictEqual(v.category, "SPACE");
  assert.strictEqual(v.volume, 60);
  assert.strictEqual(v.department, "Admin");
  assert.strictEqual(v.occupancy, "Office");
  assert.strictEqual(v.scheme, "");
});

// ── Multi-category (audit 63) ───────────────────────────────────────
t("definitionCategories: list wins, legacy single falls back, empty = all", () => {
  assert.strictEqual(cat.definitionCategories({ category: null }), null);
  assert.strictEqual(cat.definitionCategories({ category: null, categories: [] }), null);
  assert.strictEqual(cat.definitionCategories({ category: "", categories: ["", " "] }), null);
  assert.deepStrictEqual(cat.definitionCategories({ category: "IFCDOOR" }), ["IFCDOOR"]);
  assert.deepStrictEqual(
    cat.definitionCategories({ category: "IFCDOOR", categories: ["ifcwall", "IFCDOOR", "ifcwall"] }),
    ["IFCWALL", "IFCDOOR"],
  );
  assert.deepStrictEqual(
    cat.definitionCategories({ category: null, categories: ["AREAS"] }), ["AREAS"]);
});

t("multi-category authored matching is ANY, unknown entries do not widen", () => {
  const model = ["wall", "door", "window", "slab", "area", "room"].map((x) => el(x));
  const hits = model.filter((e) =>
    cat.authoredMatchesCategories(e, ["IFCDOOR", "IFCWINDOW"])).map((e) => e.type);
  assert.deepStrictEqual(hits, ["door", "window"]);
  const withUnknown = model.filter((e) =>
    cat.authoredMatchesCategories(e, ["IFCDOOR", "IFCNOTAREALTHING"])).map((e) => e.type);
  assert.deepStrictEqual(withUnknown, ["door"]);
  assert.strictEqual(model.filter((e) => cat.authoredMatchesCategories(e, null)).length, model.length);
  assert.strictEqual(model.filter((e) => cat.authoredMatchesCategories(e, [])).length, model.length);
  // Spaces/Areas join a multi-category schedule only when named.
  assert.deepStrictEqual(
    model.filter((e) => cat.authoredMatchesCategories(e, ["IFCSPACE", "AREAS"])).map((e) => e.type),
    ["area", "room"],
  );
});

t("multi-category IFC matching keeps aliases, exact otherwise", () => {
  assert.strictEqual(cat.ifcMatchesCategories("IFCWALLSTANDARDCASE", ["IFCDOOR", "IFCWALL"]), true);
  assert.strictEqual(cat.ifcMatchesCategories("IFCBUILDINGSTOREY", ["IFCBUILDING"]), false);
  assert.strictEqual(cat.ifcMatchesCategories("IFCDUCTSEGMENT", ["IFCFLOWSEGMENT"]), true);
  assert.strictEqual(cat.ifcMatchesCategories("IFCDOOR", null), true);
  assert.strictEqual(cat.ifcMatchesCategories("IFCDOOR", []), true);
});

t("builder honours categories (was declared and ignored)", () => {
  const def = builder.buildSchedule({ name: "Openings", categories: ["IFCDOOR", "ifcwindow", "IFCDOOR"] });
  assert.deepStrictEqual(def.categories, ["IFCDOOR", "IFCWINDOW"]);
  assert.strictEqual(def.category, "IFCDOOR", "category mirrors first entry");
  assert.strictEqual(def.columns[0].key, "category", "multi leads with Category column");
  assert.deepStrictEqual(def.grouping.map((g) => g.key), ["category"]);
  assert.strictEqual(def.sortBy, "category");
  assert.ok(/Multi-category/.test(def.description));

  const single = builder.buildSchedule({ name: "Areas", category: "area" });
  assert.strictEqual(single.category, "AREAS");
  assert.strictEqual(single.categories, undefined);
  assert.ok(single.columns.some((c) => c.key === "areaType"));

  const std = builder.buildSchedule({ name: "Std walls", category: "IFCWALLSTANDARDCASE" });
  assert.strictEqual(std.category, "IFCWALLSTANDARDCASE", "exact match not swallowed by IFCWALL");

  const unknown = builder.buildSchedule({ name: "Mystery", category: "ifcnotathing" });
  assert.strictEqual(unknown.category, "IFCNOTATHING", "unknown kept, matches nothing honestly");

  const all = builder.buildSchedule({ name: "All" });
  assert.strictEqual(all.category, null);
  assert.strictEqual(all.categories, undefined);
});

t("store normalize sanitizes categories, drops malformed lists", () => {
  const good = store.normalizeStoredSchedule(
    { name: "X", category: "IFCDOOR", categories: ["IFCDOOR", "IFCWINDOW"], columns: [] });
  assert.deepStrictEqual(good.categories, ["IFCDOOR", "IFCWINDOW"]);
  const bad = store.normalizeStoredSchedule(
    { name: "X", category: "IFCDOOR", categories: "IFCDOOR", columns: [] });
  assert.strictEqual(bad.categories, undefined);
  const mixed = store.normalizeStoredSchedule(
    { name: "X", category: null, categories: ["AREAS", 42, ""], columns: [] });
  assert.deepStrictEqual(mixed.categories, ["AREAS"]);
});

// ── Arbitrary parameter fields (audit 65) ───────────────────────────
t("param column keys round-trip and build a column", () => {
  assert.strictEqual(fields.isParamColumnKey("param:FireRating"), true);
  assert.strictEqual(fields.isParamColumnKey("param:"), false);
  assert.strictEqual(fields.isParamColumnKey("fireRating"), false);
  assert.strictEqual(fields.paramNameFromKey("param:Fire Rating"), "Fire Rating");
  const col = fields.makeParamColumn("FireRating");
  assert.deepStrictEqual(
    { key: col.key, header: col.header, format: col.format },
    { key: "param:FireRating", header: "FireRating", format: "text" });
  assert.strictEqual(builder.getColumnTemplate("param:AcousticRating").header, "AcousticRating");
  for (const key of ["number", "department", "occupancy", "perimeter", "areaType", "scheme", "category"]) {
    assert.ok(builder.getColumnTemplate(key), `built-in column ${key} missing`);
  }
});

t("param resolution: precedence, case-insensitive, nested psets, blank missing", () => {
  const sources = [
    { FireRating: "60", acoustic: 45, nested: { deep: 1 }, layers: [1, 2] },
    { firerating: "30", width: 0.9, isExternal: true },
    { Pset_WallCommon: { FireRating: "90", LoadBearing: false } },
  ];
  assert.strictEqual(fields.resolveParamValue(sources, "FireRating"), "60", "earlier source wins");
  assert.strictEqual(fields.resolveParamValue(sources, "firerating"), "60", "case-insensitive");
  assert.strictEqual(fields.resolveParamValue(sources, "Acoustic"), 45);
  assert.strictEqual(fields.resolveParamValue(sources, "width"), 0.9);
  assert.strictEqual(fields.resolveParamValue(sources, "isExternal"), "Yes");
  assert.strictEqual(fields.resolveParamValue(sources, "LoadBearing"), "No", "nested pset");
  assert.strictEqual(fields.resolveParamValue(sources, "NoSuchParam"), null, "missing = blank");
  assert.strictEqual(fields.resolveParamValue(sources, "layers"), null, "array = blank");
  assert.strictEqual(fields.resolveParamValue([null, undefined, {}], "FireRating"), null);
  assert.strictEqual(fields.resolveParamValue(sources, "  "), null);
});

t("collectParameterNames lists only scalar params actually present", () => {
  const names = fields.collectParameterNames([
    { FireRating: "60", polygon: [{ x: 1 }], height: 3 },
    { firerating: "30", Pset: { AcousticRating: 45, Empty: null } },
    null,
  ]);
  assert.deepStrictEqual(names, ["AcousticRating", "FireRating", "height"]);
});

t("attachParamColumns fills param columns only", () => {
  const values = { name: "Wall 1" };
  fields.attachParamColumns(values,
    [{ key: "name", header: "Name", format: "text" },
     fields.makeParamColumn("FireRating"),
     fields.makeParamColumn("Missing")],
    [{ FireRating: "60" }]);
  assert.deepStrictEqual(values,
    { name: "Wall 1", "param:FireRating": "60", "param:Missing": null });
});

t("builder accepts param: column keys and de-duplicates columns", () => {
  const def = builder.buildSchedule({
    name: "Doors+", category: "IFCDOOR",
    columns: ["mark", "param:AcousticRating", "mark", "param:AcousticRating"],
  });
  assert.deepStrictEqual(def.columns.map((c) => c.key),
    ["mark", "param:AcousticRating"]);
  assert.strictEqual(def.columns[1].header, "AcousticRating");
});

t("column edit helpers: add/remove/move/rename rules", () => {
  let cols = [{ key: "a", header: "A", format: "text" }, { key: "b", header: "B", format: "text" }];
  cols = fields.addScheduleColumn(cols, { key: "c", header: "C", format: "text" });
  assert.deepStrictEqual(cols.map((c) => c.key), ["a", "b", "c"]);
  assert.strictEqual(fields.addScheduleColumn(cols, cols[0]), cols, "duplicate add is a no-op");
  cols = fields.moveScheduleColumn(cols, "c", -1);
  assert.deepStrictEqual(cols.map((c) => c.key), ["a", "c", "b"]);
  assert.strictEqual(fields.moveScheduleColumn(cols, "a", -1), cols, "move clamps at start");
  assert.strictEqual(fields.moveScheduleColumn(cols, "b", 1), cols, "move clamps at end");
  cols = fields.renameScheduleColumn(cols, "c", "  Renamed  ");
  assert.strictEqual(cols[1].header, "Renamed");
  assert.strictEqual(fields.renameScheduleColumn(cols, "c", "   "), cols, "blank rename keeps header");
  cols = fields.removeScheduleColumn(cols, "a");
  assert.deepStrictEqual(cols.map((c) => c.key), ["c", "b"]);
});

// ── Catalog cross-check (audit 63 class test) ───────────────────────
t("every catalog category has a defined source and never leaks the model", () => {
  const model = ["wall", "door", "window", "slab", "column", "beam", "duct", "pipe",
    "equipment", "generic", "terrain", "grid", "room", "area"].map((x) => el(x));
  for (const entry of catalog.CATEGORY_CATALOG) {
    const sources = cat.scheduleCategorySources(entry.ifc);
    assert.ok(sources.length > 0, entry.ifc + " has no row source");
    const hits = model.filter((e) => cat.authoredMatchesCategory(e, entry.ifc));
    assert.ok(hits.length < model.length, entry.ifc + " matched every element");
    if (entry.ifc !== "AREAS") {
      assert.ok(sources.includes("ifc"), entry.ifc + " must match imported rows of its class");
      assert.strictEqual(cat.ifcMatchesCategory(entry.ifc, entry.ifc), true);
    } else {
      assert.ok(!sources.includes("ifc"), "AREAS must not claim an IFC source");
      assert.ok(sources.includes("areas") && sources.includes("authored"));
    }
    // Default columns/grouping/sort must resolve to real column templates.
    for (const key of [...entry.defaultColumns, ...entry.defaultGrouping, entry.defaultSort]) {
      assert.ok(builder.getColumnTemplate(key), `${entry.ifc} default field ${key} has no column template`);
    }
  }
});

t("IFC-only catalog categories are exactly the pinned set", () => {
  const ifcOnly = catalog.CATEGORY_CATALOG
    .filter((e) => {
      const s = cat.scheduleCategorySources(e.ifc);
      return s.length === 1 && s[0] === "ifc";
    })
    .map((e) => e.ifc)
    .sort();
  // These honestly yield empty schedules until a model with that IFC
  // class is imported; anything joining/leaving this set must be a
  // reviewed change, not a side effect.
  assert.deepStrictEqual(ifcOnly, [
    "IFCBUILDING", "IFCBUILDINGSTOREY", "IFCPAVEMENT", "IFCPLATE",
    "IFCRAIL", "IFCREINFORCINGBAR", "IFCROAD", "IFCSITE", "IFCZONE",
  ]);
});

// ── Wiring (static scans: generator/panel/templates/AI) ─────────────
t("generator wires areas, multi-category and param columns", () => {
  const gen = read("src/modules/schedules/schedule-generator.ts");
  assert.ok(gen.includes("roomsStore.listAreas()"), "area rows from the rooms store");
  assert.ok(gen.includes("areaRowValues") && gen.includes("roomRowValues"));
  assert.ok(gen.includes("definitionCategories(def)"), "one category resolution");
  assert.ok(gen.includes("authoredMatchesCategories") && gen.includes("ifcMatchesCategories"));
  assert.ok(gen.includes("attachParamColumns"), "param columns resolved at generation");
  assert.ok(gen.includes("export function listScheduleParameterNames"), "picker source exported");
  assert.ok(!gen.includes("def.category"), "no ad-hoc single-category reads left");
  // Areas excluded from all-elements is a documented choice, pinned:
  assert.ok(/NOT in the all-elements schedule/.test(gen), "area/all-elements choice documented");
});

t("panel offers multi-category checkboxes and a Fields editor (no prompt)", () => {
  const panel = read("src/features/schedules-panel.ts");
  assert.ok(panel.includes('box.type = "checkbox"'), "category checkboxes");
  assert.ok(panel.includes("categories: cats"), "multi spec passed to builder");
  assert.ok(panel.includes("openFieldsDialog") && panel.includes('"Fields…"'));
  assert.ok(panel.includes("listScheduleParameterNames(currentDefinition)"),
    "picker lists params present in scope");
  assert.ok(panel.includes("makeParamColumn"), "custom parameter entry");
  assert.ok(panel.includes("moveScheduleColumn") && panel.includes("renameScheduleColumn")
    && panel.includes("removeScheduleColumn"), "reorder/rename/remove wired");
  assert.ok(panel.includes("saveSchedule(currentDefinition)"),
    "field edits persist into a saved schedule");
});

t("templates and AI tool expose Areas / multi / param fields", () => {
  const tpl = read("src/modules/schedules/schedule-templates.ts");
  assert.ok(tpl.includes('"tpl-area", "Area Schedule", "AREAS"'), "Area Schedule template");
  const ai = read("src/features/ai-tools.ts");
  assert.ok(ai.includes("categories: { type: \"array\""), "create_schedule categories arg");
  assert.ok(ai.includes("param:<name>"), "param columns documented to the AI");
});

console.log(`\n=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
