/**
 * Batch 7 Wave 3 — schedule write-back, keys, embedded, takeoff
 * (audit 65 remainder, 68).
 *
 * Behavioural on the pure modules (schedule-keys, schedule-writeback,
 * schedule-takeoff, schedule-display, schedule-sheet-layout,
 * schedule-store, schedule-builder — compiled from the real
 * TypeScript); static scans where the surface is DOM/generator bound
 * (panel cell editor, generator kind branches).
 *
 * Load-bearing pins: a driven cell is read-only with its reason, a
 * duplicate mark / non-numeric numeric edit is refused and changes
 * nothing, mass is blank without a real density, "(no material)" is
 * stated not dropped, embedded/layer rows stay out of totals.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch7w3-"));
execSync(
  `npx tsc src/modules/schedules/schedule-keys.ts src/modules/schedules/schedule-writeback.ts ` +
    `src/modules/schedules/schedule-takeoff.ts src/modules/schedules/schedule-display.ts ` +
    `src/modules/schedules/schedule-sheet-layout.ts src/modules/schedules/schedule-store.ts ` +
    `src/modules/schedules/schedule-builder.ts ` +
    `--outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: ROOT, stdio: "inherit" },
);
const find = (n) => {
  const w = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = w(p); if (r) return r; }
      else if (f.name === n) return p;
    }
  };
  return w(out);
};
const keys = require(find("schedule-keys.js"));
const wb = require(find("schedule-writeback.js"));
const takeoff = require(find("schedule-takeoff.js"));
const disp = require(find("schedule-display.js"));
const layout = require(find("schedule-sheet-layout.js"));
const store = require(find("schedule-store.js"));
const builder = require(find("schedule-builder.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const keyDef = {
  id: "sch-key", name: "Door Finish Keys", category: "IFCDOOR", levelName: null,
  kind: "key",
  keySchedule: {
    keyParameter: "DoorFinishKey",
    drivenFields: ["Finish", "fireRating"],
    keys: [
      { name: "Oak", values: { Finish: "Oak veneer", fireRating: "30" } },
      { name: "Steel", values: { Finish: "Powder coat", fireRating: "60" } },
    ],
  },
  columns: keys.keyScheduleColumns({
    keyParameter: "DoorFinishKey", drivenFields: ["Finish", "fireRating"], keys: [],
  }),
};
const stdDef = { id: "sch-door", name: "Doors", category: "IFCDOOR", levelName: null, columns: [] };
const authoredRow = (extra = {}) => ({
  id: "authored:d1", source: "authored", values: { mark: "D1" },
  link: { kind: "authored", authoredId: "d1" }, ...extra,
});

// ── Cell editability ────────────────────────────────────────────────
t("editability: writable fields, computed/IFC/formula/subtotal read-only with reasons", () => {
  const col = (key, format = "text") => ({ key, header: key, format });
  for (const k of ["mark", "name", "material", "fireRating", "param:Finish"]) {
    assert.strictEqual(wb.cellEditability(stdDef, authoredRow(), col(k)).editable, true, k);
  }
  const ro = [
    [authoredRow(), col("area", "area")],
    [authoredRow(), col("width", "length")],
    [authoredRow(), col("count", "count")],
    [authoredRow(), col("level")],
    [authoredRow(), col("calc", "formula")],
    [{ ...authoredRow(), source: "ifc" }, col("mark")],
    [{ ...authoredRow(), subtotal: true }, col("mark")],
    [authoredRow(), col("mystery")],
  ];
  for (const [row, c] of ro) {
    const e = wb.cellEditability(stdDef, row, c);
    assert.strictEqual(e.editable, false, c.key);
    assert.ok(e.reason && e.reason.length > 10, `${c.key} states why`);
  }
  // Key-assignment cell gets the dropdown editor; driven cell refuses.
  const assign = wb.cellEditability(stdDef, authoredRow(), col("param:DoorFinishKey"),
    { keyParameters: ["DoorFinishKey"] });
  assert.strictEqual(assign.editor, "key-select");
  const driven = wb.cellEditability(
    stdDef, authoredRow({ drivenKeys: { "param:Finish": "Oak" } }), col("param:Finish"));
  assert.strictEqual(driven.editable, false);
  assert.match(driven.reason, /Driven by key "Oak"/);
  // Material takeoff rows aggregate — read-only. Key rows edit key+driven.
  assert.strictEqual(wb.cellEditability({ ...stdDef, kind: "material" }, authoredRow(), col("material")).editable, false);
  assert.strictEqual(wb.cellEditability(keyDef, { id: "key:Oak", source: "authored", values: {}, keyName: "Oak" }, col("key")).editable, true);
  assert.strictEqual(wb.cellEditability(keyDef, { id: "key:Oak", source: "authored", values: {}, keyName: "Oak" }, col("count", "count")).editable, false);
});

// ── Authored write-back ─────────────────────────────────────────────
t("write-back: mark writes properties.Mark (tag source), duplicates refused", () => {
  const el = { id: "d1", name: "Door 1", properties: {}, params: {} };
  assert.strictEqual(wb.elementMark(el), "Door 1", "mark falls back to name");
  const ok = wb.applyAuthoredCellEdit(el, "mark", "D-101", { otherMarks: ["D-100"] });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(el.properties.Mark, "D-101");
  assert.strictEqual(wb.elementMark(el), "D-101");
  const dup = wb.applyAuthoredCellEdit(el, "mark", "d-100", { otherMarks: ["D-100"] });
  assert.strictEqual(dup.ok, false);
  assert.match(dup.reason, /already used/);
  assert.strictEqual(el.properties.Mark, "D-101", "refusal changes nothing");
  assert.strictEqual(wb.applyAuthoredCellEdit(el, "mark", "  ").ok, false);
  assert.strictEqual(wb.applyAuthoredCellEdit(el, "name", "Entry door").ok, true);
  assert.strictEqual(el.name, "Entry door");
});

t("write-back: material stores id+name together; free name clears stale id", () => {
  const el = { id: "w1", name: "Wall", properties: { materialId: "old", material: "Old" }, params: {} };
  wb.applyAuthoredCellEdit(el, "material", "Concrete C25/30", { materialId: "mat-1" });
  assert.deepStrictEqual(el.properties, { materialId: "mat-1", material: "Concrete C25/30" });
  wb.applyAuthoredCellEdit(el, "material", "Site mix", { materialId: null });
  assert.deepStrictEqual(el.properties, { material: "Site mix" });
  wb.applyAuthoredCellEdit(el, "material", "");
  assert.deepStrictEqual(el.properties, {});
});

t("write-back: param numeric/boolean validation, params vs properties home", () => {
  const el = {
    id: "d1", name: "Door",
    properties: { FireRating: 60, Rated: true },
    params: { sillHeight: 0.9 },
  };
  assert.strictEqual(wb.applyAuthoredCellEdit(el, "param:FireRating", "abc").ok, false);
  assert.strictEqual(el.properties.FireRating, 60, "non-numeric refused, value kept");
  assert.strictEqual(wb.applyAuthoredCellEdit(el, "param:FireRating", "90").ok, true);
  assert.strictEqual(el.properties.FireRating, 90);
  assert.strictEqual(wb.applyAuthoredCellEdit(el, "param:Rated", "maybe").ok, false);
  wb.applyAuthoredCellEdit(el, "param:Rated", "No");
  assert.strictEqual(el.properties.Rated, false);
  wb.applyAuthoredCellEdit(el, "param:sillHeight", "1.1");
  assert.strictEqual(el.params.sillHeight, 1.1, "params-only parameter stays in params");
  wb.applyAuthoredCellEdit(el, "param:Finish", "Oak");
  assert.strictEqual(el.properties.Finish, "Oak", "new custom parameter lands in properties");
  wb.applyAuthoredCellEdit(el, "param:Finish", "");
  assert.ok(!("Finish" in el.properties), "empty clears");
});

t("write-back: room/area number uniqueness, department/occupancy/scheme homes", () => {
  const room = { id: "r1", number: "101", name: "Office", properties: {} };
  assert.strictEqual(wb.applySpatialCellEdit(room, "room", "number", "102", { otherNumbers: ["102"] }).ok, false);
  assert.strictEqual(room.number, "101");
  assert.strictEqual(wb.applySpatialCellEdit(room, "room", "mark", "103", { otherNumbers: ["102"] }).ok, true);
  assert.strictEqual(room.number, "103", "mark column edits the room number");
  wb.applySpatialCellEdit(room, "room", "department", "Admin");
  assert.strictEqual(room.department, "Admin");
  wb.applySpatialCellEdit(room, "room", "scheme", "Rentable");
  assert.strictEqual(room.properties.scheme, "Rentable");
  const area = { id: "a1", number: "A1", name: "Gross", areaType: "gross", properties: {} };
  assert.strictEqual(wb.applySpatialCellEdit(area, "area", "areaType", "banana").ok, false);
  wb.applySpatialCellEdit(area, "area", "type", "Rentable");
  assert.strictEqual(area.areaType, "rentable");
  wb.applySpatialCellEdit(area, "area", "department", "Retail");
  assert.strictEqual(area.properties.department, "Retail", "area department lives in properties");
});

// ── Keys ────────────────────────────────────────────────────────────
t("keys: assignment resolves, driven values override param + built-in cells", () => {
  const assignment = keys.resolveKeyAssignment(
    { DoorFinishKey: "oak", Finish: "Painted" }, [keyDef], () => true);
  assert.strictEqual(assignment.keyName, "Oak");
  const values = { "param:Finish": "Painted", fireRating: "15" };
  const driven = keys.applyKeyDrivenValues(values, assignment);
  assert.strictEqual(values["param:Finish"], "Oak veneer", "key wins over stored value");
  assert.strictEqual(values.fireRating, "30", "built-in column driven too");
  assert.strictEqual(driven["param:Finish"], "Oak");
  assert.strictEqual(driven.fireRating, "Oak");
  // Out of scope / dangling key / no assignment → own values read.
  assert.strictEqual(keys.resolveKeyAssignment({ DoorFinishKey: "Oak" }, [keyDef], () => false), null);
  assert.strictEqual(keys.resolveKeyAssignment({ DoorFinishKey: "Ghost" }, [keyDef], () => true), null);
  assert.strictEqual(keys.resolveKeyAssignment({}, [keyDef], () => true), null);
  assert.deepStrictEqual(keys.applyKeyDrivenValues({ a: 1 }, null), {});
});

t("keys: add/rename/remove/set-driven refuse honestly", () => {
  const cfg = keyDef.keySchedule;
  assert.strictEqual(keys.addKey(cfg, "oak").ok, false, "duplicate refused");
  assert.strictEqual(keys.addKey(cfg, "  ").ok, false);
  const added = keys.addKey(cfg, "Walnut");
  assert.strictEqual(added.ok, true);
  assert.deepStrictEqual(added.cfg.keys[2], { name: "Walnut", values: { Finish: null, fireRating: null } });
  assert.strictEqual(keys.renameKey(cfg, "Oak", "Steel").ok, false);
  assert.strictEqual(keys.renameKey(cfg, "Oak", "White Oak").cfg.keys[0].name, "White Oak");
  const refused = keys.removeKey(cfg, "Oak", 3);
  assert.strictEqual(refused.ok, false);
  assert.match(refused.reason, /3 element\(s\) still reference/);
  assert.strictEqual(keys.removeKey(cfg, "Oak", 0).cfg.keys.length, 1);
  assert.strictEqual(keys.setKeyDrivenValue(cfg, "Oak", "Nope", "x").ok, false);
  assert.strictEqual(keys.setKeyDrivenValue(cfg, "Oak", "Finish", "Smoked oak").cfg.keys[0].values.Finish, "Smoked oak");
  assert.strictEqual(cfg.keys[0].values.Finish, "Oak veneer", "helpers do not mutate the input");
});

// ── Material takeoff ────────────────────────────────────────────────
const library = [
  { id: "mat-conc", name: "Concrete C25/30", density: 2400 },
  { id: "mat-mystery", name: "Mystery Board" },
];

t("takeoff: material resolution follows materialId, orphan id stated", () => {
  assert.strictEqual(
    takeoff.resolveElementMaterial({ properties: { materialId: "mat-conc" } }, library).name,
    "Concrete C25/30", "dialog assignment (materialId only) resolves — the audit-68 blank");
  assert.strictEqual(
    takeoff.resolveElementMaterial({ properties: { material: "Site mix" } }, library).name,
    "Site mix");
  assert.strictEqual(
    takeoff.resolveElementMaterial({ properties: { materialId: "gone" } }, library).name,
    "(unknown material)");
  assert.strictEqual(takeoff.resolveElementMaterial({ properties: {} }, library).name, "");
});

t("takeoff: aggregation, (no material) last, mass only with real density", () => {
  const rows = takeoff.aggregateMaterialRows([
    { id: "1", category: "WALL", materialName: "Concrete C25/30", density: 2400, area: 10, volume: 2 },
    { id: "2", category: "SLAB", materialName: "Concrete C25/30", density: 2400, area: 20, volume: 4 },
    { id: "3", category: "WALL", materialName: "Mystery Board", area: 5, volume: 1 },
    { id: "4", category: "DOOR", materialName: "", area: null, volume: null },
  ]);
  assert.deepStrictEqual(rows.map((r) => r.values.material),
    ["Concrete C25/30", "Mystery Board", "(no material)"]);
  const conc = rows[0].values;
  assert.strictEqual(conc.count, 2);
  assert.strictEqual(conc.area, 30);
  assert.strictEqual(conc.volume, 6);
  assert.strictEqual(conc.mass, 14400);
  assert.strictEqual(conc.categoryBreakdown, "SLAB ×1, WALL ×1");
  assert.strictEqual(rows[1].values.mass, null, "no density → blank mass, never invented");
  assert.strictEqual(rows[2].values.count, 1, "unassigned counted, not dropped");
  assert.strictEqual(rows[2].values.mass, null);
});

t("takeoff: wall layers parse both formats, scale to wall, no invented core", () => {
  const layers = takeoff.parseWallLayerString(
    "Exterior Finish 0.025|#c4b59a; Structure Core 0.20|#a8a29e; Interior Finish 0.03|#e7e5e4", 0.255);
  assert.deepStrictEqual(layers.map((l) => l.name),
    ["Exterior Finish", "Structure Core", "Interior Finish"]);
  assert.ok(Math.abs(layers[1].thickness - 0.2) < 1e-9);
  assert.deepStrictEqual(
    takeoff.parseWallLayerString("Brick:0.1, Gypsum:0.015", 0.115).map((l) => l.name),
    ["Brick", "Gypsum"]);
  assert.deepStrictEqual(takeoff.parseWallLayerString("", 0.2), [], "no layers string → no rows");
  assert.deepStrictEqual(takeoff.parseWallLayerString("nonsense", 0.2), []);
  const scaled = takeoff.parseWallLayerString("A 0.1; B 0.1", 0.3);
  assert.ok(Math.abs(scaled[0].thickness - 0.15) < 1e-9, "scaled like the built geometry");
  const rows = takeoff.aggregateLayerRows([
    { id: "w1", faceArea: 12, thickness: 0.255, layers: "Gypsum Board 12.5 0.0125; Concrete C25/30 0.2425" },
    { id: "w2", faceArea: 8, thickness: 0.2, layers: null },
  ], [...library, { id: "mat-gyp", name: "Gypsum Board 12.5", density: 700 }]);
  assert.strictEqual(rows.length, 2, "unlayered wall contributes no layer rows");
  const conc = rows.find((r) => r.values.material === "Concrete C25/30").values;
  assert.strictEqual(conc.area, 12);
  assert.ok(Math.abs(conc.volume - 12 * 0.2425) < 1e-9);
  assert.ok(Math.abs(conc.mass - 12 * 0.2425 * 2400) < 1e-6);
  assert.match(conc.categoryBreakdown, /Wall layer ×1/);
});

// ── Embedded relations ──────────────────────────────────────────────
t("embedded: point-in-polygon + element centre from real param shapes", () => {
  const room = [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 }];
  assert.strictEqual(takeoff.pointInPolygon({ x: 2, z: 2 }, room), true);
  assert.strictEqual(takeoff.pointInPolygon({ x: 6, z: 2 }, room), false);
  assert.strictEqual(takeoff.pointInPolygon({ x: 2, z: 2 }, []), false);
  assert.deepStrictEqual(takeoff.elementPlanCentre({ start: [0, 0], end: [4, 2] }), { x: 2, z: 1 });
  assert.deepStrictEqual(takeoff.elementPlanCentre({ point: [1, 3] }), { x: 1, z: 3 });
  assert.strictEqual(takeoff.elementPlanCentre({}), null);
  assert.strictEqual(
    disp.embeddedRowSummary(
      [{ key: "mark", header: "Mark" }, { key: "width", header: "Width", format: "length" }, { key: "param:X", header: "X" }],
      { mark: "D1", width: 0.9, "param:X": null }),
    "Mark: D1 · Width: 0.900", "blank embedded fields skipped");
});

t("embedded: sheet layout indents sub-rows, excludes them from total count", () => {
  const def = {
    id: "s", name: "Walls", category: "IFCWALL", levelName: null,
    columns: [{ key: "mark", header: "Mark", format: "text" }, { key: "count", header: "Qty", format: "count" }],
    embedded: {
      relation: "hosted", category: "IFCDOOR",
      columns: [{ key: "mark", header: "Mark", format: "text" }, { key: "width", header: "Width", format: "length" }],
    },
  };
  const run = {
    rows: [
      { id: "authored:w1", source: "authored", values: { mark: "W1", count: 1 } },
      { id: "embedded:authored:w1:d1", source: "authored", embedded: true, parentId: "authored:w1", depth: 1, values: { mark: "D1", width: 0.9 } },
    ],
    totals: { count: 1 },
  };
  const table = layout.layoutScheduleTable(def, run);
  assert.strictEqual(table.rows[1].kind, "embedded");
  assert.match(table.rows[1].cells[0], /Mark: D1 · Width: 0\.900/);
  assert.strictEqual(table.totalsCells[0], "Grand total (1 rows)", "embedded not counted as a data row");
  const scene = layout.buildScheduleSceneFromRun(def, run);
  const texts = Object.values(scene.layers).flat()
    .filter((e) => e.kind === "text").map((e) => e.text);
  assert.ok(texts.some((x) => x.includes("Mark: D1")), "embedded line reaches the sheet scene");
});

// ── Definition persistence / builder ────────────────────────────────
t("store: kind/key/embedded/takeoff sanitize; malformed key config drops to standard", () => {
  const good = store.normalizeStoredSchedule(JSON.parse(JSON.stringify({
    ...keyDef,
    keySchedule: { ...keyDef.keySchedule, keys: [...keyDef.keySchedule.keys, { name: "Oak", values: {} }, { name: "", values: {} }] },
  })));
  assert.strictEqual(good.kind, "key");
  assert.strictEqual(good.keySchedule.keys.length, 2, "duplicate/blank keys dropped");
  const bad = store.normalizeStoredSchedule({
    id: "x", name: "Broken", category: null, levelName: null, columns: [],
    kind: "key", keySchedule: { keyParameter: "", drivenFields: [] },
  });
  assert.strictEqual(bad.kind, undefined, "key kind without config falls back to standard");
  assert.strictEqual(bad.keySchedule, undefined);
  const emb = store.normalizeStoredSchedule({
    id: "y", name: "Walls", category: "IFCWALL", levelName: null, columns: [],
    embedded: { relation: "hosted", category: "ifcdoor", columns: [{ key: "mark", header: "Mark", format: "text" }] },
  });
  assert.strictEqual(emb.embedded.category, "IFCDOOR");
  const mat = store.normalizeStoredSchedule({
    id: "z", name: "Takeoff", category: null, levelName: null, columns: [],
    kind: "material", materialTakeoff: { includeLayers: true },
    embedded: { relation: "hosted", category: null, columns: [{ key: "mark", header: "M", format: "text" }] },
  });
  assert.strictEqual(mat.materialTakeoff.includeLayers, true);
  assert.strictEqual(mat.embedded, undefined, "embedded does not attach to a takeoff");
});

t("builder: key/material kinds get their columns; broken key spec falls back", () => {
  const key = builder.buildSchedule({
    name: "Keys", category: "IFCDOOR", kind: "key",
    keySchedule: { keyParameter: "DoorFinishKey", drivenFields: ["Finish"], keys: [{ name: "Oak", values: { Finish: "Oak" } }] },
  });
  assert.strictEqual(key.kind, "key");
  assert.deepStrictEqual(key.columns.map((c) => c.key), ["key", "param:Finish", "count"]);
  const mat = builder.buildSchedule({ name: "Takeoff", kind: "material", materialTakeoff: { includeLayers: true } });
  assert.strictEqual(mat.kind, "material");
  assert.deepStrictEqual(mat.columns.map((c) => c.key),
    ["material", "categoryBreakdown", "count", "area", "volume", "mass"]);
  assert.strictEqual(mat.materialTakeoff.includeLayers, true);
  const broken = builder.buildSchedule({ name: "Broken", kind: "key" });
  assert.strictEqual(broken.kind, undefined);
  const emb = builder.buildSchedule({
    name: "Walls", category: "IFCWALL",
    embedded: { relation: "hosted", category: "IFCDOOR", columns: [{ key: "mark", header: "Mark", format: "text" }] },
  });
  assert.strictEqual(emb.embedded.relation, "hosted");
});

// ── Wiring pins (DOM/generator surfaces) ────────────────────────────
t("wiring: generator branches kinds, drives keys, inserts embedded/layers after totals", () => {
  const gen = read("src/modules/schedules/schedule-generator.ts");
  assert.match(gen, /definitionKind\(def\)/);
  assert.match(gen, /keyScheduleRows\(def, categories\)/);
  assert.match(gen, /materialTakeoffRows\(def, categories\)/);
  assert.match(gen, /resolveKeyAssignment\(el\.properties/);
  assert.match(gen, /drivenKeys/);
  assert.match(gen, /mark: elementMark\(el\)/, "schedule mark = tag mark");
  assert.match(gen, /material: resolveElementMaterial\(el, materialLibrary\(\)\)\.name/);
  assert.match(gen, /link: \{ kind: "room", authoredId: room\.id \}/);
  assert.match(gen, /link: \{ kind: "area", authoredId: area\.id \}/);
  const totalsAt = gen.indexOf("const totals: Record<string, number>");
  const embeddedAt = gen.indexOf("insertEmbeddedRows(def, all, keyDefs)");
  const layersAt = gen.indexOf("all = [...all, ...layerRows]");
  assert.ok(totalsAt > 0 && embeddedAt > totalsAt && layersAt > totalsAt,
    "embedded/layer detail inserted after totals — no double-count");
  assert.match(gen, /el\.hostId === parent\.link!\.authoredId/, "hosted relation uses real hostId");
  assert.match(gen, /pointInPolygon\(centre, room\.boundary\)/, "in-room relation uses room boundary");
});

t("wiring: panel edits through runUndoable/history/store, never a parallel write", () => {
  const panel = read("src/features/schedules-panel.ts");
  assert.match(panel, /runUndoable\(`Schedule edit/);
  assert.match(panel, /history\.push\(\{/);
  assert.match(panel, /roomsStore\.updateRoom\(record\.id, after\)/);
  assert.match(panel, /notifyModuleStateChanged\(\)/);
  assert.match(panel, /cellEditability\(currentDefinition, r, col/);
  assert.match(panel, /Read-only — \$\{editability\.reason\}/);
  assert.match(panel, /openCellEditor\(td, r, col/);
  assert.match(panel, /Enter commits · Esc cancels/);
  assert.match(panel, /key-select/);
  assert.match(panel, /openKeysDialog/);
  assert.match(panel, /openEmbeddedDialog/);
  assert.match(panel, /Wall layers: on/);
  assert.match(panel, /embeddedRowSummary\(/);
  assert.match(panel, /kindSel\.value === "key"/);
  assert.match(panel, /kindSel\.value === "material"/);
});

console.log(`\nbatch7-wave3: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
