/**
 * Door/window plan-variant unit tests (R7 — Revit floor plan parity).
 * Pure geometry from src/modules/drawings/plan-openings.ts: compile the
 * module with tsc and require it (house test pattern, as plan-poche).
 *
 * Frame used throughout: wall along +X, hinge jamb at (1, 0), wall
 * direction u = (1, 0), normal n = (0, 1), half-thickness t2 = 0.1.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "plan-openings-r7-"));
execSync(
  `npx tsc src/modules/drawings/plan-openings.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { stdio: "inherit" },
);
const m = require(findEmitted(out, "plan-openings.js"));

// tsc mirrors the src/ layout into the out dir (plan-types pulls the
// import graph), so the emitted file sits at
// <out>/modules/drawings/plan-openings.js — locate it by name.
function findEmitted(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      try { return findEmitted(p, name); } catch { /* keep searching */ }
    } else if (e.name === name) {
      return p;
    }
  }
  throw new Error(`emitted ${name} not found under ${dir}`);
}

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const nearPt = (s, x1, z1, x2, z2) => { near(s.x1, x1); near(s.z1, z1); near(s.x2, x2); near(s.z2, z2); };

const FRAME = { hingeX: 1, hingeZ: 0, ux: 1, uz: 0, nx: 0, nz: 1, t2: 0.1 };
function sink() {
  const segments = [];
  const arcs = [];
  return { segments, arcs, s: { push: (seg) => segments.push(seg), arcs } };
}

// ── Doors ────────────────────────────────────────────────────────────────
t("door swing (default): one arc + one leaf, kind cut", () => {
  const { segments, arcs, s } = sink();
  m.emitDoorSymbol(FRAME, 0.9, "swing", "cut", "d1", s);
  assert.strictEqual(arcs.length, 1);
  assert.strictEqual(segments.length, 1);
  near(arcs[0].r, 0.9); near(arcs[0].cx, 1); near(arcs[0].cz, 0);
  near(arcs[0].start, Math.PI / 2); near(arcs[0].end, 0);
  assert.strictEqual(arcs[0].kind, "door-swing");
  assert.strictEqual(arcs[0].lineKind, "cut");
  assert.strictEqual(arcs[0].source, "d1");
  nearPt(segments[0], 1, 0, 1, 0.9);
  assert.strictEqual(segments[0].kind, "cut");
});

t("door swing: unknown panel falls back to single leaf", () => {
  const { segments, arcs, s } = sink();
  m.emitDoorSymbol(FRAME, 0.9, "revolving", "cut", "d1", s);
  assert.strictEqual(arcs.length, 1);
  assert.strictEqual(segments.length, 1);
});

t("door swing: undefined panel falls back to single leaf", () => {
  const { segments, arcs, s } = sink();
  m.emitDoorSymbol(FRAME, 0.9, undefined, "cut", "d1", s);
  assert.strictEqual(arcs.length, 1);
  assert.strictEqual(segments.length, 1);
});

t("door double: two leaves + two arcs, each half width", () => {
  const { segments, arcs, s } = sink();
  m.emitDoorSymbol(FRAME, 1.8, "double", "cut", "d1", s);
  assert.strictEqual(arcs.length, 2);
  assert.strictEqual(segments.length, 2);
  // Left leaf hinges at the start jamb, swings toward the far jamb.
  near(arcs[0].r, 0.9); near(arcs[0].cx, 1); near(arcs[0].end, 0);
  nearPt(segments[0], 1, 0, 1, 0.9);
  // Right leaf hinges at the far jamb, swings back toward the start jamb.
  // End is +π (normalised from atan2's −π) so the sweep is the short 90°.
  near(arcs[1].r, 0.9); near(arcs[1].cx, 2.8); near(arcs[1].end, Math.PI);
  assert.ok(Math.abs(arcs[1].end - arcs[1].start) < Math.PI + 1e-9, "sweep must be a quarter circle, not 270°");
  nearPt(segments[1], 2.8, 0, 2.8, 0.9);
});

t("door swing: arc sweep stays a quarter circle for a reversed wall", () => {
  // Wall pointing −X (hinge at (1,0), u = (−1,0), n = (0,−1)): the raw
  // atan2 end angle is +π, which without normalisation would sweep 270°.
  const rev = { hingeX: 1, hingeZ: 0, ux: -1, uz: 0, nx: 0, nz: -1, t2: 0.1 };
  const { segments, arcs, s } = sink();
  m.emitDoorSymbol(rev, 0.9, "swing", "cut", "d1", s);
  assert.strictEqual(arcs.length, 1);
  assert.ok(Math.abs(arcs[0].end - arcs[0].start) < Math.PI + 1e-9, "sweep must be a quarter circle");
  near(Math.abs(arcs[0].end - arcs[0].start), Math.PI / 2);
  assert.strictEqual(segments.length, 1);
});

