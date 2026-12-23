/* A drawing saved from Model says so.
 *
 * The writer only recorded $CLAYOUT when a paper layout was active, so a file
 * saved while on Model carried no sheet at all. Reopening it fell to the
 * sheet-density guess - right by luck on the RCP, where Layout1 holds more
 * entities, wrong on a drawing where Model does. The file should say which tab
 * it was saved on, so "opens where I left it" is what the file says rather than
 * a guess.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "dxf-clayout-"));
fs.symlinkSync(path.join(__dirname, "..", "node_modules"), path.join(out, "node_modules"), "junction");
execSync(`npx tsc src/modules/drawings/dxf-reader.ts src/modules/drawings/dxf-writer.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "inherit" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { parseDxf } = require(find(out, "dxf-reader.js"));
const { writeDxf } = require(find(out, "dxf-writer.js"));
const D = (...a) => a.flat().map(String).filter((x) => x !== "").join("\n");
const sec = (name, body) => D("0", "SECTION", "2", name, body, "0", "ENDSEC");
const file = (o = {}) => D(o.header ? sec("HEADER", o.header) : "", sec("ENTITIES", o.ents || ""), "0", "EOF");
const line = D("0", "LINE", "8", "A", "10", "0", "20", "0", "30", "0", "11", "10", "21", "10", "31", "0");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("a drawing with no active sheet saves $CLAYOUT Model", () => {
  const doc = parseDxf(file({ ents: line }));
  assert.strictEqual(doc.activeLayout, undefined, "nothing read");
  const text = writeDxf(doc);
  assert.ok(/\$CLAYOUT/.test(text), "$CLAYOUT written");
  const again = parseDxf(text);
  assert.strictEqual(again.activeLayout, "Model", `reopened with ${JSON.stringify(again.activeLayout)}`);
});

t("a drawing saved on a sheet keeps that sheet's name", () => {
  const doc = parseDxf(file({ ents: line }));
  doc.activeLayout = "Layout1";
  const again = parseDxf(writeDxf(doc));
  assert.strictEqual(again.activeLayout, "Layout1");
});

t("an explicit Model is written as Model, not dropped", () => {
  const doc = parseDxf(file({ ents: line }));
  doc.activeLayout = "Model";
  const text = writeDxf(doc);
  assert.ok(/\$CLAYOUT/.test(text));
  assert.strictEqual(parseDxf(text).activeLayout, "Model");
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
