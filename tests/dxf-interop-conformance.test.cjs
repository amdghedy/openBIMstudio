/* What an independent reader needs from a file this app writes.
 *
 * Found by running ezdxf (a third-party DXF library, not our parser) over a DXF
 * exported from a real sheet: its audit reported 246 undefined linetype references
 * and five invalid transparency values. Both were invisible from inside this app,
 * because our own reader understood what our own writer produced. These tests fail
 * if either regresses.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "dxf-interop-"));
fs.symlinkSync(path.join(__dirname, "..", "node_modules"), path.join(out, "node_modules"), "junction");
execSync(`npx tsc src/modules/drawings/dxf-writer.ts src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "inherit" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { writeDxf } = require(find(out, "dxf-writer.js"));
const { parseDxf } = require(find(out, "dxf-reader.js"));

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };

const pairs = (dxf) => {
  const lines = dxf.split("\n");
  const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([lines[i].trim(), lines[i + 1]]);
  return out;
};
/** Names defined by LTYPE records. */
const ltypeRecords = (p) => {
  const names = [];
  for (let i = 0; i < p.length; i++) {
    if (p[i][0] === "0" && p[i][1] === "LTYPE" && i > 0) {
      for (let j = i + 1; j < Math.min(i + 40, p.length); j++) {
        if (p[j][0] === "2") { names.push(p[j][1]); break; }
        if (p[j][0] === "0") break;
      }
    }
  }
  return names.map((n) => n.toUpperCase());
};
const group440 = (p) => p.filter(([g]) => g === "440").map(([, v]) => Number(v));

const text = (extra = {}) => ({ type: "TEXT", layer: "0", position: { x: 0, y: 0 }, height: 2.5, value: "NOTE", ...extra });

t("a linetype an entity names but the drawing never defined still gets a record", () => {
  const p = pairs(writeDxf({ layers: [{ name: "0", color: 7 }], entities: [text({ lineType: "SOLID_LINE" })], blocks: {} }));
  assert.ok(ltypeRecords(p).includes("SOLID_LINE"), "LTYPE table lacks SOLID_LINE: " + ltypeRecords(p).join(","));
  assert.ok(p.some(([g, v]) => g === "6" && v === "SOLID_LINE"), "the entity lost its linetype name");
});

t("a linetype a layer names but the drawing never defined still gets a record", () => {
  const p = pairs(writeDxf({ layers: [{ name: "A-WALL", color: 7, lineType: "Utilitiesurvey&Somidpoints english$0$1" }], entities: [text()], blocks: {} }));
  const want = "Utilitiesurvey&Somidpoints english$0$1".toUpperCase();
  assert.ok(ltypeRecords(p).includes(want), "LTYPE table lacks the layer's linetype: " + ltypeRecords(p).join(","));
});

t("a defined linetype keeps its own pattern and is not duplicated", () => {
  const p = pairs(writeDxf({ layers: [{ name: "0", color: 7 }], entities: [text({ lineType: "DASHED" })], blocks: {}, linetypes: { DASHED: [6, -3] } }));
  const recs = ltypeRecords(p);
  assert.strictEqual(recs.filter((n) => n === "DASHED").length, 1, "DASHED written more than once");
  assert.ok(p.some(([g, v]) => g === "49" && Math.abs(Number(v) - 6) < 1e-9), "the pattern's first dash is missing");
});

t("transparency is written in the DXF encoding, not as a shifted percent", () => {
  const p = pairs(writeDxf({ layers: [{ name: "0", color: 7 }], entities: [text({ transparency: 54 })], blocks: {} }));
  const vals = group440(p);
  assert.strictEqual(vals.length, 1, "expected one group 440, got " + vals.length);
  const v = vals[0];
  assert.strictEqual((v >>> 24) & 0xff, 0x02, "group 440 high byte is not 0x02: 0x" + v.toString(16));
  const alpha = v & 0xff;
  assert.strictEqual(Math.round((1 - alpha / 255) * 100), 54, "alpha does not decode to 54 percent: " + alpha);
});

t("a layer's transparency is written the same way", () => {
  const p = pairs(writeDxf({ layers: [{ name: "A-WALL", color: 7, transparency: 30 }], entities: [text()], blocks: {} }));
  const v = group440(p)[0];
  assert.strictEqual((v >>> 24) & 0xff, 0x02, "layer group 440 high byte is not 0x02: 0x" + v.toString(16));
});

t("the reader takes both the conformant value and the legacy shifted one", () => {
  const spec = writeDxf({ layers: [{ name: "0", color: 7 }], entities: [text({ transparency: 54 })], blocks: {} });
  const back = parseDxf(spec);
  const e = back.entities.find((x) => x.type === "TEXT");
  assert.strictEqual(e.transparency, 54, "conformant value did not read back as 54, got " + e.transparency);
  const legacy = spec.replace(/440\n\d+/, "440\n" + (54 << 24));
  const back2 = parseDxf(legacy);
  const e2 = back2.entities.find((x) => x.type === "TEXT");
  assert.strictEqual(e2.transparency, 54, "legacy value did not read back as 54, got " + e2.transparency);
});

console.log(`\n=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
