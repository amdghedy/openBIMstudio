// The command catalog is what the command bar autocompletes and what docs/autocad-parity.md
// counts as shipped. Thirty commands answered at the prompt but were absent from
// it, so the command bar hid them and the parity document read them as missing. These
// guards keep the catalog honest in both directions: a catalogued command must be
// dispatched, and a catalogued alias must be one the dispatcher actually answers.
const fs = require("fs"), assert = require("assert");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const viewer = fs.readFileSync("src/features/cad-viewer.ts", "utf8");

const rows = [];
for (const m of viewer.matchAll(/\{ name: "([A-Z0-9_\-?]+)", aliases: \[([^\]]*)\], description: "([^"]*)" \}/g)) {
  rows.push({ name: m[1], aliases: [...m[2].matchAll(/"([^"]+)"/g)].map((a) => a[1]), description: m[3] });
}
const byName = new Map(rows.map((r) => [r.name, r]));
const dispatched = new Set([...viewer.matchAll(/cmd === "([A-Za-z0-9_\-?]+)"/g)].map((m) => m[1]));

// The thirty commands this change catalogued, with the aliases it gave them.
const CATALOGUED = {
  "3DORBIT": ["3DO", "ORBIT"], ATTEDIT: ["ATE"], BOX: [], CELWEIGHT: ["CELW"], COLOR: ["COL"],
  COPYBASE: ["CB"], CYLINDER: ["CYL"], DSETTINGS: ["DS", "SETTINGS"], EXPORT: ["EXP"],
  EXTRUDE: ["EXT"], HELP: ["?"], INTERSECT: ["IN"], LAYOUT: ["LO"], LWDISPLAY: ["LWDISP"],
  LWEIGHT: ["LW"], MASSPROP: ["VOLUME"], MLINE: ["ML"], OPTIONS: ["OP", "PREFERENCES"],
  PASTEBLOCK: ["PB"], PLAN: ["STRAIGHTEN", "UPRIGHT"], QLEADER: ["QLE"], REFCLOSE: ["RCLOSE"],
  REFEDIT: [], REGION: ["REG"], SPELL: ["SP"], SUBTRACT: ["SU"], TIME: [], UNION: ["UNI"],
  XOPEN: ["XREFOPEN"], XREF: ["XR"],
};

t("the catalog parses and every row has a description", () => {
  assert.ok(rows.length >= 305, `expected at least 305 catalogued commands, found ${rows.length}`);
  for (const r of rows) assert.ok(r.description.trim().length > 8, `${r.name} needs a real description`);
});

t("no command name is catalogued twice", () => {
  const seen = new Set();
  for (const r of rows) { assert.ok(!seen.has(r.name), `${r.name} is listed twice`); seen.add(r.name); }
});

t("no alias is claimed by two commands", () => {
  const owner = new Map();
  for (const r of rows) {
    for (const a of r.aliases) {
      assert.ok(!owner.has(a), `alias "${a}" is claimed by ${owner.get(a)} and ${r.name}`);
      owner.set(a, r.name);
    }
  }
  for (const r of rows) for (const a of r.aliases) assert.ok(!byName.has(a) || byName.get(a) === r, `alias "${a}" of ${r.name} shadows the command ${a}`);
});

t("every catalogued command is actually dispatched", () => {
  for (const name of Object.keys(CATALOGUED)) {
    assert.ok(byName.has(name), `${name} must be in CAD_COMMANDS`);
    assert.ok(dispatched.has(name), `${name} is catalogued but the dispatcher never tests for it`);
  }
});

t("every alias given to a catalogued command is answered by the dispatcher", () => {
  for (const [name, aliases] of Object.entries(CATALOGUED)) {
    for (const a of aliases) assert.ok(dispatched.has(a), `alias "${a}" of ${name} is catalogued but nothing dispatches it`);
  }
});

t("the catalogued aliases are the ones the change assigned", () => {
  for (const [name, aliases] of Object.entries(CATALOGUED)) {
    assert.deepStrictEqual(byName.get(name).aliases, aliases, `${name} aliases drifted`);
  }
});

t("ML is MLINE and MATCHLAYER keeps LAYMCH", () => {
  assert.deepStrictEqual(byName.get("MLINE").aliases, ["ML"], "ML is MLINE in AutoCAD");
  assert.deepStrictEqual(byName.get("MATCHLAYER").aliases, ["LAYMCH"], "MATCHLAYER must not claim ML it cannot reach");
  // The dispatcher must still test ML before MATCHLAYER, so ML keeps reaching MLINE.
  assert.ok(viewer.indexOf('cmd === "MLINE"') < viewer.indexOf('cmd === "MATCHLAYER"'), "the MLINE branch must stay ahead of MATCHLAYER");
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
