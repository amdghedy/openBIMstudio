/* MEP run quantities: one diameter row, and Length / Surface Area / Volume that follow the run's
 * real length rather than its plan projection.
 *
 * Compiles the real schema and asserts on the field definitions and on their compute functions,
 * so a schema that loses a row, grows a duplicate, or goes back to measuring the shadow fails. */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "mepprops-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* */ }
execSync(`npx tsc src/features/property-schema.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { SCHEMAS } = require(find(out, "property-schema.js"));

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log("  PASS " + name); };
const fields = (type) => SCHEMAS[type].fields;
const byKey = (type, key) => fields(type).find((f) => f.key === key);
const labels = (type) => fields(type).map((f) => f.label);
const value = (type, key, el) => byKey(type, key).compute(el);
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} !== ${b}`);

// ── the panel itself ────────────────────────────────────────────────────────
ok("pipe shows one Diameter, not three", () => {
  assert.strictEqual(labels("pipe").filter((l) => l === "Diameter").length, 1, "Diameter rows: " + JSON.stringify(labels("pipe")));
  assert.strictEqual(byKey("pipe", "diameter"), undefined, "the injected row bound to params.diameter is gone");
});
ok("conduit shows one Diameter", () => {
  assert.strictEqual(labels("conduit").filter((l) => l === "Diameter").length, 1, JSON.stringify(labels("conduit")));
});
ok("pipe and conduit carry Length, Surface Area and Volume", () => {
  for (const t of ["pipe", "conduit"]) for (const k of ["length", "surfaceArea", "volume"]) {
    assert.ok(byKey(t, k), `${t}.${k} exists`);
    assert.strictEqual(typeof byKey(t, k).compute, "function", `${t}.${k} computes`);
  }
});
ok("duct and tray have no duplicate width/height rows", () => {
  for (const t of ["duct", "cable-tray"]) {
    assert.strictEqual(fields(t).filter((f) => f.key === "width").length, 0, `${t} has no injected width row`);
    assert.strictEqual(fields(t).filter((f) => f.key === "height").length, 1, `${t} has exactly one height row`);
    for (const k of ["length", "surfaceArea", "volume"]) assert.ok(byKey(t, k), `${t}.${k} exists`);
  }
});

// ── the numbers ────────────────────────────────────────────────────────────
const pipe = { type: "pipe", params: { start: [0, 0], end: [10, 0], elevation: 0, endElevation: 3, thickness: 0.1, height: 0.1 } };
const flat = { type: "pipe", params: { start: [0, 0], end: [10, 0], elevation: 0, thickness: 0.1, height: 0.1 } };
const L = Math.hypot(10, 3);

ok("a sloped pipe reports its real length, not its plan projection", () => {
  near(value("pipe", "length", pipe), L, "sloped length");
  near(value("pipe", "length", flat), 10, "level length");
});
ok("pipe area and volume follow that same length", () => {
  near(value("pipe", "surfaceArea", pipe), Math.PI * 0.1 * L, "area");
  near(value("pipe", "volume", pipe), (Math.PI / 4) * 0.01 * L, "volume");
  // volume is area × d/4 for a cylinder: if one used the plan length and the other the real
  // length, this ratio would no longer hold.
  near(value("pipe", "volume", pipe) / value("pipe", "surfaceArea", pipe), 0.1 / 4, "volume / area ratio");
});
ok("a pipe with no diameter says not computed instead of 0", () => {
  const bare = { type: "pipe", params: { start: [0, 0], end: [10, 0], elevation: 0 } };
  assert.strictEqual(value("pipe", "surfaceArea", bare), null);
  assert.strictEqual(value("pipe", "volume", bare), null);
});
ok("duct and tray follow the same real length", () => {
  const duct = { type: "duct", params: { start: [0, 0], end: [10, 0], elevation: 0, endElevation: 3, thickness: 0.6, height: 0.4 } };
  near(value("duct", "length", duct), L, "duct length");
  near(value("duct", "surfaceArea", duct), 2 * (0.6 + 0.4) * L, "duct area");
  near(value("duct", "volume", duct), L * 0.6 * 0.4, "duct volume");
  const tray = { type: "cable-tray", params: { start: [0, 0], end: [10, 0], elevation: 0, endElevation: 3, thickness: 0.3, height: 0.1 } };
  near(value("cable-tray", "length", tray), L, "tray length");
  near(value("cable-tray", "surfaceArea", tray), (2 * 0.1 + 0.3) * L, "tray area");
  near(value("cable-tray", "volume", tray), L * 0.3 * 0.1, "tray volume");
});
ok("the level duct the acceptance numbers came from is unchanged", () => {
  // 0.6 × 0.4 × 28.3 m: 56.6 m2 and 6.792 m3, the four numbers main pinned.
  const d = { type: "duct", params: { start: [0, 0], end: [28.3, 0], elevation: 0, thickness: 0.6, height: 0.4 } };
  near(value("duct", "length", d), 28.3, "length");
  assert.strictEqual(value("duct", "surfaceArea", d).toFixed(1), "56.6");
  assert.strictEqual(value("duct", "volume", d).toFixed(3), "6.792");
});

console.log(`=== Result: ${n} passed, 0 failed ===`);
