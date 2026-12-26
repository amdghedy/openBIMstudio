// "QSELECT ALL TYPE MULTILEADER" must filter by type, not select the drawing.
//
// ALL on its own is the command-line "select everything" form. A keyword typed
// after it — ALL TYPE MULTILEADER, ALL LAYER A-WALL — used to fall into the
// ALL branch, so the whole drawing was selected and the type was ignored. On
// the RCP that read as "50529 object(s) selected" for a line that asked for the
// eight multileaders, which is the kind of plausible-but-wrong result a drafter
// has to notice and undo.
//
// parseQSelectArgs is the single place the words are read, so the rewrite and
// the refusals are pinned here rather than inferred from the viewer.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".qselect-all-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/cad-viewer/cad-selection-a18.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const Sel = require(find(out, "cad-selection-a18.js"));
const parse = (line) => Sel.parseQSelectArgs(line.split(/\s+/));

t("ALL alone still selects everything", () => {
  assert.deepStrictEqual(parse("QSELECT ALL"), { keyword: "ALL", value: "", rewritten: false });
});

t("ALL TYPE <entity> filters by type", () => {
  assert.deepStrictEqual(parse("QSELECT ALL TYPE MULTILEADER"), { keyword: "TYPE", value: "MULTILEADER", rewritten: true });
});

t("ALL with any other keyword filters too", () => {
  assert.deepStrictEqual(parse("QSELECT ALL LAYER comments P3"), { keyword: "LAYER", value: "comments P3", rewritten: true });
  assert.deepStrictEqual(parse("QSELECT ALL LINEWEIGHT 0.25"), { keyword: "LINEWEIGHT", value: "0.25", rewritten: true });
});

t("the plain forms are unchanged", () => {
  assert.deepStrictEqual(parse("QSELECT TYPE MULTILEADER"), { keyword: "TYPE", value: "MULTILEADER", rewritten: false });
  assert.deepStrictEqual(parse("QSELECT TEXT PK-1"), { keyword: "TEXT", value: "PK-1", rewritten: false });
});

t("a keyword with no value is refused, not read as ALL", () => {
  assert.strictEqual(parse("QSELECT TYPE"), null);
  assert.strictEqual(parse("QSELECT ALL TYPE"), null);
  assert.strictEqual(parse("QSELECT ALL ALL"), null);
});

t("an unknown keyword is refused", () => {
  assert.strictEqual(parse("QSELECT BOGUS x"), null);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