t("door sliding: two offset half-panels + jamb ticks, no arc", () => {
  const { segments, arcs, s } = sink();
  m.emitDoorSymbol(FRAME, 1.8, "sliding", "cut", "d1", s);
  assert.strictEqual(arcs.length, 0);
  assert.strictEqual(segments.length, 4);
  // Panel 1: start → mid at +0.05 normal; panel 2: mid → end at −0.05.
  nearPt(segments[0], 1, 0.05, 1.9, 0.05);
  nearPt(segments[1], 1.9, -0.05, 2.8, -0.05);
  // Jamb ticks span the wall thickness at both ends.
  nearPt(segments[2], 1, -0.1, 1, 0.1);
  nearPt(segments[3], 2.8, -0.1, 2.8, 0.1);
});

t("door folding: four zigzag panels across the opening", () => {
  const { segments, arcs, s } = sink();
  m.emitDoorSymbol(FRAME, 1.6, "folding", "cut", "d1", s);
  assert.strictEqual(arcs.length, 0);
  assert.strictEqual(segments.length, 4);
  // Zigzag alternates across the wall thickness: +0.06, −0.06, +0.06, −0.06.
  nearPt(segments[0], 1, 0.06, 1.4, -0.06);
  nearPt(segments[1], 1.4, -0.06, 1.8, 0.06);
  nearPt(segments[2], 1.8, 0.06, 2.2, -0.06);
  nearPt(segments[3], 2.2, -0.06, 2.6, 0.06);
});

t("door pocket: panel slid into the pocket + slot lines", () => {
  const { segments, arcs, s } = sink();
  m.emitDoorSymbol(FRAME, 1.6, "pocket", "cut", "d1", s);
  assert.strictEqual(arcs.length, 0);
  assert.strictEqual(segments.length, 3);
  // Panel spans −w/4 .. +3w/4 from the hinge jamb (a quarter in the wall).
  nearPt(segments[0], 0.6, 0, 2.2, 0);
  // Slot lines run from the hinge jamb into the wall, offset ±0.04.
  nearPt(segments[1], 1, 0.04, 0.2, 0.04);
  nearPt(segments[2], 1, -0.04, 0.2, -0.04);
});

t("door overhead: leaf and arc carry the overhead kind, not cut", () => {
  const { segments, arcs, s } = sink();
  m.emitDoorSymbol(FRAME, 0.9, "swing", "overhead", "d1", s);
  assert.strictEqual(segments[0].kind, "overhead");
  assert.strictEqual(arcs[0].lineKind, "overhead");
});

t("door degenerate width emits nothing", () => {
  const { segments, arcs, s } = sink();
  m.emitDoorSymbol(FRAME, 0.01, "double", "cut", "d1", s);
  assert.strictEqual(segments.length, 0);
  assert.strictEqual(arcs.length, 0);
});

// ── Windows ──────────────────────────────────────────────────────────────
t("window fixed: two jambs + glass centre line", () => {
  const { segments, arcs, s } = sink();
  m.emitWindowSymbol(FRAME, 1.2, "fixed", false, "cut", "w1", s);
  assert.strictEqual(arcs.length, 0);
  assert.strictEqual(segments.length, 3);
  nearPt(segments[0], 1, 0.1, 1, -0.1);
  nearPt(segments[1], 2.2, 0.1, 2.2, -0.1);
  nearPt(segments[2], 1, 0, 2.2, 0);
  assert.ok(segments.every((g) => g.kind === "cut" && g.source === "w1"));
});

t("window undefined panel draws as fixed (glass line, no arc)", () => {
  const { segments, arcs, s } = sink();
  m.emitWindowSymbol(FRAME, 1.2, undefined, false, "cut", "w1", s);
  assert.strictEqual(segments.length, 3);
  assert.strictEqual(arcs.length, 0);
});

t("window double: centre mullion tick across the thickness", () => {
  const { segments, arcs, s } = sink();
  m.emitWindowSymbol(FRAME, 1.2, "double", false, "cut", "w1", s);
  assert.strictEqual(segments.length, 4);
  nearPt(segments[3], 1.6, 0.1, 1.6, -0.1);
});

