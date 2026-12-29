/* A branch that runs to a host's centreline must stop at the host's face. */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "embed-"));
execSync(`npx tsc src/modules/geometry/linear-join.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { endEmbedment } = require(find(out, "linear-join.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// Host: 10 m long along x, 0.3 m thick, centred on z = 0, so its faces are
// z = +0.15 and z = -0.15 and its centreline is z = 0.
const host = { a: [0, 0], b: [10, 0], thickness: 0.3 };

t("a branch ending on the host centreline is embedded half the host thickness", () => {
  const e = endEmbedment([5, 3], [5, 0], 0.2, [host]);
  assert.ok(near(e.end, 0.15, 1e-6), `end embedment ${e.end} should be 0.15`);
  assert.ok(near(e.start, 0, 1e-9), "the far end is free");
});

t("a branch that stops on the host face has no embedment", () => {
  const e = endEmbedment([5, 3], [5, 0.15], 0.2, [host]);
  assert.ok(near(e.end, 0, 1e-9), `end embedment ${e.end} should be 0`);
});

t("a branch that runs right through the host has no embedment at that end", () => {
  const e = endEmbedment([5, 3], [5, -3], 0.2, [host]);
  assert.ok(near(e.end, 0, 1e-9), `end embedment ${e.end} should be 0`);
});

t("a wall butting both ends of a middle wall books both embedments", () => {
  // Two hosts running across the line, and a middle wall spanning between their
  // centrelines: each end sits inside a host body, which is what snapping to a
  // host wall produces.
  const left = { a: [-1, -2], b: [-1, 2], thickness: 0.3 };   // body x -1.15..-0.85
  const right = { a: [6, -2], b: [6, 2], thickness: 0.3 };    // body x 5.85..6.15
  const e = endEmbedment([-1, 0], [6, 0], 0.3, [left, right]);
  assert.ok(near(e.start, 0.15, 1e-6), `start embedment ${e.start} should be 0.15`);
  assert.ok(near(e.end, 0.15, 1e-6), `end embedment ${e.end} should be 0.15`);
  const booked = 7 - e.start - e.end;
  assert.ok(near(booked, 6.7, 1e-6), `booked length ${booked} should be 6.7`);
});

t("a corner is the mitre's business, not an embedment", () => {
  // The branch's end sits exactly on the host's end point, which is a corner.
  const e = endEmbedment([5, 5], [0, 0], 0.2, [host]);
  assert.ok(near(e.end, 0, 1e-9), `end embedment ${e.end} should be 0 at a corner`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
