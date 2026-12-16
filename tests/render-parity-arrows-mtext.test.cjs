// Render parity: arrowheads, filled SOLIDs and MTEXT paragraph codes.
//
// The reflected-ceiling drawing that started this work lost three things every
// other CAD app draws: the leader's arrowhead, the arrowheads inside dimension
// geometry (drawn as unfilled outlines), and the paragraph codes on its notes,
// which printed as literal text ("pxqa0.75,qc" as a first line).
//
// Proved here against the checked-in fixture (scripts/make-render-parity-fixture.mjs
// builds it from invented coordinates — no client drawing is involved):
//   1. MTEXT codes: a `\p` code written without its trailing semicolon is consumed,
//      its alignment is reported, and the note keeps its words and its \P breaks.
//   2. LEADER: the reader draws the line AND a filled arrowhead sized from the
//      leader's DIMSTYLE (DIMASZ x DIMSCALE).
//   3. SOLID/TRACE: filled like the file says, so dimension arrowheads read as
//      arrowheads instead of thin outlines.
//   4. Both readers agree: the acadrust engine path (DWG) and the ASCII DXF path
//      produce the same arrowhead and the same centred note.
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

// Compiled inside the repo so the output resolves the repo's own node_modules (zod and friends).
const out = fs.mkdtempSync(path.join(root, ".render-parity-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
execSync(`npx tsc src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
const M = require(find(out, "mtext.js"));
const acad = require(find(out, "acad-engine.js"));
const dxfReader = require(find(out, "dxf-reader.js"));

const FIXTURE_DXF = path.join(root, "tests", "fixtures", "render-parity.dxf");
const NOTE_WITH_UNTERMINATED_CODE =
  "\\pxqa0.75,qc\\P\\f|b0|i0|c0|p34;Hold as PK3 will restudy the architectural change impact\\P{\\fArial|b1|i1;PK1} will raise an RFI to create the bulk head";

console.log("== MTEXT paragraph codes ==");

t("a \\p code without its semicolon never reaches the note", () => {
  const text = M.cleanText(NOTE_WITH_UNTERMINATED_CODE);
  assert.ok(!/pxqa|qc;|\\p/i.test(text), `codes leaked into the note: ${JSON.stringify(text)}`);
  assert.strictEqual(text, "Hold as PK3 will restudy the architectural change impact\nPK1 will raise an RFI to create the bulk head");
});

t("the paragraph alignment is reported (qc = centre, ql = left, qr = right)", () => {
  assert.strictEqual(M.mtextParagraphAlign(NOTE_WITH_UNTERMINATED_CODE), "center");
  assert.strictEqual(M.mtextParagraphAlign("\\pxqc;centred\\Pnext"), "center");
  assert.strictEqual(M.mtextParagraphAlign("\\pxql;left"), "left");
  assert.strictEqual(M.mtextParagraphAlign("\\pxqr;right"), "right");
  assert.strictEqual(M.mtextParagraphAlign("no codes here"), undefined);
});

t("terminated codes keep working (\\pxqc;centred text)", () => {
  assert.strictEqual(M.cleanText("\\pxqc;centred text\\Pnext"), "centred text\nnext");
});

t("inline bold/italic still become runs", () => {
  const runs = M.mtextRuns(NOTE_WITH_UNTERMINATED_CODE);
  const styled = runs.filter((r) => r.bold || r.italic);
  assert.ok(styled.length >= 1, "no styled run survived the paragraph code");
  assert.ok(styled.some((r) => /PK1/.test(r.text)), "the bold/italic run lost its text");
});

console.log("== arrowheads and filled SOLIDs (acadrust engine path) ==");

(async () => {
  const wasm = fs.readFileSync(path.join(root, "public", "cad-engine", "obim-cad-engine.wasm"));
  const ready = await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const bytes = fs.readFileSync(FIXTURE_DXF);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const doc = ready ? (await acad.parseWithAcadEngine(new Uint8Array(ab), "render-parity.dxf", {})).doc : null;

  t("leader draws its line and a filled arrowhead sized by DIMASZ", () => {
    assert.ok(doc, "engine unavailable — cannot check the DWG path");
    const leader = doc.entities.find((e) => e.type === "LWPOLYLINE" && !e.closed && e.points.length === 3 && e.points[2].x === 900);
    assert.ok(leader, "leader line missing");
    const heads = doc.entities.filter((e) => e.type === "LWPOLYLINE" && e.closed && e.hatch?.solid && e.points.length === 3
      && Math.hypot(e.points[0].x - 0, e.points[0].y - 0) < 1e-6);
    assert.strictEqual(heads.length, 1, `expected one arrowhead at the leader tip, got ${heads.length}`);
    const h = heads[0];
    // Axis length = tip to the midpoint of the two back corners (the corners sit
    // either side of the axis, so tip-to-corner is the hypotenuse, not the length).
    const back = { x: (h.points[1].x + h.points[2].x) / 2, y: (h.points[1].y + h.points[2].y) / 2 };
    const size = Math.hypot(back.x - h.points[0].x, back.y - h.points[0].y);
    assert.ok(Math.abs(size - 25) < 1e-6, `arrowhead length ${size} is not the DIMSTYLE DIMASZ (25)`);
    const halfW = Math.hypot(h.points[2].x - h.points[1].x, h.points[2].y - h.points[1].y) / 2;
    assert.ok(Math.abs(halfW - 25 / 6) < 0.05, `arrowhead half-width ${halfW} is not DIMASZ/6`);
  });

  t("dimension arrowheads (SOLID corners) are filled", () => {
    assert.ok(doc, "engine unavailable");
    const solids = doc.entities.filter((e) => e.type === "LWPOLYLINE" && e.closed && e.hatch?.solid
      && Math.abs((e.points[0]?.y ?? 0) - 100) < 1e-6);
    assert.strictEqual(solids.length, 2, `expected both dimension arrowheads filled, got ${solids.length}`);
  });

  t("the note keeps its paragraph alignment through the mapper", () => {
    assert.ok(doc, "engine unavailable");
    const note = doc.entities.find((e) => e.type === "TEXT" && /^Centred note/.test(e.value ?? ""));
    assert.ok(note, "the centred note is missing");
    assert.strictEqual(note.align, "center");
    assert.ok(!/\\p|pxq/.test(note.value), "codes leaked into the note");
  });

  console.log("== the ASCII DXF reader agrees ==");

  t("DXF path: same arrowhead, same centred note, filled SOLIDs", () => {
    const d = dxfReader.parseDxf(fs.readFileSync(FIXTURE_DXF, "utf8"));
    const heads = d.entities.filter((e) => e.type === "LWPOLYLINE" && e.closed && e.hatch?.solid && e.points.length === 3
      && Math.hypot(e.points[0].x, e.points[0].y) < 1e-6);
    assert.strictEqual(heads.length, 1, `leader arrowhead missing on the DXF path (${heads.length})`);
    const hp = heads[0].points;
    const size = Math.hypot((hp[1].x + hp[2].x) / 2 - hp[0].x, (hp[1].y + hp[2].y) / 2 - hp[0].y);
    assert.ok(Math.abs(size - 25) < 1e-6, `DXF arrowhead length ${size} is not DIMASZ (25)`);
    const note = d.entities.find((e) => e.type === "TEXT" && /^Centred note/.test(e.value ?? ""));
    assert.ok(note, "centred note missing on the DXF path");
    assert.strictEqual(note.align, "center");
    assert.ok(!/\\p|pxq/.test(note.value), "codes leaked into the DXF note");
    const solid = d.entities.filter((e) => e.type === "LWPOLYLINE" && e.closed && e.hatch?.solid
      && Math.abs((e.points[0]?.y ?? 0) - 100) < 1e-6);
    assert.strictEqual(solid.length, 2, `DXF dimension arrowheads are outlines, not fills (${solid.length})`);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
