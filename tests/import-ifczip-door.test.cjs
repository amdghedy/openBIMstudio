// One import door, one behaviour: an .ifczip must link from every entry point.
//
// Link IFC, drag and drop and the universal import router all expand .ifczip / .zip
// through expandIfcSources(). The import panel's own "Import IFC file" button was the
// one door whose PICKER still said .ifc only, so an .ifczip was never offered there.
// Its loader already expanded archives; only the filter was wrong. The expander also
// gained the reverse magic peek: a file named .zip whose bytes are a plain .ifc.
const fs = require("fs"), assert = require("assert");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const importer = fs.readFileSync("src/features/importer.ts", "utf8");
const panel = fs.readFileSync("src/features/panel.ts", "utf8");
const zip = fs.readFileSync("src/modules/ifc-semantics/zip-stream.ts", "utf8");

t("the import panel's picker accepts .ifczip and .zip, not only .ifc", () => {
  const m = panel.match(/pickFiles\("([^"]*\.ifc[^"]*)",\s*true,\s*loadIfcFiles\)/);
  assert.ok(m, "the Import IFC file button must keep using loadIfcFiles");
  for (const ext of [".ifc", ".ifczip", ".zip"]) assert.ok(m[1].includes(ext), `picker must accept ${ext}`);
});

t("the File tab's IFC button accepts archives too", () => {
  const ribbon = fs.readFileSync("src/shell/ribbon.ts", "utf8");
  const m = ribbon.match(/pickFiles\("([^"]*\.ifc[^"]*)",\s*true,\s*loadIfcFiles\)/);
  assert.ok(m, "the File tab IFC button must exist");
  for (const ext of [".ifc", ".ifczip", ".zip"]) assert.ok(m[1].includes(ext), `File > IFC picker must accept ${ext}`);
});

t("loadIfcFiles is the door that expands, so no caller has to", () => {
  const at = importer.indexOf("export function loadIfcFiles(");
  assert.ok(at > 0, "loadIfcFiles must exist");
  const body = importer.slice(at, at + 1800);
  assert.ok(/expandIfcSources\(/.test(body), "loadIfcFiles must expand archives itself");
  assert.ok(/enqueueIfc\(expanded\)/.test(body), "and queue the expanded files");
});

t("the expander peeks the magic in both directions", () => {
  const at = importer.indexOf("export async function expandIfcSources(");
  const body = importer.slice(at, at + 2600);
  assert.ok(/looksLikeZip\(head\)/.test(body), "must detect a ZIP uploaded as .ifc");
  assert.ok(/else if \(isZipName\)/.test(body), "must also handle a non-ZIP uploaded as .zip");
  assert.ok(/\+\s*"\.ifc"/.test(body), "and rename it to .ifc so the converter accepts it");
  assert.ok(/guardSize\("ifc"/.test(body), "the size guard must still run before reading an archive");
  assert.ok(/unpackIfcArchive\(/.test(body), "the streaming ZIP reader must still be the unpack path");
});

t("a two-model archive yields every .ifc entry, not just the first", () => {
  const fn = zip.slice(zip.indexOf("export async function unpackIfcArchive("));
  assert.ok(/dir\.filter\(\(e\) => !e\.isDirectory && \/\\\.ifc\$\/i\.test\(e\.name\)\)/.test(fn), "must collect every .ifc entry");
  assert.ok(/for \(let i = 0; i < ifc\.length; i\+\+\)/.test(fn), "must loop all of them");
  assert.ok(/files\.push\(/.test(fn), "and return one File per entry");
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
