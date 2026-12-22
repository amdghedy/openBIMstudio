/**
 * Batch 8 Wave 2 — DWG/DXF sheet export + layer mapping (audit 71).
 *
 * Behavioural on the pure cores (layer mapping presets/normalisation/
 * resolution, hatch pattern definitions, scene converter, sheet
 * builder) with the exported DXF parsed back through the real reader
 * (layouts, blocks, INSERT/ATTRIB, layers, hatch definitions), the
 * sheets store persistence path, and a real DXF→DWG→read-back round
 * trip of a sheet document through the committed CAD WASM when
 * present. Static scans pin the dialog/panel/command wiring and the
 * project-document save/restore path.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = async (n, f) => {
  try { await f(); pass++; console.log("  PASS " + n); }
  catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
};

const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

async function main() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch8w2-"));
  const entry = `
    export * as mapping from "./src/modules/export/cad-layer-mapping";
    export * as hatch from "./src/modules/export/cad-hatch";
    export * as viewCad from "./src/modules/export/view-to-cad";
    export * as sheetCad from "./src/modules/export/sheet-to-cad";
    export * as writer from "./src/modules/drawings/dxf-writer";
    export * as reader from "./src/modules/drawings/dxf-reader";
    export * as sheets from "./src/modules/sheets/sheets";
    export * as vgTypes from "./src/modules/view-templates/types";
    export * as objTypes from "./src/modules/object-styles/types";
    export * as fillTypes from "./src/modules/fill-patterns/types";
    export * as renderCore from "./src/modules/sheets/sheet-render-core";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
  });
  const B = require(path.join(out, "bundle.cjs"));
  const M = B.mapping, H = B.hatch, V = B.viewCad, SC = B.sheetCad;
  const W = B.writer, R = B.reader, S = B.sheets;

  // ── Layer mapping presets: class cross-check ─────────────────────
  await t("mapping: every VG category + subcategory has an entry in both presets", () => {
    for (const std of ["default", "aia"]) {
      const preset = M.cadLayerPreset(std);
      for (const c of B.vgTypes.STANDARD_CATEGORIES) {
        assert.ok(preset.entries[c.id], `${std} missing ${c.id}`);
        for (const sub of B.objTypes.SUBCATEGORIES[c.id] || []) {
          assert.ok(preset.entries[`${c.id}.${sub.id}`],
            `${std} missing ${c.id}.${sub.id}`);
        }
      }
      for (const f of M.SHEET_FURNITURE_KEYS) assert.ok(preset.entries[f.id], f.id);
      for (const b of M.SCENE_BAND_KEYS) assert.ok(preset.entries[b.id], b.id);
      assert.ok(preset.entries.Unmapped);
      for (const [k, e] of Object.entries(preset.entries)) {
        assert.strictEqual(M.cadLayerNameError(e.layer), null, `${std} ${k} ${e.layer}`);
        assert.ok(e.color >= 1 && e.color <= 255, `${std} ${k} colour`);
      }
    }
    const keys = M.cadMappingKeys().map((k) => k.key);
    for (const c of B.vgTypes.STANDARD_CATEGORIES) assert.ok(keys.includes(c.id), c.id);
  });
  await t("mapping: AIA preset uses AIA-style names, default is readable", () => {
    const d = M.cadLayerPreset("default"), a = M.cadLayerPreset("aia");
    assert.strictEqual(d.entries.Walls.layer, "A-WALL");
    assert.strictEqual(d.entries.Windows.layer, "A-WINDOW");
    assert.strictEqual(a.entries.Windows.layer, "A-GLAZ");
    assert.strictEqual(a.entries.Columns.layer, "S-COLS");
    assert.strictEqual(a.entries.Dimensions.layer, "A-ANNO-DIMS");
    assert.strictEqual(a.entries.Titleblock.layer, "A-ANNO-TTLB");
    assert.strictEqual(d.entries["Doors.Panel"].layer, "A-DOOR-PANEL");
    assert.strictEqual(d.entries["band:cut"].layer, "A-CUT");
    assert.strictEqual(d.entries.Unmapped.layer, "A-UNMAPPED");
  });
  await t("mapping: normalise fills missing, sanitises bad, keeps custom keys", () => {
    const m = M.normalizeCadLayerMapping({
      standardId: "custom",
      entries: {
        Walls: { layer: "MY WALLS<>", color: 999, lineweight: 0.5 },
        "IfcWallStandardCase": { layer: "X-WALL", color: 2 },
        "__proto__": { layer: "EVIL", color: 1 },
      },
    });
    assert.strictEqual(m.standardId, "custom");
    assert.strictEqual(m.entries.Walls.layer, "MY-WALLS");
    assert.strictEqual(m.entries.Walls.color, 255);
    assert.ok(m.entries.Doors, "missing category filled from default");
    assert.strictEqual(m.entries.IfcWallStandardCase.layer, "X-WALL");
    assert.ok(!("EVIL" === (m.entries.__proto__ || {}).layer));
    assert.strictEqual(M.normalizeCadLayerMapping(null).standardId, "default");
    assert.strictEqual(M.normalizeCadLayerMapping("junk").entries.Walls.layer, "A-WALL");
  });
  await t("mapping: resolution — exact, subcategory inherit, unmapped fallback", () => {
    const m = M.cadLayerPreset("default");
    assert.strictEqual(M.resolveCadLayer(m, "Walls").entry.layer, "A-WALL");
    delete m.entries["Doors.Panel"];
    const inherit = M.resolveCadLayer(m, "Doors.Panel");
    assert.strictEqual(inherit.entry.layer, "A-DOOR-PANEL");
    assert.strictEqual(inherit.unmapped, false);
    const un = M.resolveCadLayer(m, "IfcSomethingNew");
    assert.strictEqual(un.entry.layer, "A-UNMAPPED");
    assert.strictEqual(un.unmapped, true);
  });
  await t("mapping: matches-standard detection for the editor", () => {
    assert.ok(M.cadMappingMatchesStandard(M.cadLayerPreset("aia"), "aia"));
    const edited = M.cadLayerPreset("aia");
    edited.entries.Walls = { ...edited.entries.Walls, layer: "X-WALL" };
    assert.ok(!M.cadMappingMatchesStandard(edited, "aia"));
  });

  // ── Hatch pattern definitions ────────────────────────────────────
  await t("hatch: built-ins carry real families, scaled to drawing units", () => {
    const c = H.cadHatchPattern("concrete", 100);
    assert.strictEqual(c.solid, false);
    assert.strictEqual(c.name, "CONCRETE");
    assert.strictEqual(c.patternLines.length, 2);
    assert.ok(Math.abs(c.patternLines[0].offset[0] - 800) < 1e-9);
    assert.ok(Math.abs(c.patternLines[0].angle - Math.PI / 4) < 1e-9);
    const ansi = H.cadHatchPattern("ANSI31", 1);
    assert.strictEqual(ansi.patternLines.length, 1);
    // Every registry built-in has a definition (no name-only built-in).
    for (const info of B.fillTypes.builtinFillPatterns()) {
      if (info.id === "poche") continue;
      const p = H.cadHatchPattern(info.id, 1);
      assert.ok(!p.unknown, `built-in ${info.id} must not be name-only`);
      assert.ok(p.patternLines && p.patternLines.length, info.id);
    }
  });
  await t("hatch: user pattern families convert exactly; unknown reported", () => {
    const user = [{
      id: "my-cross", name: "My Cross", kind: "drafting",
      lines: [
        { angleDeg: 45, spacingMm: 4, offsetMm: 1, dashMm: [3, 2] },
        { angleDeg: 0, spacingMm: 6 },
      ],
    }];
    const p = H.cadHatchPattern("my-cross", 2, user);
    assert.strictEqual(p.name, "MY-CROSS");
    assert.strictEqual(p.patternLines.length, 2);
    assert.deepStrictEqual(p.patternLines[0].dashes, [6, 4]);
    assert.ok(Math.abs(p.patternLines[1].offset[1] - 12) < 1e-9);
    const un = H.cadHatchPattern("foreign-pattern", 1);
    assert.strictEqual(un.unknown, true);
    assert.strictEqual(un.patternLines, undefined);
    assert.strictEqual(H.cadHatchPattern("poche", 1).solid, true);
    assert.strictEqual(H.cadHatchPattern("sand", 1).approximated, true);
  });

  // ── Scene converter: category layers, dashes, hatch, text ───────
  const scene = {
    bounds: { minX: 0, minZ: 0, maxX: 10, maxZ: 8 },
    generatedAt: 0,
    layers: {
      cut: [
        { kind: "line", x1: 0, z1: 0, x2: 5, z2: 0, stroke: { color: "#111827", widthPt: 1, dash: null }, source: "wall-1" },
        { kind: "hatch", polygon: [[0, 0], [5, 0], [5, 0.2], [0, 0.2]], pattern: "concrete", color: "#374151", scale: 50, source: "wall-1", backgroundColor: "#e5e7eb" },
        { kind: "line", x1: 0, z1: 2, x2: 5, z2: 2, stroke: { color: "#111827", widthPt: 0.5, dash: [3, 1.5] }, category: "IfcNewThing" },
      ],
      project: [
        { kind: "polyline", points: [[1, 1], [2, 1], [2, 2]], closed: false, stroke: { color: "#111827", widthPt: 0.5, dash: null }, category: "Doors", subcategory: "Panel" },
        { kind: "line", x1: 0, z1: 3, x2: 5, z2: 3, stroke: { color: "#6b7280", widthPt: 0.5, dash: null } },
      ],
      overhead: [], below: [], grid: [], detail: [],
      annotation: [
        { kind: "text", x: 1, z: 4, text: "5000", anchor: "middle", sizePt: 7, rotation: 90, color: "#111827", category: "Dimensions", subcategory: "Text" },
      ],
      symbols: [],
    },
  };
  await t("scene: category/subcategory/band/unmapped layers + stats", () => {
    const { doc, stats } = V.sceneToDxfDocument(scene, {
      units: "mm", scale: 50, title: null,
      categoryOf: (e) => (e.source === "wall-1" ? "Walls" : null),
    });
    const layers = new Set(doc.entities.map((e) => e.layer));
    assert.ok(layers.has("A-WALL"), [...layers].join(","));
    assert.ok(layers.has("A-DOOR-PANEL"));
    assert.ok(layers.has("A-PROJ"), "uncategorised ink keeps band layer");
    assert.ok(layers.has("A-UNMAPPED"));
    assert.ok(layers.has("A-DIMENSION-TEXT"));
    assert.deepStrictEqual(stats.unmapped, ["IfcNewThing"]);
    const wallLayer = doc.layers.find((l) => l.name === "A-WALL");
    assert.strictEqual(wallLayer.lineweight, 0.35);
    // Dash pattern from the stroke becomes a named linetype definition
    // in drawing units (3mm paper at 1:50 = 150mm model).
    const dashed = doc.entities.find((e) => e.lineType && e.lineType.startsWith("OBS-"));
    assert.ok(dashed, "dashed entity carries a linetype");
    assert.deepStrictEqual(doc.linetypes[dashed.lineType], [150, -75]);
    // Rotated dimension text: scene rotation 90 (SVG-clockwise) is
    // -90 CCW in model space, normalised to 270.
    const text = doc.entities.find((e) => e.type === "TEXT");
    assert.strictEqual(text.rotation, 270);
    assert.ok(text.height > 100, "paper-true text height at 1:50");
  });
  await t("scene: hatch definition written into the DXF (not name-only)", () => {
    const { doc } = V.sceneToDxfDocument(scene, {
      units: "mm", scale: 50, title: null,
      categoryOf: () => "Walls",
    });
    const dxf = W.writeDxf(doc);
    assert.ok(dxf.includes("HATCH"), "HATCH entity present");
    assert.ok(dxf.includes("CONCRETE"), "pattern name present");
    // Group 78 = pattern definition line count; concrete has 2.
    assert.ok(/\n78\n2\n/.test(dxf), "pattern definition families written");
    const back = R.parseDxf(dxf);
    const hatches = back.entities.filter((e) => e.hatch);
    assert.ok(hatches.some((e) => e.hatch.solid), "background solid hatch");
    const patterned = hatches.find((e) => !e.hatch.solid);
    assert.ok(patterned, "patterned hatch survives parse");
    assert.strictEqual(patterned.layer, "A-WALL");
  });

  // ── Sheet builder: full composition, parsed back ─────────────────
  const sheetDef = (id, number, name, placeholder) => ({
    id, number, name, size: "A3", orientation: "landscape",
    viewports: [], placeholder: !!placeholder, createdAt: 0, updatedAt: 0,
  });
  const vpScene = {
    bounds: { minX: 0, minZ: 0, maxX: 10, maxZ: 6 },
    generatedAt: 0,
    layers: {
      cut: [
        { kind: "line", x1: -2, z1: 0, x2: 12, z2: 0, stroke: { color: "#111827", widthPt: 1, dash: null }, source: "wall-1" },
        { kind: "hatch", polygon: [[0, 0], [10, 0], [10, 0.2], [0, 0.2]], pattern: "brick", color: "#374151", scale: 50, source: "wall-1" },
      ],
      project: [], overhead: [], below: [], grid: [], detail: [],
      annotation: [
        { kind: "text", x: 5, z: 3, text: "Room 101", anchor: "middle", sizePt: 7, rotation: 0, color: "#111827", category: "Tags", subcategory: "Bubble" },
      ],
      symbols: [],
    },
  };
  const vp = {
    id: "vp-1", viewId: "view-1", viewType: "plan",
    x: 20, y: 20, width: 200, height: 120, scale: "1:50", detailNumber: 1,
  };
  const tf = {
    x: 20, y: 20, widthMm: 200, heightMm: 120, scaleDenom: 50,
    viewBox: { x: 0, y: -6, w: 10, h: 6 }, fitMode: "scale",
    rotation: 0, centerX: 120, centerY: 80,
  };
  const sheetInput = (sheet) => ({
    sheet: { ...sheet, viewports: [vp] },
    titleblock: { id: "tb-1", name: "Standard", size: "A3", fields: [], logoName: "acme.png" },
    titleblockRows: [
      { label: "Drawn", value: "AB" },
      { label: "Checked", value: "CD" },
      { label: "Date", value: "2026-12-21" },
    ],
    viewports: [{
      vp, viewName: "Floor Plan", scene: vpScene, transform: tf,
      caption: "1 - Floor Plan  1:50", showScaleBar: true,
      borderStyle: "solid",
    }, {
      vp: { ...vp, id: "vp-2", viewId: "gone", x: 240, width: 80, detailNumber: 2 },
      viewName: "gone", scene: null, transform: null, caption: null,
      showScaleBar: false, borderStyle: "solid",
      missingText: "View missing: gone",
    }],
    revisionTable: {
      x: 220, y: 180, width: 170, rowHeight: 5.5,
      columns: [
        { x: 0, width: 20, label: "Rev", key: "rev" },
        { x: 20, width: 80, label: "Description", key: "description" },
      ],
      rows: [{ rev: "P01", description: "Issued for review" }],
    },
    sheetLists: [{
      x: 20, y: 160, width: 150,
      lines: [
        { kind: "title", y: 160, height: 6, text: "Sheet List", cells: [] },
        { kind: "header", y: 166, height: 6, cells: [{ x: 20, width: 40, text: "Number" }] },
        { kind: "row", y: 172, height: 6, cells: [{ x: 20, width: 40, text: "A-101" }] },
      ],
    }],
    clouds: [{
      polyline: [[30, 30], [60, 30], [60, 50]],
      triangle: [[60, 50], [66, 50], [63, 44]],
      center: [63, 48], label: "P01",
    }],
    notes: [{ text: "General note", x: 20, y: 155 }],
    trueNorthAngle: 15,
  });

  await t("sheet: two sheets → one DXF, layout per sheet, parsed back", () => {
    const { doc, stats } = SC.buildSheetsCadDocument(
      [sheetInput(sheetDef("s1", "A-101", "Floor Plan")),
       sheetInput(sheetDef("s2", "A-102", "Roof Plan", true))],
      {
        mapping: M.cadLayerPreset("default"),
        categoryOf: (e) => (e.source === "wall-1" ? "Walls" : null),
      },
    );
    assert.strictEqual(doc.units, "mm");
    assert.strictEqual(doc.entities.length, 0, "model space empty (placed paper geometry)");
    assert.strictEqual(doc.layouts.length, 2);
    assert.strictEqual(doc.layouts[0].name, "A-101 - Floor Plan");
    assert.strictEqual(doc.layouts[1].name, "A-102 - Roof Plan");
    assert.ok(stats.blocks.some((n) => n.startsWith("OBS-TB-A-101")));
    assert.ok(stats.blocks.some((n) => n.startsWith("OBS-VPT-A-101")));
    assert.ok(stats.blocks.includes("OBS-NORTH-ARROW"));
    assert.ok(stats.clipped > 0, "wall line clipped to viewport frame");
    assert.ok(stats.logosByName.length === 2);
    assert.ok(stats.missingViewports.length === 2);

    const dxf = W.writeDxf(doc);
    const back = R.parseDxf(dxf, { nativeBlocks: true });
    assert.ok(back.layouts && back.layouts.length === 2,
      `layouts parsed: ${back.layouts && back.layouts.length}`);
    assert.deepStrictEqual(back.layouts.map((l) => l.name),
      ["A-101 - Floor Plan", "A-102 - Roof Plan"]);
    const layerNames = back.layers.map((l) => l.name);
    for (const name of ["A-WALL", "A-TAG-BUBBLE", "A-TITLEBLOCK",
      "A-SHEET-BORDER", "A-REVISION-TABLE", "A-SHEET-LIST",
      "A-NORTH-ARROW", "A-VIEWPORT-TITLE", "A-REVISION-CLOUD"]) {
      assert.ok(layerNames.includes(name), `layer ${name} in ${layerNames}`);
    }
    const layout1 = back.layouts[0];
    const inserts = layout1.entities.filter((e) => e.type === "INSERT");
    const tbInsert = inserts.find((e) => e.name.startsWith("OBS-TB-"));
    assert.ok(tbInsert, "titleblock INSERT in paper space");
    const attribs = Object.fromEntries(
      (tbInsert.attributes || []).map((a) => [a.tag, a.value]));
    assert.strictEqual(attribs.DRAWN, "AB");
    assert.strictEqual(attribs.CHECKED, "CD");
    assert.ok(String(attribs.SHEET_IDENTITY).includes("A-101"));
    const north = inserts.find((e) => e.name === "OBS-NORTH-ARROW");
    assert.ok(north && north.rotation === -15, "north insert carries true north");
    // Viewport geometry is paper-mm and inside the frame (A3 landscape
    // 420×297; frame x 20..220, DXF y 157..277).
    const wall = layout1.entities.find(
      (e) => e.type === "LINE" && e.layer === "A-WALL");
    assert.ok(wall, "wall line on A-WALL");
    assert.ok(Math.min(wall.start.x, wall.end.x) >= 20
      && Math.max(wall.start.x, wall.end.x) <= 220,
      `clipped to frame: ${wall.start.x}..${wall.end.x}`);
    assert.ok(wall.start.y > 150 && wall.start.y < 297, "paper-space mm");
    const texts = layout1.entities.filter((e) => e.type === "TEXT")
      .map((e) => e.value);
    for (const value of ["Room 101", "Issued for review", "Sheet List",
      "General note", "View missing: gone", "P01"]) {
      assert.ok(texts.includes(value), `text "${value}" in ${texts}`);
    }
    // Placeholder watermark only on the placeholder sheet.
    const texts2 = back.layouts[1].entities
      .filter((e) => e.type === "TEXT").map((e) => e.value);
    assert.ok(texts2.includes("PLACEHOLDER"));
    assert.ok(!texts.includes("PLACEHOLDER"));
    // Hatch definition survives in paper space.
    assert.ok(/\n78\n2\n/.test(dxf), "brick hatch families written");
    // Caption lives in the viewport-title block.
    const vptBlock = Object.values(back.blocks || {})
      .find((blk) => blk.name.startsWith("OBS-VPT-A-101"));
    assert.ok(vptBlock, "viewport title block parsed");
    assert.ok(vptBlock.entities.some(
      (e) => e.type === "TEXT" && e.value.includes("Floor Plan")));
  });
  await t("sheet: AIA mapping layers the same sheet AIA-style", () => {
    const { doc } = SC.buildSheetsCadDocument(
      [sheetInput(sheetDef("s1", "A-101", "Floor Plan"))],
      {
        mapping: M.cadLayerPreset("aia"),
        categoryOf: (e) => (e.source === "wall-1" ? "Walls" : null),
      },
    );
    const names = doc.layers.map((l) => l.name);
    assert.ok(names.includes("A-ANNO-TTLB"), names.join(","));
    assert.ok(names.includes("A-ANNO-TAGS-BUBBLE"), names.join(","));
  });
  await t("sheet: empty selection refuses instead of writing nothing", () => {
    assert.throws(
      () => SC.buildSheetsCadDocument([], { mapping: M.cadLayerPreset("default") }),
      /no sheets selected/);
  });

  // ── Store persistence ────────────────────────────────────────────
  await t("store: mapping persists in snapshot + session mirror, resets per project", () => {
    S.loadSheetsFromProject([], []);
    assert.strictEqual(S.getCadLayerMapping().standardId, "default");
    const custom = M.cadLayerPreset("aia");
    custom.standardId = "custom";
    custom.entries.Walls = { layer: "X-WALL", color: 1, lineweight: 0.5 };
    S.setCadLayerMapping(custom);
    assert.strictEqual(S.getCadLayerMapping().entries.Walls.layer, "X-WALL");
    const snap = S.getSheetsForSave();
    assert.strictEqual(snap.cadLayerMapping.entries.Walls.layer, "X-WALL");
    const mirror = JSON.parse(store.get("obs.sheets.v1"));
    assert.strictEqual(mirror.cadLayerMapping.entries.Walls.layer, "X-WALL");
    // Another project without a mapping resets to the default standard.
    S.loadSheetsFromProject([], [], undefined, undefined, undefined, undefined, undefined);
    assert.strictEqual(S.getCadLayerMapping().entries.Walls.layer, "A-WALL");
    S.loadSheetsFromProject([], [], undefined, undefined, undefined, undefined,
      snap.cadLayerMapping);
    assert.strictEqual(S.getCadLayerMapping().entries.Walls.layer, "X-WALL");
  });

  // ── DWG round trip of a sheet document (real WASM when present) ──
  const wasmPath = path.join(ROOT, "public", "cad-engine", "obim-cad-engine.wasm");
  if (fs.existsSync(wasmPath)) {
    await t("dwg: sheet DXF converts to DWG and reads back with sheets", async () => {
      const entry2 = `export * as acad from "./src/modules/drawings/acad-engine";`;
      await esbuild.build({
        stdin: { contents: entry2, resolveDir: ROOT, loader: "ts" },
        bundle: true, platform: "node", format: "cjs",
        outfile: path.join(out, "acad.cjs"), logLevel: "silent",
      });
      const A = require(path.join(out, "acad.cjs")).acad;
      const wasm = fs.readFileSync(wasmPath);
      assert.ok(await A.setAcadEngineForTests(
        wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength)));
      const { doc } = SC.buildSheetsCadDocument(
        [sheetInput(sheetDef("s1", "A-101", "Floor Plan")),
         sheetInput(sheetDef("s2", "A-102", "Roof Plan"))],
        {
          mapping: M.cadLayerPreset("default"),
          categoryOf: (e) => (e.source === "wall-1" ? "Walls" : null),
        },
      );
      const dwg = await A.exportDxfToDwg(W.writeDxf(doc));
      assert.strictEqual(Buffer.from(dwg.subarray(0, 6)).toString(), "AC1024");
      const back = (await A.parseWithAcadEngine(dwg, "sheets.dwg")).doc;
      const all = [...back.entities,
        ...(back.layouts || []).flatMap((l) => l.entities)];
      assert.ok(all.length > 20, `DWG read-back entities: ${all.length}`);
      assert.ok(back.layers.some((l) => l.name === "A-WALL"),
        "category layer survives DWG");
      assert.ok((back.layouts || []).length >= 1,
        "paper-space sheet(s) survive DWG");
    });
  } else {
    console.log("  SKIP dwg round trip (WASM missing)");
  }

  // ── Wiring pins ──────────────────────────────────────────────────
  await t("wiring: panel button, dialogs, commands, catalogue", () => {
    const panel = read("src/features/sheets-2d-panel.ts");
    assert.ok(panel.includes('mkBtn("Export CAD"'));
    assert.ok(panel.includes('exportCadBtn.dataset.act = "export-cad"'));
    const dlg = read("src/features/sheet-cad-export-panel.ts");
    for (const label of ["Export Sheets to CAD (DXF / DWG)",
      "One file, one layout per sheet", "Separate file per sheet (ZIP)",
      "Edit layer mapping…", "CAD Layer Mapping", "Save layer mapping",
      "export.sheet_cad", "export.cad_layer_mapping"]) {
      assert.ok(dlg.includes(label), label);
    }
    const catalog = JSON.parse(read("documentation/tool-catalog.json"));
    const ids = (catalog.tools || catalog).map((x) => x.id);
    assert.ok(ids.includes("export.sheet_cad"));
    assert.ok(ids.includes("export.cad_layer_mapping"));
    const projects = read("src/modules/projects/projects.ts");
    assert.ok(projects.includes("current.cadLayerMapping = snap.cadLayerMapping"));
    assert.ok(projects.includes("doc.cadLayerMapping"));
  });
  await t("wiring: annotation categories stamped for CAD layering", () => {
    const ann = read("src/modules/views/annotation-layer.ts");
    assert.ok(ann.includes("category: cat"));
    const plan = read("src/modules/views/generators/plan.ts");
    assert.ok(plan.includes('category: "Grids"'));
    assert.ok(plan.includes('category: "Matchlines"'));
  });

  t("result line honesty: mergeStats merges byLayer (live proof found 0 layers)", () => {
    const panel = read("src/features/sheet-cad-export-panel.ts");
    assert.ok(panel.includes("agg.byLayer[k] = (agg.byLayer[k] ?? 0) + n"), "byLayer must merge or the result line reports 0 layers");
  });

  console.log(`\nbatch8-wave2-cad: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
