/* CSD coordination — runs in, packed cross-section out, moves back.
 *
 * The packer is tested on its own; this suite covers the model-side half:
 * the section frame, which runs take part, the boundary suggestion, and the
 * plan/elevation deltas that carry a chosen arrangement back onto the runs.
 *
 * Run: `node tests/mep-csd-coordination.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "mcsd-"));
execSync(
  `npx tsc src/modules/mep/csd-coordination.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict --ignoreDeprecations 5.0`,
  { stdio: "inherit" },
);
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const m = require(find(out, "csd-coordination.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const eq = (a, b, msg) => { if (a !== b) throw new Error(`${msg || ""} expected ${b}, got ${a}`); };
const ok = (v, msg) => { if (!v) throw new Error(msg || "expected truthy"); };
const near = (a, b, tol, msg) => { if (Math.abs(a - b) > tol) throw new Error(`${msg || ""} expected ${b} ±${tol}, got ${a}`); };

// Three parallel runs along +x at the same elevation, side by side in plan.
const run = (id, type, z, w, h, opts = {}) => ({
  id, label: id, type, system: opts.system ?? type,
  width: w, height: h,
  start: [0, z], end: [opts.len ?? 12, z],
  elevation: opts.elevation ?? 3.0,
});
const trio = () => [
  run("duct-1", "duct", 0.0, 0.6, 0.4),
  run("pipe-1", "pipe", 0.5, 0.15, 0.15),
  run("tray-1", "cable-tray", 1.0, 0.3, 0.1),
];

t("boundary suggestion fits one row: widths + gaps + 2 × edge", () => {
  const b = m.suggestBoundary(trio(), 0.05, 0.05);
  near(b.width, 1.25, 1e-6, "width");
  near(b.height, 0.5, 1e-6, "height");
});

t("frame comes from the longest run, lateral axis is left of it", () => {
  const c = m.buildCsdCoordination(trio());
  ok(c.frame, "frame");
  eq(c.frame.axis[0], 1, "axis.x"); eq(c.frame.axis[1], 0, "axis.z");
  eq(c.frame.lateral[0], 0, "lateral.x"); eq(c.frame.lateral[1], 1, "lateral.z");
  eq(c.packed.length, 3, "packed runs");
  eq(c.skipped.length, 0, "skipped runs");
  ok(c.result.status === "solved" || c.result.status === "partial", "solver status " + c.result.status);
  ok(c.result.candidates.length >= 1, "at least one candidate");
  const cand = c.result.candidates[0];
  for (const p of cand.placements) {
    ok(p.x >= 0.05 - 1e-6 && p.x + p.width <= c.boundary.width - 0.05 + 1e-6, p.id + " sits inside the section laterally");
    ok(p.y >= 0.05 - 1e-6 && p.y + p.height <= c.boundary.height - 0.05 + 1e-6, p.id + " sits inside the section vertically");
  }
});

t("a run at an angle to the section axis is reported, never packed", () => {
  const runs = trio();
  runs.push({ id: "duct-branch", label: "duct-branch", type: "duct", system: "duct",
    width: 0.4, height: 0.4, start: [6, 0], end: [6, 6], elevation: 3.0 });
  const c = m.buildCsdCoordination(runs);
  eq(c.packed.length, 3, "packed runs");
  eq(c.skipped.length, 1, "skipped runs");
  eq(c.skipped[0].id, "duct-branch", "skipped id");
  ok(/angle/.test(c.skipped[0].reason), "reason names the angle: " + c.skipped[0].reason);
});

t("a run without a usable size is skipped with a reason", () => {
  const runs = trio();
  runs.push(run("duct-2", "duct", 2.0, 0, 0.4));
  const c = m.buildCsdCoordination(runs);
  eq(c.packed.length, 3, "packed runs");
  eq(c.skipped.length, 1, "skipped runs");
  ok(/size/.test(c.skipped[0].reason), "reason names the size: " + c.skipped[0].reason);
});

t("moves land every run in the packed arrangement, clearances held", () => {
  const runs = trio();
  const c = m.buildCsdCoordination(runs, { boundary: { width: 0.7, height: 1.4 }, clearance: 0.05, edgeClearance: 0.05 });
  ok(c.result.status === "solved" || c.result.status === "partial", "status " + c.result.status);
  const moves = m.movesForCandidate(c, 0);
  eq(moves.length, 3, "one move per packed run");
  // apply the moves the way the panel does: shift plan points, add dy
  const moved = runs.map((r) => {
    const mv = moves.find((x) => x.id === r.id);
    return {
      ...r,
      start: [r.start[0] + mv.dx, r.start[1] + mv.dz],
      end: [r.end[0] + mv.dx, r.end[1] + mv.dz],
      elevation: r.elevation + mv.dy,
    };
  });
  ok(moves.some((mv) => Math.abs(mv.dy) > 0.01), "a 0.7 m wide section forces a stack (dy applied)");
  // lateral (z) and elevation pairs must keep 5 cm apart
  for (let i = 0; i < moved.length; i++) {
    for (let j = i + 1; j < moved.length; j++) {
      const a = moved[i], b = moved[j];
      const aLeft = a.start[1] - a.width / 2, aRight = aLeft + a.width;
      const bLeft = b.start[1] - b.width / 2, bRight = bLeft + b.width;
      const aBot = a.elevation, aTop = a.elevation + a.height;
      const bBot = b.elevation, bTop = b.elevation + b.height;
      const separated = aRight + 0.05 <= bLeft + 1e-6 || bRight + 0.05 <= aLeft + 1e-6 ||
        aTop + 0.05 <= bBot + 1e-6 || bTop + 0.05 <= aBot + 1e-6;
      ok(separated, `${a.id} and ${b.id} keep 5 cm clearance`);
    }
  }
});

t("every move keeps the run's plan axis — coordination never rotates a run", () => {
  const runs = trio();
  const c = m.buildCsdCoordination(runs, { clearance: 0.05, edgeClearance: 0.05 });
  const moves = m.movesForCandidate(c, 0);
  ok(moves.every((mv) => mv.dx === 0), "no x component for a lateral shift along +z");
  ok(moves.some((mv) => Math.abs(mv.dz) > 0.01 || Math.abs(mv.dy) > 0.01), "the arrangement moves at least one run");
});

t("moves are noops once the runs already sit in the arrangement", () => {
  const runs = trio();
  const first = m.buildCsdCoordination(runs, { clearance: 0.05, edgeClearance: 0.05 });
  const moves = m.movesForCandidate(first, 0);
  const moved = runs.map((r) => {
    const mv = moves.find((x) => x.id === r.id);
    return { ...r, start: [r.start[0] + mv.dx, r.start[1] + mv.dz], end: [r.end[0] + mv.dx, r.end[1] + mv.dz], elevation: r.elevation + mv.dy };
  });
  const second = m.buildCsdCoordination(moved, { clearance: 0.05, edgeClearance: 0.05 });
  ok(m.movesAreNoops(m.movesForCandidate(second, 0), 0.06), "second pass asks for no movement");
});

t("empty input and zero-size input report instead of throwing", () => {
  const none = m.buildCsdCoordination([]);
  eq(none.frame, null, "no frame");
  ok(none.diagnostics.length >= 1, "diagnostic");
  const zero = m.buildCsdCoordination([run("d", "duct", 0, 0, 0)]);
  eq(zero.frame, null, "no frame for a sizeless run");
  eq(zero.skipped.length, 1, "skipped");
});

t("a reversed run still shares the frame (direction does not split a corridor)", () => {
  const runs = trio();
  runs.push({ id: "duct-rev", label: "duct-rev", type: "duct", system: "duct",
    width: 0.4, height: 0.3, start: [12, 2.0], end: [0, 2.0], elevation: 3.2 });
  const c = m.buildCsdCoordination(runs);
  eq(c.skipped.length, 0, "no skips");
  eq(c.packed.length, 4, "all four packed");
});

// A coordinated section must stay put. The boundary is derived from the runs, so
// the solver always placed them one edge clearance above and to the right of it:
// a second Pack + Apply on an already-coordinated section walked both runs 0.05 m
// up and 0.05 m across, then 0.05 again, with nothing saying the section was
// settled.
const pair = (za, zb, elevation = 2.8) => ([
  { id: "a", label: "a", type: "duct", system: "supply-air", width: 0.35, height: 0.35,
    start: [0, za], end: [12, za], elevation },
  { id: "b", label: "b", type: "duct", system: "return-air", width: 0.4, height: 0.4,
    start: [0, zb], end: [12, zb], elevation },
]);

t("a section already at its clearance is reported settled, not packed again", () => {
  // lateral 0.05 and 0.625: faces 0.225 and 0.425 -> exactly the 0.200 m clearance
  const c = m.buildCsdCoordination(pair(0.05, 0.625), { clearance: 0.2, edgeClearance: 0.05 });
  eq(c.result.candidates.length, 1, "one candidate");
  eq(c.result.candidates[0].id, "current-arrangement", "the current arrangement is the answer");
  ok(c.diagnostics.some((d) => /already coordinated/i.test(d)), "says it is settled");
  const moves = m.movesForCandidate(c);
  eq(moves.length, 2, "both runs are in the table");
  for (const mv of moves) {
    near(mv.dx, 0, 1e-9, "no lateral move for " + mv.id);
    near(mv.dy, 0, 1e-9, "no elevation move for " + mv.id);
  }
});

t("a section tighter than its clearance is still packed", () => {
  const c = m.buildCsdCoordination(pair(0, 0.5), { clearance: 0.2, edgeClearance: 0.05 });
  ok(!c.diagnostics.some((d) => /already coordinated/i.test(d)), "not settled");
  const moves = m.movesForCandidate(c);
  ok(moves.some((mv) => Math.abs(mv.dx) > 1e-6 || Math.abs(mv.dy) > 1e-6), "proposes a real move");
});

t("a settled section stays settled after its own moves are applied", () => {
  const first = m.buildCsdCoordination(pair(0, 0.5), { clearance: 0.2, edgeClearance: 0.05 });
  const applied = pair(0, 0.5).map((r) => {
    const mv = m.movesForCandidate(first).find((x) => x.id === r.id);
    const dz = mv ? mv.dz : 0, dy = mv ? mv.dy : 0;
    return { ...r, start: [r.start[0], r.start[1] + dz], end: [r.end[0], r.end[1] + dz], elevation: r.elevation + dy };
  });
  const second = m.buildCsdCoordination(applied, { clearance: 0.2, edgeClearance: 0.05 });
  ok(second.diagnostics.some((d) => /already coordinated/i.test(d)), "second pack is a no-op");
  for (const mv of m.movesForCandidate(second)) {
    near(mv.dx, 0, 1e-6, "no drift across for " + mv.id);
    near(mv.dy, 0, 1e-6, "no drift up for " + mv.id);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
