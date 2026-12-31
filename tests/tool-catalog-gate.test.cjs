const { spawnSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert");
const script = path.join(__dirname, "..", "scripts", "check-tool-catalog.mjs");
function mk(tools, files) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), "obs-cat-"));
  fs.mkdirSync(path.join(r, "documentation"), { recursive: true }); fs.mkdirSync(path.join(r, "src"), { recursive: true }); fs.mkdirSync(path.join(r, "tests"), { recursive: true });
  fs.writeFileSync(path.join(r, "documentation", "tool-catalog.json"), typeof tools === "string" ? tools : JSON.stringify({ tools }));
  // Boot entry: unless a fixture provides src/main.ts itself, synthesize one
  // side-effect-importing every src file, so registration files are
  // boot-reachable and only the behaviour under test can fail the gate.
  const all = { ...files };
  if (!all["src/main.ts"]) {
    const imports = Object.keys(files)
      .filter((f) => f.startsWith("src/") && /\.(ts|tsx|js|mjs)$/.test(f))
      .map((f) => `import "./${f.slice(4).replace(/\.(ts|tsx|js|mjs)$/, "")}";`);
    all["src/main.ts"] = imports.join("\n") + "\n";
  }
  for (const [f, c] of Object.entries(all)) { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), c); }
  return r;
}
const run = (r) => spawnSync(process.execPath, [script], { env: { ...process.env, OBS_CATALOG_ROOT: r }, encoding: "utf8" });
const reg = (id, label = "L", cat = "C") => `registerCommand({ id: "${id}", label: "${label}", category: "${cat}", run: () => {} });\n`;
const E = (id, o = {}) => ({ id, name: "L", discipline: "C", module: "src/a.ts", status: "unverified", ...o }); // name/discipline match reg() defaults
let n = 0; const t = (name, fn) => { fn(); n++; console.log("  PASS", name); };
const good = () => mk([E("a.one")], { "src/a.ts": reg("a.one") });

t("consistent catalog passes", () => assert.strictEqual(run(good()).status, 0));
t("uncatalogued registered command fails", () => { const r = run(mk([E("a.one")], { "src/a.ts": reg("a.one") + reg("a.two") })); assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /not in catalog: a\.two/); });
t("dead catalog entry fails", () => { const r = run(mk([E("a.one"), E("ghost")], { "src/a.ts": reg("a.one") })); assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /dead entry/); });
t("concrete dynamic:true entry without a registration fails", () => { const r = run(mk([E("a.one"), E("table.x", { dynamic: true })], { "src/a.ts": reg("a.one") })); assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /"dynamic": true on a concrete id/); });
t("duplicate catalog id fails", () => assert.notStrictEqual(run(mk([E("a.one"), E("a.one")], { "src/a.ts": reg("a.one") })).status, 0));
t("duplicate registration across files fails", () => { const r = run(mk([E("a.one")], { "src/a.ts": reg("a.one"), "src/b.ts": reg("a.one") })); assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /registered 2×/); });
t("tested without tests fails; with missing file fails; with real file passes", () => {
  assert.notStrictEqual(run(mk([E("a.one", { status: "tested" })], { "src/a.ts": reg("a.one") })).status, 0);
  assert.notStrictEqual(run(mk([E("a.one", { status: "tested", tests: ["tests/nope.cjs"] })], { "src/a.ts": reg("a.one") })).status, 0);
  assert.strictEqual(run(mk([E("a.one", { status: "tested", tests: ["tests/x.cjs"] })], { "src/a.ts": reg("a.one"), "tests/x.cjs": "" })).status, 0);
});
t("partial/experimental need knownLimitation", () => { for (const s of ["partial", "experimental"]) { assert.notStrictEqual(run(mk([E("a.one", { status: s })], { "src/a.ts": reg("a.one") })).status, 0); assert.strictEqual(run(mk([E("a.one", { status: s, knownLimitation: "x" })], { "src/a.ts": reg("a.one") })).status, 0); } });
t("invalid status, missing module file, missing discipline fail", () => {
  assert.notStrictEqual(run(mk([E("a.one", { status: "verified" })], { "src/a.ts": reg("a.one") })).status, 0);
  assert.notStrictEqual(run(mk([E("a.one", { module: "src/zz.ts" })], { "src/a.ts": reg("a.one") })).status, 0);
  assert.notStrictEqual(run(mk([{ ...E("a.one"), discipline: undefined }], { "src/a.ts": reg("a.one") })).status, 0);
});
t("malformed catalog JSON fails", () => assert.notStrictEqual(run(mk("{", { "src/a.ts": reg("a.one") })).status, 0));

