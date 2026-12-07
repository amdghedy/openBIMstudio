/**
 * Boot failure fallback suite.
 *
 * A visitor who follows a link to the deployed app from a browser that
 * cannot create a WebGL2 context (locked-down machine, old browser,
 * disabled hardware acceleration) lands on the boot failure screen. That
 * screen used to speak only to developers ("restart Vite") and offered no
 * way to learn what the project is. This suite pins the visitor-facing
 * contract:
 *   1. A WebGL-context failure gets its own message and hint that tell the
 *      visitor what is missing (WebGL2) and what to try (current browser,
 *      hardware acceleration, another device) — no dev-server instructions.
 *   2. Every boot failure screen ends with a short project description and
 *      a link to the project page, so the failure is never a dead end.
 * errors.ts and main.ts pull the app into their import graph, so the
 * contract is pinned at source level (house pattern from clash-scenarios /
 * schedule-classification suites).
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const errors = read("src/core/errors.ts");
const main = read("src/main.ts");

// ── A. WebGL-context failure speaks to visitors ─────────────────────────
test("A1: main.ts detects WebGL-context failures separately", () => {
  assert.ok(
    /const isWebGL = \/webgl\/i\.test\(message\)/.test(main),
    "expected a /webgl/i classification of the boot error message",
  );
});

test("A2: WebGL failure message names WebGL2 and reassures about model data", () => {
  const msg = main.match(/isWebGL\s*\?\s*"([^"]+)"/);
  assert.ok(msg, "expected an isWebGL-specific boot failure message");
  assert.ok(/WebGL2/.test(msg[1]), "message must name WebGL2");
  assert.ok(
    /Nothing was uploaded|stays on your device/i.test(msg[1]),
    "message must reassure the visitor that no model data was touched",
  );
});

test("A3: WebGL hint gives visitor actions, not dev-server steps", () => {
  const hint = main.match(/"(Open BIM Studio needs WebGL2[^"]*)"/);
  assert.ok(hint, "expected an isWebGL-specific hint naming WebGL2");
  assert.ok(/hardware acceleration/i.test(hint[1]), "hint should mention hardware acceleration");
  assert.ok(/Chrome|Firefox|Safari|Edge/.test(hint[1]), "hint should name mainstream browsers");
  assert.ok(!/vite|npm/i.test(hint[1]), "hint must not contain dev-server instructions");
});

// ── B. Every boot failure screen carries project info and a link ────────
test("B1: renderBootFailure appends a project description", () => {
  assert.ok(
    /free, open-source BIM workspace that runs locally in your browser/.test(errors),
    "expected the one-line project description on the failure card",
  );
});

test("B2: the project link points at the repository and opens safely", () => {
  assert.ok(
    /link\.href = "https:\/\/github\.com\/amdghedy\/openBIMstudio"/.test(errors),
    "expected the project link to the GitHub repository",
  );
  assert.ok(
    /link\.rel = "noopener noreferrer"/.test(errors),
    "target=_blank link must set rel=noopener noreferrer",
  );
});

test("B3: the about block is part of the failure card, after the actions", () => {
  const actionsIdx = errors.indexOf("card.appendChild(actions)");
  const aboutIdx = errors.indexOf("card.appendChild(about)");
  assert.ok(actionsIdx > -1 && aboutIdx > -1, "expected both actions and about appended to the card");
  assert.ok(aboutIdx > actionsIdx, "about must render after the Reload/Copy actions");
});

console.log(`\nboot-failure-fallback: ${passed} passed`);
