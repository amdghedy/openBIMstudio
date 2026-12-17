/**
 * The one definition of what the CI unit battery runs.
 *
 * The battery discovers its suites from package.json (`test:*` and `verify:*`)
 * and runs everything except the entries in EXCLUDE below. Tests that assert
 * "this suite must run in CI" call isWired() so they ask the same question the
 * battery answers, instead of reading a list out of a source file.
 */
const fs = require("node:fs");
const path = require("node:path");

/** Deliberately not run in CI. Each entry carries its reason. */
const EXCLUDE = new Map([
  ["test:native-twin-linear", "a duplicate subset of test:native-twin (same test file)"],
]);

const ROOT = path.join(__dirname, "..");

function readPackage(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
}

/** Every package.json script the battery discovers, before exclusion. */
function discoverSuites(pkg) {
  return Object.keys(pkg.scripts || {})
    .filter((name) => /^(test|verify):/.test(name))
    .sort();
}

/** True when the battery will run this suite: a test/verify script that exists and is not excluded. */
function isWired(name, pkg) {
  const scripts = pkg ? pkg.scripts || {} : readPackage().scripts || {};
  return /^(test|verify):/.test(name) && Boolean(scripts[name]) && !EXCLUDE.has(name);
}

module.exports = { EXCLUDE, discoverSuites, isWired, readPackage };
