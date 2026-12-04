/* M2b Phase 2a: the LibreDWG-toolkit exporters resolve native block references.
 * Before this slice, documentToSvg / documentToGeoJson / documentToPostScript /
 * auditDrawing / documentToJsonDump read only doc.entities, so every INSERT's content
 * vanished from exports without a word. Now they resolve via flattenInserts and say
 * so honestly when the resolve budget or a bad reference cuts content off.
 * No browser needed: the TS is compiled into a temp dir like cad-block-refs. */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "blk-consumer-"));
try { fs.symlinkSync(path.join(__dirname, "..", "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* zod is a runtime dep of compiled safeLoad (PE-20) */ }
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
execSync(`npx tsc src/modules/drawings/dxf-reader.ts src/modules/drawings/dwg-exporters.ts src/modules/drawings/block-refs.ts src/modules/drawings/aci.ts src/modules/cad-viewer/cad-2d-critical-gaps.ts src/modules/cad-viewer/acad-parity.ts src/features/cad-params.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop${flag}`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { parseDxf } = require(find(out, "dxf-reader.js"));
const E = require(find(out, "dwg-exporters.js"));
const { resolvedModelEntities } = require(find(out, "block-refs.js"));
const GAPS = require(find(out, "cad-2d-critical-gaps.js"));
const PARAMS = require(find(out, "cad-params.js"));
const PARITY = require(find(out, "acad-parity.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

// Same DXF helpers as tests/cad-block-refs.test.cjs.
const D = (...a) => a.flat().join("\n") + "\n";
const LINE = (x1, y1, x2, y2, layer = "0") => D(0, "LINE", 8, layer, 10, x1, 20, y1, 11, x2, 21, y2);
const CIRC = (x, y, r, layer = "0") => D(0, "CIRCLE", 8, layer, 10, x, 20, y, 40, r);
const BLOCK = (name, bx, by, body) => D(0, "BLOCK", 8, "0", 2, name, 70, 0, 10, bx, 20, by, 3, name) + body + D(0, "ENDBLK", 8, "0");
const INS = (name, x, y, o = {}) => {
  const a = [0, "INSERT", 8, o.layer ?? "L", 2, name, 10, x, 20, y];
  if (o.sx !== undefined) a.push(41, o.sx);
  if (o.sy !== undefined) a.push(42, o.sy);
  if (o.rot !== undefined) a.push(50, o.rot);
  if (o.attribs) a.push(66, 1);
  if (o.cols) a.push(70, o.cols, 71, o.rows, 44, o.dc, 45, o.dr);
  return D(...a) + (o.attribs ?? "") + (o.attribs ? D(0, "SEQEND", 8, o.layer ?? "L") : "");
};
const ATTRIB = (tag, val, x, y, h = 1, flags = 0) => D(0, "ATTRIB", 8, "L", 10, x, 20, y, 40, h, 1, val, 2, tag, 70, flags);
const file = (blocks, ents) => D(0, "SECTION", 2, "BLOCKS") + blocks + D(0, "ENDSEC", 0, "SECTION", 2, "ENTITIES") + ents + D(0, "ENDSEC", 0, "EOF");
const NATIVE = { nativeBlocks: true };

// Fixture A: one plain LINE plus DOOR (LINE + CIRCLE), FRAME (nested INSERT of DOOR),
// a scaled INSERT, a 2x1 MINSERT and an INSERT with an ATTRIB override.
// Resolved primitives: 1 plain + 2 scaled + 2 nested + 4 minsert + 3 attrib = 12;
// raw model entities: 1 LINE + 4 INSERTs = 5.
const DOOR = BLOCK("DOOR", 0, 0, LINE(0, 0, 1, 0) + CIRC(0.5, 0.5, 0.25));
const FRAME = BLOCK("FRAME", 0, 0, INS("DOOR", 0, 0));
const docA = parseDxf(file(DOOR + FRAME,
  LINE(0, 0, 10, 0, "L") +
  INS("DOOR", 10, 0, { sx: 2, sy: 2 }) +
  INS("FRAME", 0, 10) +
  INS("DOOR", 20, 0, { cols: 2, rows: 1, dc: 5, dr: 0 }) +
  INS("DOOR", 30, 0, { attribs: ATTRIB("TAG", "A1", 30.5, 0.5) })), NATIVE);

// Flat document (no blocks) for the regression check. Its SVG below is the golden
// string produced by the pre-change exporters (origin/main f4d1616); a flat doc must
// come out byte-identical after the change.
const FLAT_DOC = {
  layers: [{ name: "L", color: 7 }],
  entities: [
    { type: "LINE", layer: "L", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
    { type: "CIRCLE", layer: "L", center: { x: 5, y: 5 }, radius: 2 },
    { type: "LWPOLYLINE", layer: "L", points: [{ x: 0, y: 10 }, { x: 5, y: 12 }, { x: 10, y: 10 }], closed: false },
    { type: "TEXT", layer: "L", position: { x: 2, y: 2 }, value: "Door", height: 1 },
  ],
};
const GOLDEN_FLAT_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox="-1.48 -1.48 12.96 14.96" width="12.96" height="14.96">
<g transform="matrix(1,0,0,-1,0,26.96)" fill="none" stroke-width="0.012" stroke-linecap="round" stroke-linejoin="round" data-obs-dwg="model-space">
<line x1="0" y1="0" x2="10" y2="0" stroke="#ffffff"/>
<circle cx="5" cy="5" r="2" stroke="#ffffff"/>
<path d="M 0 10 L 5 12 L 10 10" stroke="#ffffff"/>
</g>
<text transform="translate(2 24.96) scale(1,-1)" font-size="1" text-anchor="start" fill="#ffffff" xml:space="preserve">Door</text>
</svg>
`;

t("SVG contains the resolved block geometry (scaled, nested, MINSERT, ATTRIB) and no INSERT literal", () => {
  const { svg } = E.documentToSvg(docA);
  assert.ok(svg.includes('<line x1="10" y1="0" x2="12" y2="0"'), "scaled INSERT line (10,0)-(12,0) missing");
  assert.ok(svg.includes('<circle cx="11" cy="1" r="0.5"'), "scaled INSERT circle missing");
  assert.ok(svg.includes('<line x1="0" y1="10" x2="1" y2="10"'), "nested INSERT line missing");
  assert.ok(svg.includes('<line x1="25" y1="0" x2="26" y2="0"'), "second MINSERT column missing");
  assert.ok(svg.includes(">A1</text>"), "ATTRIB override text missing");
  assert.ok(!/INSERT/i.test(svg), "SVG still mentions INSERT");
  assert.ok(!/truncated|could not be fully resolved/i.test(svg), "clean fixture must carry no truncation note");
});

t("GeoJSON feature count equals the resolved primitives (12), none an INSERT", () => {
  const gj = JSON.parse(E.documentToGeoJson(docA, { fileName: "a.dxf", generatedAt: 0 }));
  assert.equal(gj.features.length, 12);
  assert.ok(gj.features.every((f) => f.properties.dwgType !== "INSERT"));
  assert.equal(gj.features.filter((f) => f.geometry.type === "LineString").length, 6);
  assert.equal(gj.features.filter((f) => f.geometry.type === "Polygon").length, 5);
  assert.equal(gj.features.filter((f) => f.geometry.type === "Point").length, 1);
  assert.equal(gj.truncated, undefined);
});

t("PostScript draws the resolved children of the nested INSERT", () => {
  const ps = E.documentToPostScript(docA, "a");
  assert.ok(ps.includes("10 0 m 12 0 l"), "scaled INSERT line missing from PS");
  assert.ok(ps.includes("0 10 m 1 10 l"), "nested INSERT line missing from PS");
  assert.ok(!/truncated|could not be fully resolved/i.test(ps), "clean fixture must carry no truncation note");
});

t("audit counts resolved entities and lists the block definitions", () => {
  const r = E.auditDrawing(docA, { fileName: "a.dxf" });
  assert.equal(r.totals.entities, 12);
  assert.deepEqual(r.blocks, [{ name: "DOOR", entities: 2 }, { name: "FRAME", entities: 1 }]);
  assert.ok(!r.byType.some((b) => b.type === "INSERT"));
  assert.equal(r.byType.find((b) => b.type === "LINE").count, 6);
  assert.equal(r.truncated, undefined);
  assert.equal(r.incomplete, undefined);
});

t("JSON dump stays verbatim but answers what the file holds and resolves to", () => {
  const dump = JSON.parse(E.documentToJsonDump(docA, { fileName: "a.dxf", generatedAt: 0 }));
  assert.equal(dump.entities.length, 5, "dump keeps the raw model entities (1 LINE + 4 INSERTs)");
  assert.equal(dump.counts.entities, 5);
  assert.equal(dump.counts.resolvedEntities, 12);
  assert.deepEqual(dump.blocks, { DOOR: { entities: 2 }, FRAME: { entities: 1 } });
  assert.equal(dump.blocksTruncated, undefined);
});

t("flat document: all five functions behave exactly as before the change", () => {
  assert.equal(E.documentToSvg(FLAT_DOC).svg, GOLDEN_FLAT_SVG, "flat SVG must be byte-identical to the pre-change golden");
  const gj = JSON.parse(E.documentToGeoJson(FLAT_DOC, { fileName: "f.dxf", generatedAt: 0 }));
  assert.equal(gj.features.length, 4);
  assert.equal(gj.truncated, undefined);
  assert.equal(gj.incomplete, undefined);
  const ps = E.documentToPostScript(FLAT_DOC, "f");
  assert.ok(!/truncated|could not be fully resolved/i.test(ps));
  const dump = JSON.parse(E.documentToJsonDump(FLAT_DOC, { fileName: "f.dxf", generatedAt: 0 }));
  assert.equal(dump.blocks, undefined);
  assert.equal(dump.counts.resolvedEntities, undefined);
  assert.equal(dump.counts.entities, 4);
  const r = E.auditDrawing(FLAT_DOC, { fileName: "f.dxf" });
  assert.equal(r.totals.entities, 4);
  assert.equal(r.blocks, undefined);
  assert.equal(r.truncated, undefined);
});

t("hostile fixtures return with an honest note, never a hang or a throw", () => {
  const cyc = parseDxf(file(
    BLOCK("A", 0, 0, LINE(0, 0, 1, 1) + INS("B", 1, 1)) + BLOCK("B", 0, 0, LINE(0, 0, 2, 2) + INS("A", 2, 2)),
    INS("A", 0, 0)), NATIVE);
  const t0 = Date.now();
  const svg = E.documentToSvg(cyc).svg;
  assert.ok(/could not be fully resolved/.test(svg), "cyclic docs must carry the incomplete note in the SVG");
  const ra = E.auditDrawing(cyc);
  assert.equal(ra.incomplete, true);
  assert.ok(ra.issues.some((i) => i.code === "block-resolve-incomplete"));
  assert.ok(Date.now() - t0 < 8000, "cyclic doc took too long");
  let body = ""; for (let i = 0; i < 400; i++) body += LINE(i, 0, i, 1);
  const bomb = parseDxf(file(BLOCK("BIG", 0, 0, body), INS("BIG", 0, 0, { cols: 600, rows: 600, dc: 1, dr: 1 })), NATIVE);
  const t1 = Date.now();
  const rb = E.auditDrawing(bomb);
  assert.equal(rb.truncated, true);
  assert.ok(rb.issues.some((i) => i.code === "block-resolve-truncated"));
  assert.ok(Date.now() - t1 < 8000, "MINSERT bomb took too long");
});

// ── M2b Phase 2b: the shared resolver seam dwg-engine now imports through ───
// dwg-engine's CAD-import and THREE-preview loops iterate resolvedModelEntities
// (the module itself needs the cadEngine singleton + THREE, so the pure seam is
// what Node can test; the loops add no logic of their own beyond the type switch).
t("resolvedModelEntities: native doc resolves to primitives, no INSERT survives", () => {
  const r = resolvedModelEntities(docA);
  assert.equal(r.fromBlocks, true);
  assert.equal(r.incomplete, false);
  assert.equal(r.entities.length, 12, "1 plain + 2 scaled + 2 nested + 4 MINSERT + 3 ATTRIB");
  assert.ok(r.entities.every((e) => e.type !== "INSERT"));
  const scaled = r.entities.find((e) => e.type === "LINE" && e.start.x === 10 && e.start.y === 0);
  assert.ok(scaled && scaled.end.x === 12, "scaled INSERT line must arrive at (10,0)-(12,0)");
});

t("resolvedModelEntities: flat doc passes through untouched; hostile doc reports incomplete", () => {
  const flat = resolvedModelEntities(FLAT_DOC);
  assert.equal(flat.fromBlocks, false);
  assert.equal(flat.entities, FLAT_DOC.entities, "flat docs keep the same array (byte-identical behaviour)");
  const cyc = parseDxf(file(
    BLOCK("A", 0, 0, LINE(0, 0, 1, 1) + INS("B", 1, 1)) + BLOCK("B", 0, 0, LINE(0, 0, 2, 2) + INS("A", 2, 2)),
    INS("A", 0, 0)), NATIVE);
  const r = resolvedModelEntities(cyc);
  assert.equal(r.incomplete, true, "cyclic references must be reported, never silently dropped");
  assert.ok(r.entities.length > 0, "resolvable geometry still arrives");
});

// ── M2b Phase 2b: census / purge / standards consumers ─────────────────────
t("purgeEmptyLayers: a layer used only inside a block is not empty", () => {
  const doc = {
    layers: [{ name: "0" }, { name: "A" }, { name: "BLOCKONLY" }, { name: "UNUSED" }],
    entities: [{ type: "INSERT", layer: "A", name: "DOOR", position: { x: 0, y: 0 } }],
    blocks: { DOOR: { name: "DOOR", base: { x: 0, y: 0 }, attdefs: [], entities: [{ type: "LINE", layer: "BLOCKONLY", start: { x: 0, y: 0 }, end: { x: 1, y: 0 } }] } },
    layouts: [],
  };
  const removed = GAPS.purgeEmptyLayers(doc);
  assert.deepStrictEqual(removed, ["UNUSED"]);
  assert.ok(doc.layers.some((l) => l.name === "BLOCKONLY"), "block-only layer survives purge");
});

t("drawingPropsSummary: counts resolved geometry and states the references", () => {
  const s = GAPS.drawingPropsSummary(docA, "fixture.dxf");
  assert.ok(s.includes("Entities: 12"), "resolved count: " + s);
  assert.ok(s.includes("Block references: 4 (2 definition(s), 5 stored entities)"), "reference line: " + s);
  const flat = GAPS.drawingPropsSummary(FLAT_DOC, "flat.dxf");
  assert.ok(!flat.includes("Block references"), "flat summary unchanged");
});

t("checkStandards: block-internal references audited, block layer-0 not flagged", () => {
  const doc = {
    layers: [{ name: "0" }, { name: "A" }],
    linetypes: { CONTINUOUS: [] },
    textStyles: {},
    entities: [{ type: "LINE", layer: "0", start: { x: 0, y: 0 }, end: { x: 1, y: 0 } }],
    blocks: {
      DOOR: {
        name: "DOOR", base: { x: 0, y: 0 }, attdefs: [],
        entities: [
          { type: "LINE", layer: "GHOST", lineType: "NOSUCH", start: { x: 0, y: 0 }, end: { x: 1, y: 0 } },
          { type: "LINE", layer: "0", start: { x: 0, y: 0 }, end: { x: 2, y: 0 } },
        ],
      },
    },
  };
  const issues = PARAMS.checkStandards(doc);
  assert.ok(issues.some((i) => i.code === "LAYER" && i.message.includes("GHOST")), "dangling block layer flagged");
  assert.ok(issues.some((i) => i.code === "LTYPE" && i.message.includes("NOSUCH")), "undefined block linetype flagged");
  const zero = issues.find((i) => i.code === "LAYER0");
  assert.ok(zero && zero.message.startsWith("1 "), "only the model-space layer-0 object counts: " + (zero && zero.message));
});

t("prefixXrefLayers: native XREF definitions are namespaced, layer-0 inheritance kept", () => {
  const xref = parseDxf(file(
    BLOCK("DOOR", 0, 0, LINE(0, 0, 1, 0, "0") + CIRC(0.5, 0.5, 0.25, "GLASS")) +
    BLOCK("FRAME", 0, 0, INS("door", 0, 0, { layer: "GLASS" })),
    INS("FRAME", 5, 5, { layer: "WALLS" }) + INS("MISSING", 9, 9, { layer: "WALLS" })), NATIVE);
  const merged = PARITY.prefixXrefLayers(xref.layers, xref.entities, "plan", xref.blocks);
  assert.ok(merged.blocks["XREF_plan|DOOR"], "definition namespaced");
  assert.ok(merged.blocks["XREF_plan|FRAME"], "nested definition namespaced");
  const doorKids = merged.blocks["XREF_plan|DOOR"].entities;
  assert.equal(doorKids[0].layer, "0", "layer-0 child stays layer 0 so it inherits the reference layer");
  assert.equal(doorKids[1].layer, "XREF_plan|GLASS", "named child layer prefixed");
  const nested = merged.blocks["XREF_plan|FRAME"].entities[0];
  assert.equal(nested.name, "XREF_plan|DOOR", "nested INSERT renamed to the prefixed definition (case-insensitive match)");
  assert.equal(nested.layer, "XREF_plan|GLASS", "nested INSERT layer prefixed");
  assert.equal(merged.entities[0].name, "XREF_plan|FRAME", "model INSERT renamed");
  assert.equal(merged.entities[0].layer, "XREF_plan|WALLS", "model INSERT layer prefixed");
  assert.equal(merged.entities[1].name, "MISSING", "reference to an unknown definition is left untouched, still honestly unresolved");
  // The merged document resolves: the layer-0 line inherits the nested
  // reference layer (GLASS), the circle keeps its own prefixed layer.
  const host = { layers: merged.layers, entities: merged.entities, blocks: merged.blocks };
  const r = resolvedModelEntities(host);
  assert.equal(r.entities.length, 2, "both primitives resolve through two reference levels");
  assert.ok(r.entities.some((e) => e.type === "LINE" && e.layer === "XREF_plan|GLASS"), "layer-0 inheritance reaches the prefixed reference layer");
  assert.ok(r.entities.some((e) => e.type === "CIRCLE" && e.layer === "XREF_plan|GLASS"), "circle keeps its prefixed layer");
  assert.equal(r.incomplete, true, "the MISSING reference is reported, never silently dropped");
});

t("prefixXrefLayers: legacy call without blocks prefixes entities exactly as before", () => {
  const merged = PARITY.prefixXrefLayers(
    [{ name: "0" }, { name: "A" }],
    [{ type: "LINE", layer: "A", start: { x: 0, y: 0 }, end: { x: 1, y: 0 } }, { type: "LINE", layer: "0", start: { x: 0, y: 0 }, end: { x: 2, y: 0 } }],
    "old");
  assert.deepStrictEqual(merged.layers.map((l) => l.name), ["XREF_old|0", "XREF_old|A"]);
  assert.deepStrictEqual(merged.entities.map((e) => e.layer), ["XREF_old|A", "XREF_old|0"]);
  assert.equal(merged.blocks, undefined, "no blocks in, no blocks out");
});

// ── M2b Phase 2 consumer audit (inventory, not pass/fail) ──────────────────
// Every src/ file that reads doc.entities, and what it does with INSERTs.
// Verdicts: safe | blind | cosmetic-only | fixed (this slice) | mixed.
// "blind" rows are the Slice 2 fix list; "cosmetic-only" rows understate counts
// but cannot lose geometry. Kept as data so Slices 2-4 can work from it.
const INVENTORY = [
  ["src/features/cad-params.ts", "fixed (Slice 2)", "CHECKSTANDARDS reference checks cover block definitions; layer-0 census stays model-space (block layer-0 is inheritance, not a violation); constraint recording on INSERTs stays Phase 4"],
  ["src/features/cad-query-panel.ts", "fixed (Slice 2)", "layer lists go through listLayersInLinks, which includes block-only layers"],
  ["src/features/cad-viewer.ts", "fixed (Slice 2)", "XREF merge namespaces block definitions with the layers (prefixXrefLayers) and detach removes them; undo/hidden/log paths safe; exportSvg resolves INSERTs; local audit has an explicit INSERT case"],
  ["src/features/libredwg-toolkit.ts", "fixed (Slice 2)", "census counts resolved primitives and states stored/reference counts; JSON-import toast counts the re-imported stored entities"],
  ["src/modules/cad-link/core.ts", "fixed (Slice 2)", "3D segment builder iterates resolvedModelEntities; robustExtents already INSERT-aware"],
  ["src/modules/cad-link/dwg-parse-core.ts", "cosmetic-only", "entity counts understate resolved geometry; empty-check is safe"],
  ["src/modules/cad-link/index.ts", "cosmetic-only", "summary counts + empty checks"],
  ["src/modules/cad-link/query.ts", "fixed (Slice 2)", "type/layer sets include resolved geometry; hits search resolved children under the reference entityIndex, INSERT filter matches references"],
  ["src/modules/cad-viewer/cad-2d-critical-gaps.ts", "fixed (Slice 2)", "purgeEmptyLayers counts block/layout layer use; drawingPropsSummary counts resolved geometry"],
  ["src/modules/cad-viewer/cad-current-doc.ts", "safe", "comment only"],
  ["src/modules/cad-viewer/cad-layer-manager.ts", "fixed (Slice 2)", "rename reaches block definitions; delete refuses layers used in blocks (undo cannot restore definition entities)"],
  ["src/modules/drawings/acad-engine.ts", "cosmetic-only", "entityCount summaries; native-mode read keeps INSERTs"],
  ["src/modules/drawings/block-edit.ts", "safe", "operates on INSERTs deliberately (explode/attedit)"],
  ["src/modules/drawings/block-refs.ts", "safe", "the resolver itself"],
  ["src/modules/drawings/cad-styles.ts", "fixed (Slice 2)", "linetypesInUse includes block-definition references"],
  ["src/modules/drawings/dwg-engine.ts", "fixed (Slice 2)", "CAD-engine import + THREE preview loops iterate resolvedModelEntities; warn toast when incomplete"],
  ["src/modules/drawings/dwg-exporters.ts", "fixed (this slice)", "exports resolve INSERTs via flattenInserts with an honest note on truncation"],
  ["src/modules/drawings/dxf-writer.ts", "safe", "writes INSERT + BLOCKS natively"],
  ["src/modules/drawings/pdf-to-dwg.ts", "cosmetic-only", "empty check + counts"],
];
console.log(`consumer audit inventory: ${INVENTORY.length} doc.entities files — ` +
  INVENTORY.map(([f, v]) => `${f.split("/").pop()}:${v}`).join(", "));

console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
