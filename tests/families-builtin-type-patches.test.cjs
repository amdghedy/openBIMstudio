/**
 * tests/families-builtin-type-patches.test.cjs
 *
 * A type-parameter edit on a BUILTIN family has to survive the next load.
 *
 * Builtins are re-created from code on every boot and are deliberately kept
 * out of localStorage (3,000+ shipped catalog families filled the quota and
 * made the user's own saves fail). Before this, an edit to a builtin type was
 * written into the in-memory type only: the next load - a boot, or the reload
 * the store does on onProjectChanged - put the shipped value back, while the
 * instances that had already been re-synced from the edit kept the edited
 * value. The model then disagreed with its own type and no override was
 * recorded to explain it. Measured on the served build: a palette edit of the
 * Generic Equipment height (type scope) took the type from 3.3 back to 1.2
 * within 120 ms.
 *
 * The fix is a patch: `familyId::typeId` -> the values the user changed,
 * written next to the families and re-applied on top of the seeds on load.
 *
 * Tests:
 *   T1. mergeBuiltinTypePatch accumulates edits per type, ignores values it
 *       cannot store (null, undefined, NaN), and never mutates its input.
 *   T2. applyBuiltinTypePatches patches builtin families only, skips types and
 *       families that no longer exist, and never throws.
 *   T3. read/write round-trip through a storage-like object, with garbage
 *       tolerated on read and the key removed for an empty map.
 *   T4. The regression itself: edit a seed type, keep the patch, re-seed from
 *       the shipped definition (exactly what a load does), apply the patch -
 *       the edited value is back and the untouched values are the shipped ones.
 *
 * Run: `node tests/families-builtin-type-patches.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), assert = require("assert");

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const deep = (a, b, msg) => assert.deepStrictEqual(a, b, msg);

// ── Compile the module slice ────────────────────────────────────────────────
const root = path.resolve(__dirname, "..");
const tmpOut = fs.mkdtempSync(path.join(root, ".families-builtin-patch-test-"));
fs.writeFileSync(path.join(tmpOut, "package.json"), '{"type": "commonjs"}');
process.on("exit", () => {
  try { fs.rmSync(tmpOut, { recursive: true, force: true }); } catch { /* */ }
});
execSync(
  "npx tsc src/modules/families/builtin-type-patches.ts"
  + " --outDir " + JSON.stringify(tmpOut)
  + " --module commonjs --moduleResolution node --target ES2022 --skipLibCheck --noCheck",
  { cwd: root, stdio: "inherit", shell: true },
);
const find = (nm) => {
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = walk(p); if (r) return r; }
      else if (f.name === nm) return p;
    }
    return null;
  };
  return walk(tmpOut);
};
const modPath = find("builtin-type-patches.js");
ok(!!modPath, "compiled module not found");
const P = require(modPath);

// A builtin family shaped like the real Generic Equipment seed.
const seed = () => ({
  id: "builtin-equipment-35",
  name: "Generic Equipment",
  builtIn: true,
  ifcEntity: "IfcBuildingElementProxy",
  parameters: [{ name: "height", scope: "type" }],
  geometry: { kind: "box" },
  types: [
    { id: "builtin-equip-generic-36", name: "Generic 800 x 800 x 1200", values: { thickness: 0.8, depth: 0.8, height: 1.2 } },
    { id: "builtin-equip-generic-37", name: "Other", values: { thickness: 0.5, depth: 0.5, height: 2 } },
  ],
});

// ── T1: merge ───────────────────────────────────────────────────────────────
{
  const a = P.mergeBuiltinTypePatch({}, "fam", "type", { height: 2.4 });
  deep(a, { "fam::type": { height: 2.4 } }, "T1: first edit is recorded");
  const b = P.mergeBuiltinTypePatch(a, "fam", "type", { width: 1.1 });
  deep(b, { "fam::type": { height: 2.4, width: 1.1 } }, "T1: a second edit merges into the same type");
  deep(a, { "fam::type": { height: 2.4 } }, "T1: the input map is not mutated");
  const c = P.mergeBuiltinTypePatch(b, "fam", "type", { height: 3.3 });
  deep(c["fam::type"], { height: 3.3, width: 1.1 }, "T1: a repeated key takes the newer value");
  const d = P.mergeBuiltinTypePatch(c, "fam2", "t2", { height: NaN, depth: null, width: undefined, thickness: 0.2 });
  deep(d["fam2::t2"], { thickness: 0.2 }, "T1: values that cannot be stored are dropped");
  ok(!d["fam2::t2x"], "T1: nothing invented");
  deep(P.mergeBuiltinTypePatch(null, "f", "t", null), {}, "T1: a null patch is empty, not fatal");
  deep(P.mergeBuiltinTypePatch(d, "f", "t", {}), d, "T1: an empty edit changes nothing");
  ok(true);
}

