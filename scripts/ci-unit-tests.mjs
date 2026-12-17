#!/usr/bin/env node
/**
 * Run the CI unit-test battery as one process so GitHub Actions shows a
 * single step result instead of 70 separate red/green rows.
 *
 * The battery discovers itself. Every package.json script named `test:*` or
 * `verify:*` runs here, except the ones named in EXCLUDE with a reason. A new
 * suite therefore needs no edit to this file, which is what used to conflict on
 * every merge when each lane appended its own entry to one shared array.
 */
import { spawnSync } from "node:child_process";
import rules from "./ci-battery-rules.cjs";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const scriptsByName = pkg.scripts || {};

/**
 * The exclusion list lives in ci-battery-rules.cjs, so the tests that assert
 * "this suite must run in CI" ask the same question this battery answers. An
 * entry that no longer matches a package.json script fails the run below, so it
 * cannot rot into a quiet way to switch a suite off.
 */
const { EXCLUDE, discoverSuites } = rules;

/** A discovery bug that silently shrinks the battery must fail, not pass green. */
const FLOOR = 600;

const discovered = discoverSuites(pkg);
const scripts = discovered.filter((name) => !EXCLUDE.has(name));

const failed = [];
const passed = [];
const skipped = [];

// The list is derived, so the two failures a hand-kept array could hide are
// checked up front: an exclude that no longer matches anything, and a suite
// whose test file a merge dropped (four vanished once and CI stayed green).
for (const name of EXCLUDE.keys()) {
  if (!scriptsByName[name]) {
    failed.push(name);
    console.log(`STALE    ${name} is excluded here but is no longer a package.json script: remove the entry`);
  }
}
for (const name of scripts) {
  const target = (scriptsByName[name] || "").match(/(?:^|\s)(tests\/[\w./@-]+\.test\.(?:cjs|mjs|js|ts))/);
  if (target && !existsSync(join(root, target[1]))) {
    failed.push(name);
    console.log(`MISSING  ${name} runs ${target[1]}, which is not in the tree`);
  }
}
if (scripts.length < FLOOR) {
  console.log(`BATTERY  discovery found ${scripts.length} suites, below the floor of ${FLOOR}: refusing to report a green run on a shrunken battery`);
  process.exit(1);
}
if (failed.length) {
  console.log(`\n${failed.length} suite(s) failed before running: ${failed.join(", ")}`);
  process.exit(1);
}

console.log(`discovered ${scripts.length} suites from package.json (${EXCLUDE.size} excluded, ${discovered.length} test/verify scripts in the tree)`);

for (const name of scripts) {
  process.stdout.write(`RUN   ${name} ... `);
  const r = spawnSync("npm", ["run", "-s", name], {
    cwd: root,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 20 * 1024 * 1024,
    shell: true,
  });
  if (r.status === 0) {
    passed.push(name);
    console.log("ok");
  } else {
    failed.push(name);
    console.log("FAIL");
    const out = `${r.stdout || ""}\n${r.stderr || ""}`.trim();
    if (out) console.log(out.slice(-4000));
    if (process.env.GITHUB_ACTIONS) {
      // Annotation: visible on the run page and through the check-runs API even when raw logs are restricted.
      const esc = (t) => t.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
      const fails = out.split("\n").filter((l) => /FAIL|Error|error TS|Cannot find|AssertionError/.test(l)).slice(0, 12).join("\n");
      console.log(`::error title=${name} failed::${esc((fails || out.slice(-1500)).slice(0, 3500))}`);
    }
  }
}

console.log("\n======== CI unit summary ========");
console.log(`discovered: ${scripts.length}`);
console.log(`passed:  ${passed.length}`);
console.log(`failed:  ${failed.length}`);
console.log(`skipped: ${skipped.length}`);
if (failed.length) {
  console.log("failed scripts:");
  for (const f of failed) console.log("  -", f);
  process.exit(1);
}
console.log("All CI unit scripts passed.");
