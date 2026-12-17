#!/usr/bin/env node
/**
 * List-entry guard: before pushing a rebase that touched a list or pack file,
 * print main's entry count against the branch's and stop if the branch lost
 * any. A wholesale side-take in a conflict resolution is invisible in a green
 * diff; the count is not. Run from the repo root:
 *
 *   node scripts/check-list-entries.mjs            # HEAD against origin/main
 *   node scripts/check-list-entries.mjs <ref>      # any ref against origin/main
 *
 * Exit 0 = only additions. Exit 1 = something was removed. Exit 2 = git could
 * not read a ref (run git fetch origin first).
 */
import { execFileSync } from 'node:child_process';

const branch = process.argv[2] || 'HEAD';
const base = process.env.LIST_GUARD_BASE || 'origin/main';

/** Files whose entries must never shrink, and the pattern that counts them. */
const FILES = [
  ['browser-smoke specs', '.github/workflows/unit-tests.yml', /tests\/e2e\/[a-z0-9-]*\.spec\.ts/g],
  ['tool-catalog entries', 'documentation/tool-catalog.json', /"name":/g],
  // The unit battery discovers its suites from package.json (scripts/ci-unit-tests.mjs
  // no longer carries a list), so this row is the one that guards the suite count: a
  // merge that drops a test script shrinks the battery and shows up here.
  ['package.json test scripts', 'package.json', /"test:[a-z0-9-]*"/g],
];

const show = (ref, file) => {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
};

const count = (text, pattern) => (text ? (text.match(pattern) || []).length : 0);

let lost = 0;
let unreadable = 0;
console.log(`list-entry guard: ${branch} against ${base}`);
for (const [label, file, pattern] of FILES) {
  const baseText = show(base, file);
  const branchText = show(branch, file);
  if (baseText === null || branchText === null) {
    console.log(`${label.padEnd(28)} could not read ${file} on ${baseText === null ? base : branch}`);
    unreadable++;
    continue;
  }
  const b = count(baseText, pattern);
  const h = count(branchText, pattern);
  const verdict = h < b ? `LOST ${b - h}` : h > b ? `+${h - b} added` : 'ok';
  if (h < b) lost++;
  console.log(`${label.padEnd(28)} base=${String(b).padEnd(5)} branch=${String(h).padEnd(5)} ${verdict}`);
}

// The literal count pin has to match what the gate prints for this tree.
const pin = show(branch, 'tests/tool-catalog-gate.test.cjs')?.match(/assert\.match\(r\.stdout, \/(\d+) registered commands/);
console.log(`count pin in tests/tool-catalog-gate.test.cjs: ${pin ? `${pin[1]} registered commands` : 'not found'}`);
console.log('then run for real: node scripts/check-tool-catalog.mjs && npm run -s test:tool-catalog-gate');

if (unreadable) {
  console.log('STOP: a ref could not be read. Run git fetch origin and try again.');
  process.exit(2);
}
if (lost) {
  console.log('STOP: the branch has fewer entries than main. Re-resolve the file from origin/main and re-add only your own entries.');
  process.exit(1);
}
console.log('guard passed: no entries lost');