// ── T2: apply ───────────────────────────────────────────────────────────────
{
  const fam = seed();
  const user = { id: "user-1", name: "Mine", builtIn: false, ifcEntity: "IfcFurniture", parameters: [], geometry: { kind: "box" }, types: [{ id: "u-t", name: "T", values: { height: 9 } }] };
  const patches = {
    "builtin-equipment-35::builtin-equip-generic-36": { height: 2.4 },
    "user-1::u-t": { height: 5 },
    "gone::type": { height: 7 },
    "builtin-equipment-35::no-such-type": { height: 8 },
  };
  const applied = P.applyBuiltinTypePatches([fam, user], patches);
  ok(applied === 1, "T2: exactly one type patched, got " + applied);
  deep(fam.types[0].values, { thickness: 0.8, depth: 0.8, height: 2.4 }, "T2: the builtin type takes the edit and keeps its shipped siblings");
  deep(fam.types[1].values, { thickness: 0.5, depth: 0.5, height: 2 }, "T2: an unpatched type of the same family is untouched");
  deep(user.types[0].values, { height: 9 }, "T2: a user family is never patched - it is stored whole");
  ok(P.applyBuiltinTypePatches([fam], null) === 0, "T2: no patches, nothing applied");
  ok(P.applyBuiltinTypePatches([fam], {}) === 0, "T2: empty map, nothing applied");
  const broken = { id: "b", name: "B", builtIn: true, ifcEntity: "IfcX", parameters: [], geometry: { kind: "box" }, types: null };
  ok(P.applyBuiltinTypePatches([broken], patches) === 0, "T2: a family with no types array is skipped, not fatal");
  ok(true);
}

// ── T3: storage round-trip ──────────────────────────────────────────────────
{
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  const key = "obs.families.v1.proj.builtinTypePatches";
  const patches = { "f::t": { height: 2.4, label: "x" } };
  ok(P.writeBuiltinTypePatches(storage, key, patches), "T3: write reports success");
  deep(P.readBuiltinTypePatches(storage, key), patches, "T3: round-trip is identical");
  ok(P.writeBuiltinTypePatches(storage, key, {}), "T3: writing an empty map succeeds");
  ok(!mem.has(key), "T3: an empty map removes the key instead of storing {}");
  mem.set(key, "not json");
  deep(P.readBuiltinTypePatches(storage, key), {}, "T3: garbage reads as empty, never throws");
  mem.set(key, JSON.stringify([1, 2, 3]));
  deep(P.readBuiltinTypePatches(storage, key), {}, "T3: an array reads as empty");
  mem.set(key, JSON.stringify({ "no-separator": { height: 1 }, "f::t": { height: 2, bad: null } }));
  deep(P.readBuiltinTypePatches(storage, key), { "f::t": { height: 2 } }, "T3: bad keys and null values are dropped, the rest survives");
  deep(P.readBuiltinTypePatches(null, key), {}, "T3: no storage reads as empty");
  ok(true);
}

// ── T4: the regression ──────────────────────────────────────────────────────
{
  // 1. A load seeds the builtin; the user edits the type's height.
  const first = seed();
  const shipped = seed();
  first.types[0] = { ...first.types[0], values: { ...first.types[0].values, height: 2.4 } };
  // The store patches only the keys that changed (a caller hands over the whole
  // values object), so this is the edit as the store records it.
  const patches = P.mergeBuiltinTypePatch({}, first.id, first.types[0].id, { height: 2.4 });
  // 2. The next load re-creates the family from the shipped definition.
  const reloaded = seed();
  deep(reloaded.types[0].values.height, shipped.types[0].values.height, "T4: the fresh seed starts at the shipped value");
  // 3. Applying the patch puts the user's edit back on top of the seed.
  const applied = P.applyBuiltinTypePatches([reloaded], patches);
  ok(applied === 1, "T4: one type patched on reload");
  ok(reloaded.types[0].values.height === 2.4, "T4: the edited height survives the reload, got " + reloaded.types[0].values.height);
  ok(reloaded.types[0].values.thickness === shipped.types[0].values.thickness, "T4: values the user did not touch stay the shipped ones");
  // 4. And a later build that ships a NEW untouched value still wins for that key.
  const newer = seed();
  newer.types[0].values.thickness = 0.9;
  P.applyBuiltinTypePatches([newer], patches);
  ok(newer.types[0].values.thickness === 0.9, "T4: a shipped change to an untouched value still reaches the user");
  ok(newer.types[0].values.height === 2.4, "T4: the user's edit is still applied on top");
  ok(true);
}

console.log(`\n=== ${n} assertions passed ===`);
