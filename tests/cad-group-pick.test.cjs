/*
 * GROUP selects as one: picking any member takes the whole group, the way
 * AutoCAD's PICKSTYLE 1 does. The membership helpers are pure, so they are
 * tested directly; the pick path is pinned on the source shape.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "grppick-"));
execSync(
  `npx tsc src/modules/cad-viewer/acad-parity.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --moduleResolution node${process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : ""}`,
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; }
    else if (f.name === n) return p;
  }
};
const P = require(find(out, "acad-parity.js"));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const a = { type: "LINE", layer: "0" }, b = { type: "CIRCLE", layer: "0" }, c = { type: "ARC", layer: "0" };
const entities = [a, b, c];
const groups = new Map();
groups.set("ROOM1", { name: "ROOM1", members: new Set([a, c]) });

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("a member resolves to its group, a stranger to none", () => {
  assert.strictEqual(P.groupContaining(groups, a).name, "ROOM1");
  assert.strictEqual(P.groupContaining(groups, c).name, "ROOM1");
  assert.strictEqual(P.groupContaining(groups, b), null);
  assert.strictEqual(P.groupContaining(groups, undefined), null);
});

t("the group's members come back as drawing indices", () => {
  assert.deepStrictEqual(P.groupMemberIndices(groups.get("ROOM1"), entities), [0, 2]);
});

t("a group with no live members yields no indices", () => {
  const empty = new Map([["EMPTY", { name: "EMPTY", members: new Set([{ type: "TEXT", layer: "0" }]) }]]);
  assert.deepStrictEqual(P.groupMemberIndices(empty.get("EMPTY"), entities), []);
});

t("picking a member selects the whole group, and PICKSTYLE 0 turns that off", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/let groupPickOn = true;/.test(cad), "group picking is not on by default");
  assert.ok(/const group = groupPickOn \? AcadParity\.groupContaining\(cadGroups, entity\) : null;/.test(cad),
    "the pick path does not consult the groups");
  assert.ok(/AcadParity\.groupMemberIndices\(group, ents\)/.test(cad), "the pick path does not expand to the members");
  assert.ok(cad.includes('Selected GROUP "${group.name}"'), "no group result line");
  assert.ok(/if \(cmd === "PICKSTYLE"\)/.test(cad), "PICKSTYLE is not accepted");
  assert.ok(/groupPickOn = v !== "0" && v\.toUpperCase\(\) !== "OFF";/.test(cad), "PICKSTYLE 0 does not switch group picking off");
});

t("the command catalogue lists PICKSTYLE", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/name: "PICKSTYLE", aliases: \[\], description:/.test(cad), "PICKSTYLE is missing from the catalogue");
});

console.log(`cad-group-pick: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
