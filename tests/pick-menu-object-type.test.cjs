// The overlapping-object menu names objects the way the rest of the app does.
//
// Clicking where several objects overlap opens "Choose object 1-9". On his RCP
// drawing that menu listed "4. LWPOLYLINE · Layer A-WALL-PATT" for the very
// hatch the status bar called HATCH once it was picked, because the menu built
// its own label from the raw entity type instead of the shared object type.
//
// What is pinned here:
//   1. a hatch reads HATCH in the menu, a callout MULTILEADER, a plain polyline
//      LWPOLYLINE, and a wipeout WIPEOUT;
//   2. the label keeps the layer, and a text object's own words;
//   3. the menu is built from that one helper, so it cannot drift back.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".pick-menu-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/cad-viewer/compound-objects.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const C = require(find(out, "compound-objects.js"));

const ring = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
const hatch = { type: "LWPOLYLINE", layer: "A-WALL-PATT", closed: true, points: ring, hatch: { solid: false, loops: [ring] } };
const wipe = { type: "LWPOLYLINE", layer: "0", closed: true, points: ring, hatch: { solid: true, wipeout: true, loops: [ring] } };
const poly = { type: "LWPOLYLINE", layer: "A-WALL", points: ring };
const piece = { type: "LWPOLYLINE", layer: "comments P3", points: ring, meta: { mleaderId: "ml-1", role: "leader" } };
const text = { type: "TEXT", layer: "E-LITE-EQPM-IDEN", value: "F18_EMERGENCY", height: 150 };

t("a hatch reads HATCH in the pick menu", () => assert.strictEqual(C.candidateLabel(hatch), "HATCH · Layer A-WALL-PATT"));
t("a wipeout reads WIPEOUT", () => assert.strictEqual(C.candidateLabel(wipe), "WIPEOUT · Layer 0"));
t("a plain polyline is unchanged", () => assert.strictEqual(C.candidateLabel(poly), "LWPOLYLINE · Layer A-WALL"));
t("a callout piece reads MULTILEADER", () => assert.strictEqual(C.candidateLabel(piece), "MULTILEADER · Layer comments P3"));
t("a text row keeps its layer and its own words", () => assert.strictEqual(C.candidateLabel(text), "TEXT · Layer E-LITE-EQPM-IDEN · F18_EMERGENCY"));

t("the menu is built from that one helper", () => {
  const viewer = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(/button\.textContent = \(position \+ 1\) \+ "\.  " \+ Compound\.candidateLabel\(entity\)/.test(viewer),
    "the overlapping-object menu must label rows with Compound.candidateLabel");
  assert.ok(!/button\.textContent = \(position \+ 1\) \+ "\.  " \+ entity\.type/.test(viewer),
    "and must not build its own label from the raw entity type again");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