t("window transom (mullion=true): centre tick, drawn once", () => {
  const { segments, arcs, s } = sink();
  m.emitWindowSymbol(FRAME, 1.2, "fixed", true, "cut", "w1", s);
  assert.strictEqual(segments.length, 4);
  nearPt(segments[3], 1.6, 0.1, 1.6, -0.1);
  const both = sink();
  m.emitWindowSymbol(FRAME, 1.2, "double", true, "cut", "w1", both.s);
  assert.strictEqual(both.segments.length, 4, "double + transom must not double-draw the tick");
});

t("window sliding: two offset glass lines, no centre glass line", () => {
  const { segments, arcs, s } = sink();
  m.emitWindowSymbol(FRAME, 1.2, "sliding", false, "cut", "w1", s);
  assert.strictEqual(segments.length, 4);
  nearPt(segments[2], 1, 0.05, 1.6, 0.05);
  nearPt(segments[3], 1.6, -0.05, 2.2, -0.05);
});

t("window casement: glass line + sash leaf + swing arc", () => {
  const { segments, arcs, s } = sink();
  m.emitWindowSymbol(FRAME, 1.2, "casement", false, "cut", "w1", s);
  assert.strictEqual(arcs.length, 1);
  assert.strictEqual(segments.length, 4);
  near(arcs[0].r, 1.2);
  assert.strictEqual(arcs[0].kind, "door-swing");
  nearPt(segments[3], 1, 0, 1, 1.2);
});

t("window awning: glass line only, like fixed", () => {
  const { segments, arcs, s } = sink();
  m.emitWindowSymbol(FRAME, 1.2, "awning", false, "cut", "w1", s);
  assert.strictEqual(segments.length, 3);
  assert.strictEqual(arcs.length, 0);
});

// ── Sill-height-aware line kind ──────────────────────────────────────────
t("windowLineKind: sill below cut → host kind", () => {
  assert.strictEqual(m.windowLineKind(0, 0.9, 1.4, 1.2, -0.5, "cut"), "cut");
  assert.strictEqual(m.windowLineKind(0, undefined, 1.4, 1.2, -0.5, "cut"), "cut");
});

t("windowLineKind: high sill above cut → overhead", () => {
  assert.strictEqual(m.windowLineKind(0, 1.5, 1.4, 1.2, -0.5, "cut"), "overhead");
  assert.strictEqual(m.windowLineKind(3, 0.9, 1.4, 4.2, 2.5, "cut"), "cut", "sill 3.9 < cut 4.2 stays cut");
  assert.strictEqual(m.windowLineKind(3, 1.5, 1.4, 4.2, 2.5, "cut"), "overhead", "sill 4.5 > cut 4.2 goes overhead");
});

t("windowLineKind: window entirely below the band → below", () => {
  assert.strictEqual(m.windowLineKind(0, 0, 0.4, 1.2, 0.5, "cut"), "below");
});

t("windowLineKind: host overhead wins when the window is in range", () => {
  assert.strictEqual(m.windowLineKind(0, 0.9, 1.4, 1.2, -0.5, "overhead"), "overhead");
});

// ── Unhosted anchor ──────────────────────────────────────────────────────
t("standaloneOpeningAnchor: point + rotation in degrees", () => {
  const a = m.standaloneOpeningAnchor({ point: [3, 4], rotation: 90 });
  assert.ok(a);
  near(a.cx, 3); near(a.cz, 4); near(a.angle, Math.PI / 2);
});

t("standaloneOpeningAnchor: point without rotation faces +X", () => {
  const a = m.standaloneOpeningAnchor({ point: [3, 4] });
  assert.ok(a);
  near(a.angle, 0);
});

t("standaloneOpeningAnchor: start/end → midpoint + direction", () => {
  const a = m.standaloneOpeningAnchor({ start: [0, 0], end: [0, 4] });
  assert.ok(a);
  near(a.cx, 0); near(a.cz, 2); near(a.angle, Math.PI / 2);
});

t("standaloneOpeningAnchor: legacy x/z prefers hostAngle radians", () => {
  const a = m.standaloneOpeningAnchor({ x: 5, z: 6, hostAngle: 1.5708, rotation: 90 });
  assert.ok(a);
  near(a.cx, 5); near(a.cz, 6); near(a.angle, 1.5708, 1e-4);
});

t("standaloneOpeningAnchor: no position → null", () => {
  assert.strictEqual(m.standaloneOpeningAnchor({ width: 0.9 }), null);
  assert.strictEqual(m.standaloneOpeningAnchor({}), null);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
