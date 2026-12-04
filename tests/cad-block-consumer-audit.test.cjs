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
execSync(`npx tsc src/modules/drawings/dxf-reader.ts src/modules/drawings/dwg-exporters.ts src/modules/drawings/block-refs.ts src/modules/drawings/aci.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop${flag}`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { parseDxf } = require(find(out, "dxf-reader.js"));
const E = require(find(out, "dwg-exporters.js"));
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

// ── M2b Phase 2 consumer audit (inventory, not pass/fail) ──────────────────
// Every src/ file that reads doc.entities, and what it does with INSERTs.
// Verdicts: safe | blind | cosmetic-only | fixed (this slice) | mixed.
// "blind" rows are the Slice 2 fix list; "cosmetic-only" rows understate counts
// but cannot lose geometry. Kept as data so Slices 2-4 can work from it.
const INVENTORY = [
  ["src/features/cad-params.ts", "blind", "layer-0 census + constraint loops count INSERTs, not their children (Slice 2)"],
  ["src/features/cad-query-panel.ts", "blind", "layer lists + counts miss layers used only inside blocks (Slice 2)"],
  ["src/features/cad-viewer.ts", "mixed", "XREF merge (prefixXrefLayers) is blind (Slice 2); undo/hidden/log paths safe; exportSvg resolves INSERTs; local audit has an explicit INSERT case"],
  ["src/features/libredwg-toolkit.ts", "blind", "census + import toast count INSERTs as one entity (Slice 2)"],
  ["src/modules/cad-link/core.ts", "blind", "3D segment builder skips INSERTs (Slice 2); robustExtents is safe (INSERT-aware bbox)"],
  ["src/modules/cad-link/dwg-parse-core.ts", "cosmetic-only", "entity counts understate resolved geometry; empty-check is safe"],
  ["src/modules/cad-link/index.ts", "cosmetic-only", "summary counts + empty checks"],
  ["src/modules/cad-link/query.ts", "blind", "type/layer sets + entity iteration miss block children (Slice 2)"],
  ["src/modules/cad-viewer/cad-2d-critical-gaps.ts", "blind", "gap checks skip block-internal geometry (Slice 2)"],
  ["src/modules/cad-viewer/cad-current-doc.ts", "safe", "comment only"],
  ["src/modules/cad-viewer/cad-layer-manager.ts", "blind", "layer lists miss layers used only inside blocks (Slice 2)"],
  ["src/modules/drawings/acad-engine.ts", "cosmetic-only", "entityCount summaries; native-mode read keeps INSERTs"],
  ["src/modules/drawings/block-edit.ts", "safe", "operates on INSERTs deliberately (explode/attedit)"],
  ["src/modules/drawings/block-refs.ts", "safe", "the resolver itself"],
  ["src/modules/drawings/cad-styles.ts", "blind", "linetypes used only inside blocks are missed (Slice 2)"],
  ["src/modules/drawings/dwg-engine.ts", "blind", "CAD-engine import + THREE preview loops skip INSERTs (Slice 2)"],
  ["src/modules/drawings/dwg-exporters.ts", "fixed (this slice)", "exports resolve INSERTs via flattenInserts with an honest note on truncation"],
  ["src/modules/drawings/dxf-writer.ts", "safe", "writes INSERT + BLOCKS natively"],
  ["src/modules/drawings/pdf-to-dwg.ts", "cosmetic-only", "empty check + counts"],
];
console.log(`consumer audit inventory: ${INVENTORY.length} doc.entities files — ` +
  INVENTORY.map(([f, v]) => `${f.split("/").pop()}:${v}`).join(", "));

console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
