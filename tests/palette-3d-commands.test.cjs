/* The 3D View commands of packs 9 and 10 must register with the real palette (the obs-register-command event has no listener). */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (f) => fs.readFileSync(path.join(__dirname, "..", "src/modules/bim-gaps", f), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
for (const f of ["critical-workflow-pack-9.ts", "critical-workflow-pack-10.ts"]) {
  t(f + " registers through registerCommand", () => {
    const s = rd(f);
    assert(/import\("\.\.\/\.\.\/features\/command-palette"\)/.test(s) && /registerCommand\(\{ id, label, (category|category: "3D View"), run \}\)/.test(s));
  });
}
t("no obs-register-command listener exists (so the event alone is dead)", () => {
  const out = require("child_process").execSync(`grep -rn "obs-register-command" src --include=*.ts | grep -c addEventListener || true`, { cwd: path.join(__dirname, "..") }).toString().trim();
  assert.strictEqual(out, "0");
});
t("pack 9 + 10 command ids are unique", () => {
  const ids = [...(rd("critical-workflow-pack-9.ts") + rd("critical-workflow-pack-10.ts")).matchAll(/^\s+\["(3d-[a-z0-9-]+)"/gm)].map((m) => m[1]);
  assert(ids.length >= 20); assert.strictEqual(new Set(ids).size, ids.length);
});
t("main.ts boot actually calls setup for packs 9 and 10 (setupBimGaps is never invoked)", () => {
  const m = fs.readFileSync(path.join(__dirname, "..", "src/main.ts"), "utf8");
  assert(/critical-workflow-pack-9"\)\)\.setupCriticalWorkflowPack9\(\)/.test(m));
  assert(/critical-workflow-pack-10"\)\)\.setupCriticalWorkflowPack10\(\)/.test(m));
});
console.log(`palette-3d-commands: ${n} passed`);
