/**
 * Module-load failure classification suite.
 *
 * A boot step that is `(await import("./mod")).setupX()` throws
 * "TypeError: Cannot read properties of undefined (reading 'setupX')" when the
 * lazy chunk came back empty — a stale cache or a deploy that replaced the
 * chunk under an open tab. Two different steps were caught doing exactly that
 * on the deployed site (open-audit, critical-workflow-pack-5), both next to
 * net::ERR_FAILED chunk loads, and both times the raw TypeError and its stack
 * were shown to the user.
 *
 * This suite pins the classifier that decides "this is a chunk that did not
 * load, say one plain sentence" versus "this is a real fault, keep the stack".
 *
 * Run: `node tests/module-load-failure.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "mlf-"));
execSync(
  `npx tsc src/core/module-load-failure.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict --ignoreDeprecations 5.0`,
  { stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = find(p, name);
      if (hit) return hit;
    } else if (entry.name === name) return p;
  }
  return null;
};
const mod = require(find(out, "module-load-failure.js"));

let pass = 0;
let fail = 0;
const t = (name, fn) => {
  try {
    fn();
    pass++;
    console.log("  PASS " + name);
  } catch (e) {
    fail++;
    console.log("  FAIL " + name + ": " + e.message);
  }
};

// ── A. The two failures seen live are classified as module-load failures ──
t("A1: open-audit TypeError from an empty namespace", () => {
  const err = new TypeError("Cannot read properties of undefined (reading 'setupOpenAudit')");
  assert.strictEqual(mod.isModuleLoadFailure(err), true);
});

t("A2: critical-workflow-pack-5 TypeError from an empty namespace", () => {
  const err = new TypeError("Cannot read properties of undefined (reading 'setupCriticalWorkflowPack5')");
  assert.strictEqual(mod.isModuleLoadFailure(err), true);
});

t("A3: a null namespace reads the same way", () => {
  assert.strictEqual(
    mod.isModuleLoadFailure(new TypeError("Cannot read properties of null (reading 'setupViewer')")),
    true,
  );
});

t("A4: a chunk that never arrived", () => {
  assert.strictEqual(
    mod.isModuleLoadFailure(new TypeError("Failed to fetch dynamically imported module: https://example/app/assets/x.js")),
    true,
  );
  assert.strictEqual(
    mod.isModuleLoadFailure(new Error("error loading dynamically imported module")),
    true,
  );
});

t("A5: the bare string form is accepted", () => {
  assert.strictEqual(mod.isModuleLoadFailure("Importing a module script failed."), true);
});

// ── B. Real faults keep their stack ──────────────────────────────────────
t("B1: a TypeError about any other property is not a module-load failure", () => {
  assert.strictEqual(
    mod.isModuleLoadFailure(new TypeError("Cannot read properties of undefined (reading 'elements')")),
    false,
  );
  assert.strictEqual(
    mod.isModuleLoadFailure(new TypeError("Cannot read properties of undefined (reading 'length')")),
    false,
  );
});

t("B2: ordinary step errors are not module-load failures", () => {
  assert.strictEqual(mod.isModuleLoadFailure(new Error("Project not found.")), false);
  assert.strictEqual(mod.isModuleLoadFailure(new Error("MEP topology is invalid: 2 open ends")), false);
});

t("B3: non-error values are not module-load failures", () => {
  assert.strictEqual(mod.isModuleLoadFailure(undefined), false);
  assert.strictEqual(mod.isModuleLoadFailure(null), false);
  assert.strictEqual(mod.isModuleLoadFailure(42), false);
  assert.strictEqual(mod.isModuleLoadFailure({ message: "Cannot read properties of undefined (reading 'setupX')" }), false);
});

// ── C. The user-facing sentence says what happened and what to do ────────
t("C1: one plain sentence, no code and no stack", () => {
  const msg = mod.MODULE_LOAD_USER_MESSAGE;
  assert.ok(/could not be loaded/i.test(msg), "says the part could not be loaded");
  assert.ok(/reload/i.test(msg), "tells the user to reload");
  assert.ok(!/TypeError|undefined|reading|assets\/|\.js/.test(msg), "no code detail reaches the user");
});


// ── D. main.ts routes the class away from the stack overlay ──────────────
t("D1: a boot step's module-load failure does not reach the stack overlay", () => {
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.ts"), "utf8");
  const start = main.indexOf("onStepError:");
  assert.ok(start > 0, "main.ts has an onStepError handler");
  const handler = main.slice(start, start + 700);
  assert.ok(/isModuleLoadFailure\(err\)/.test(handler), "the handler classifies module-load failures");
  assert.ok(/notify\("error", MODULE_LOAD_USER_MESSAGE\)/.test(handler), "the user gets the plain sentence");
  assert.ok(/recoverStaleBuildOnce\(\)/.test(handler), "the one-shot stale-build reload is attempted first");
  assert.ok(/logError\(err, title\)/.test(handler), "the raw error is still logged for diagnosis");
  const moduleBranch = handler.slice(0, handler.indexOf("showError(title, err)"));
  assert.ok(!/showError\(/.test(moduleBranch), "the module-load branch never calls the stack overlay");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