// --- #102: dynamic registrations are gate-enforced, not documented-only ---
const tableLoop = (rows) => `const cmds = [\n${rows.map(([id, label]) => `  ["${id}", "${label}", "C", () => {}],`).join("\n")}\n];\nfor (const [id, label, category, run] of cmds) registerCommand({ id, label, category, run });\n`;
t("unregistered dynamic command (table loop) fails the gate", () => {
  // catalog has dyn.one but the loop also registers dyn.two
  const r = run(mk([E("a.one"), E("dyn.one", { name: "One" })], { "src/a.ts": reg("a.one") + tableLoop([["dyn.one", "One"], ["dyn.two", "Two"]]) }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /not in catalog: dyn\.two/);
});
t("dynamic command in the catalog passes", () => {
  assert.strictEqual(run(mk([E("a.one"), E("dyn.one", { name: "One" }), E("dyn.two", { name: "Two" })], { "src/a.ts": reg("a.one") + tableLoop([["dyn.one", "One"], ["dyn.two", "Two"]]) })).status, 0);
});
t("duplicate dynamic id across files fails", () => {
  const r = run(mk([E("dyn.one", { name: "One" })], { "src/a.ts": tableLoop([["dyn.one", "One"]]), "src/b.ts": tableLoop([["dyn.one", "One again"]]) }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /registered 2×.*dyn\.one/s);
});
t("template-prefix dynamic ids are enumerated (helper call sites)", () => {
  const src = `function tool(name, id) { registerCommand({ id: "tool." + id, label: name, category: "T", run: () => {} }); }\ntool("Wall", "wall");\ntool("Slab", "slab");\n`;
  assert.strictEqual(run(mk([E("tool.wall", { name: "Wall", discipline: "T" }), E("tool.slab", { name: "Slab", discipline: "T" })], { "src/a.ts": src })).status, 0);
  const r = run(mk([E("tool.wall", { name: "Wall", discipline: "T" })], { "src/a.ts": src }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /not in catalog: tool\.slab/);
});
t("unresolved dynamic registration site fails the gate", () => {
  const r = run(mk([E("a.one")], { "src/a.ts": reg("a.one") + `registerCommand({ id: someVar, label: "X", category: "C", run: () => {} });\n` }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /unresolved dynamic registration site/);
});
const dataDriven = `for (const s of listScenarios()) registerCommand({ id: "clash.scenario." + s.id, label: s.name, category: "C", run: () => {} });\n`;
t("data-driven template without a pattern entry fails; with one it passes", () => {
  const r = run(mk([E("a.one")], { "src/a.ts": reg("a.one") + dataDriven }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /dynamic template has no catalog pattern entry: clash\.scenario\.\*/);
  assert.strictEqual(run(mk([E("a.one"), E("clash.scenario.*", { dynamic: true, name: "Dynamic commands (clash.scenario.*)" })], { "src/a.ts": reg("a.one") + dataDriven })).status, 0);
});
t("dead pattern entry fails", () => {
  const r = run(mk([E("a.one"), E("ghost.*", { dynamic: true })], { "src/a.ts": reg("a.one") }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /dead pattern/);
});
t("prefix-concat template is a pattern, not a literal phantom id", () => {
  const src = `for (const lv of levels.list()) registerCommand({ id: "level.activate." + lv.id, label: lv.name, category: "C", run: () => {} });\n`;
  // pattern entry alone is enough — the gate must NOT demand a literal "level.activate." entry
  assert.strictEqual(run(mk([E("level.activate.*", { dynamic: true })], { "src/a.ts": src })).status, 0);
  // ...and a literal "level.activate." entry is dead (no such command exists)
  const r = run(mk([E("level.activate.")], { "src/a.ts": src }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /dead entry/);
});
// --- Batch 0c: metadata drift + boot reachability ---
t("module drift fails (catalog module != registration file)", () => {
  const r = run(mk([E("a.one", { module: "src/b.ts" })], { "src/a.ts": reg("a.one"), "src/b.ts": "export {};\n" }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /module drift.*src\/b\.ts.*src\/a\.ts/);
});
t("name and discipline drift fail; unresolved label/category are not enforced", () => {
  let r = run(mk([E("a.one", { name: "Stale name" })], { "src/a.ts": reg("a.one") }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /name drift/);
  r = run(mk([E("a.one", { discipline: "Stale" })], { "src/a.ts": reg("a.one") }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /discipline drift/);
  // label/category computed at runtime: scanner cannot resolve them, so
  // the catalog text is left alone rather than false-failing.
  const dyn = `registerCommand({ id: "a.one", label: someLabel, category: someCategory, run: () => {} });\n`;
  assert.strictEqual(run(mk([E("a.one", { name: "Anything", discipline: "Whatever" })], { "src/a.ts": dyn })).status, 0);
});
t("pattern entry module/discipline drift fails (name is synthetic, exempt)", () => {
  let r = run(mk([E("a.one"), E("clash.scenario.*", { dynamic: true, module: "src/b.ts" })], { "src/a.ts": reg("a.one") + dataDriven, "src/b.ts": "export {};\n" }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /module drift/);
  r = run(mk([E("a.one"), E("clash.scenario.*", { dynamic: true, discipline: "Stale" })], { "src/a.ts": reg("a.one") + dataDriven }));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /discipline drift/);
});
t("registration file not import-reachable from src/main.ts fails", () => {
  const r = run(mk(
    [E("a.one"), E("a.two", { module: "src/orphan.ts" })],
    { "src/main.ts": `import "./a";\n`, "src/a.ts": reg("a.one"), "src/orphan.ts": reg("a.two") },
  ));
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /not import-reachable from src\/main\.ts: src\/orphan\.ts/);
});
t("commented-out or string-literal imports do not make a file reachable", () => {
  for (const main of [`// import "./orphan";\nimport "./a";\n`, `const sample = 'import "./orphan"';\nimport "./a";\n`]) {
    const r = run(mk(
      [E("a.one"), E("a.two", { module: "src/orphan.ts" })],
      { "src/main.ts": main, "src/a.ts": reg("a.one"), "src/orphan.ts": reg("a.two") },
    ));
    assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /not import-reachable/);
  }
});
t("dynamic import, side-effect import, re-export and index files are reachable", () => {
  const r = run(mk(
    [E("a.one"), E("a.two", { module: "src/lazy.ts" }), E("a.three", { module: "src/sub/index.ts" }), E("a.four", { module: "src/deep.ts" })],
    {
      "src/main.ts": `import "./a";\nimport "./sub";\nexport { x } from "./deep";\nvoid import("./lazy");\n`,
      "src/a.ts": reg("a.one"),
      "src/lazy.ts": reg("a.two"),
      "src/sub/index.ts": reg("a.three"),
      "src/deep.ts": `export const x = 1;\n` + reg("a.four"),
    },
  ));
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /registration files boot-reachable 4\/4/);
});
t("missing boot entry fails rather than skipping reachability", () => {
  // mk() synthesizes main.ts, so remove it after building the fixture.
  const dir = mk([E("a.one")], { "src/a.ts": reg("a.one") });
  fs.rmSync(path.join(dir, "src", "main.ts"));
  const r = run(dir);
  assert.notStrictEqual(r.status, 0); assert.match(r.stderr, /boot entry src\/main\.ts does not exist/);
});
t("REAL repository catalog is consistent", () => { const r = spawnSync(process.execPath, [script], { encoding: "utf8" }); assert.strictEqual(r.status, 0, r.stderr); });
t("REAL repository counts are pinned (gate sees every registration)", () => {
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  // 648 registered commands: 509 with a literal id at the call site (incl.
  // table rows resolved from literal tables) + 139 resolved through
  // indirection (bridge tables, BimCommand catalog, modify map,
  // fallback-chain tables). 651 catalog entries incl. 3 pattern entries
  // for the data-driven templates (clash.scenario.*, level.activate.*,
  // schedule.saved.*). 0 unresolved dynamic sites.
  // (Was 651 / 512 / 654 before Batch 0c removed nine write-only/demo
  // palette commands: rg-details, rg-filled, rg-filter-doors,
  // rg-gis-origin, rg-grid-bubbles, rg-keynotes, rg-lw-print,
  // rg-matchline, rg-plugins. 642 -> 643 on 2026-12-16: rg-details came
  // back with a real implementation (detail catalogue in the Drawing
  // Editor), so the pin follows the row. 645 -> 646 on 2026-12-16:
  // rg-keynote-legend, which places a real keynote legend table on the
  // sheet instead of the toast-only rg-keynotes stub Batch 0c removed.
  // 646 -> 647 Batch 3 Wave 3: rg-color-legend places the colour-fill
  // legend on the open sheet. 652 -> 655 Batch 6 Wave 4:
  // sheets.sheet-list, sheets.titleblock-types and sheets.cad-layouts
  // open/act on the one canonical Sheets panel. 647 -> 648: ai.slabMetrics, the slab area
  // and volume command. 648 -> 651 Batch 4 Wave 2-4: view.objectStyles,
  // view.fillPatterns, view.materials and view.phaseGraphics open the
  // Object Styles, Fill Patterns, Materials and Phase Graphics editors.
  // 655 -> 656 Batch 7 Wave 1: schedule.template.tpl-area, the Area
  // Schedule template over the rooms store's Area records.
  // 657 -> 659 Batch 8 Wave 2: export.sheet_cad and
  // export.cad_layer_mapping open the sheet CAD export and the layer
  // mapping editor. 659 -> 661 Batch 8 Wave 4:
  // manage.transfer_standards and manage.documentation_templates open
  // the Transfer Project Standards / Documentation Templates dialog.
  // 661 -> 663 on 2026-12-31: mep.fire-code-check (the NFPA 13 report) and
  // mep.run-slopes (stored fall per MEP run) give the published-value checks and
  // the slope readout a door each; both enter the catalog as unverified, which
  // is what a new command starts as.)
  assert.match(r.stdout, /663 registered commands \(524 literal \+ 139 dynamic\)/);
  assert.match(r.stdout, /666 catalog entries \(3 pattern\)/);
  assert.match(r.stdout, /0 unresolved dynamic site\(s\)/);
});
console.log(`=== tool catalog gate: ${n} passed ===`);
