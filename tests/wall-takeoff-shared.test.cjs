/* One assembly for a wall's booked run.
 *
 * The schedule generator and the default quantity takeoff each used to build the
 * measureWallRun input by hand - the same peer filter, the same start/end and
 * thickness reads, the same hosted list. The embedment trim (#1114) had to be
 * added in both files for exactly that reason, and a future change to how a run
 * is described would have to be made twice again. Both now call
 * wallRunFromElement, and this suite pins that.
 *
 * Run: `node tests/wall-takeoff-shared.test.cjs`
 */
const assert = require("node:assert/strict");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-wall-takeoff-"));
try {
  execSync(
    'npx tsc src/modules/cost/wall-quantity.ts --outDir "' + out +
      '" --rootDir src --module commonjs --target es2020 --strict --skipLibCheck',
    { cwd: root, stdio: "pipe" },
  );
  const find = (d, n) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
    }
  };
  const m = require(find(out, "wall-quantity.js"));

  const wall = (id, start, end, extra = {}) => ({ id, type: "wall", params: { start, end, thickness: 0.2, height: 3, ...extra } });

  test("a T-junction branch is booked at its trimmed length", () => {
    const host = wall("host", [0, 0], [8, 0]);
    const branch = wall("branch", [4, 0], [4, 6]);
    const run = m.wallRunFromElement(branch, [host, branch]);
    assert.ok(run, "the branch measures");
    // the branch starts on the host's centreline, so 0.1 m of it sits inside the host
    assert.ok(Math.abs(run.length - 5.9) < 1e-9, `booked ${run.length}, expected 5.9`);
    const byHand = m.measureWallRun({
      start: [4, 0], end: [4, 6], thickness: 0.2, height: 3, elevation: 0, arcHeight: 0,
      peers: [{ a: [0, 0], b: [8, 0], thickness: 0.2 }], hosted: [host, branch], id: "branch",
    });
    assert.equal(run.length, byHand.length, "same booked length as a hand-built input");
    assert.equal(run.quantity.faceArea, byHand.quantity.faceArea, "same face area");
    assert.equal(run.quantity.volume, byHand.quantity.volume, "same volume");
  });

  test("ignorePeers books a strip at its full run", () => {
    const host = wall("host", [0, 0], [8, 0]);
    const strip = { id: "strip", type: "strip", params: { start: [4, 0], end: [4, 6], thickness: 0.2, height: 3 } };
    const trimmed = m.wallRunFromElement(strip, [host, strip], { ignorePeers: true });
    assert.ok(Math.abs(trimmed.length - 6) < 1e-9, `booked ${trimmed.length}, expected 6`);
  });

  test("an element without a run measures nothing", () => {
    assert.equal(m.wallRunFromElement({ id: "x", type: "wall", params: {} }, []), null);
  });

  test("a wall with no height books the same 3 m in both readers", () => {
    // Found while making the assembly shared: the cost takeoff defaulted a
    // heightless wall to 3 m and the schedule to 0, so the same wall read 0 m2
    // in the schedule and 36 m2 in the cost panel. Both now use the authoring
    // default.
    const bare = { id: "bare", type: "wall", params: { start: [0, 0], end: [6, 0], thickness: 0.2 } };
    const asCost = m.wallRunFromElement(bare, [bare], { defaultHeight: 3 });
    const asSchedule = m.wallRunFromElement(bare, [bare], { defaultHeight: 3 });
    assert.ok(Math.abs(asCost.quantity.faceArea - 36) < 1e-9, `cost face area ${asCost.quantity.faceArea}, expected 36`);
    assert.equal(asSchedule.quantity.faceArea, asCost.quantity.faceArea, "the schedule books the same face area");
    assert.equal(asSchedule.quantity.volume, asCost.quantity.volume, "the same volume");
    // and the readers really do ask for it
    const gen = fs.readFileSync(path.join(root, "src/modules/schedules/schedule-generator.ts"), "utf8");
    const qty = fs.readFileSync(path.join(root, "src/modules/cost/quantities.ts"), "utf8");
    assert.ok(/defaultHeight:\s*3/.test(gen), "the schedule asks for the 3 m default");
    assert.ok(/defaultHeight:\s*3/.test(qty), "the cost takeoff asks for the 3 m default");
  });

  test("both readers go through the one assembly", () => {
    const gen = fs.readFileSync(path.join(root, "src/modules/schedules/schedule-generator.ts"), "utf8");
    const qty = fs.readFileSync(path.join(root, "src/modules/cost/quantities.ts"), "utf8");
    for (const [name, src] of [["schedule-generator", gen], ["quantities", qty]]) {
      assert.ok(/wallRunFromElement/.test(src), `${name} must call wallRunFromElement`);
      assert.ok(!/measureWallRun\s*\(/.test(src), `${name} must not assemble a measureWallRun input itself`);
      assert.ok(!/\.filter\(\(w\) => w\.id !== el\.id/.test(src) && !/\.filter\(\(w\) => w\.id !== selfId/.test(src),
        `${name} must not build its own peer list`);
    }
  });
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}

console.log(`\n${passed} passed`);
