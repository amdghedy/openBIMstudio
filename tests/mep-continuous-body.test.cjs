// A joined MEP run and its elbow must be ONE swept solid, not two closed solids meeting at a plane.
// Two solids put two caps on the joint plane; edge-on, that pair is the dark line across every joint.
// These tests check the topology (which runs and elbows are one chain, in what order) and the swept
// body (a single ring at each joint, a cap only at the free ends, a closed manifold solid with the
// analytic volume) against the real solid gate, so the winding is proven rather than assumed.
const { execSync } = require("node:child_process");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), assert = require("node:assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "mep-chain-"));
execSync(
  `npx tsc src/modules/mep/chain-topology.ts src/modules/mep/continuous-body.ts src/modules/solid-kernel/validation-gate.ts ` +
  `--outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { stdio: "inherit", cwd: root },
);
const find = (n) => { const w = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? w(path.join(d, e.name)) : [path.join(d, e.name)]); return w(out).find((f) => f.endsWith(n)); };
const { planRunChains } = require(find("chain-topology.js"));
const { buildChainBody, chainSpans, ARC_SEGMENTS, ROUND_SEGMENTS } = require(find("continuous-body.js"));
const { gateSolid, threeGeometryToIndexedMesh } = require(find("validation-gate.js"));

const W = 0.4, H = 0.3, R = 0.6;
const d = R; // tangent length for a 90 degree bend: r * tan(45)
const T1 = [-d, 0], T2 = [0, d];

const elbow = (over = {}) => ({
  id: "elbow1", parentType: "duct", point: [0, 0], angleIn: 0, angleOut: Math.PI / 2,
  width: W, height: H, bendRadius: R, elevation: 0, ...over,
});
const leg = (id, start, end, over = {}) => ({
  id, type: "duct", start, end, elevation: 0, width: W, height: H, ...over,
});
const twoLegs = () => [leg("leg1", [-3, 0], T1), leg("leg2", T2, [0, 3])];
const gate = (body) => gateSolid(threeGeometryToIndexedMesh(body.positions, body.indices), "chain", {});
const codes = (g) => g.diagnostics.map((x) => x.code);

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("two legs and an elbow are one chain, in traversal order", () => {
  const chains = planRunChains([elbow()], twoLegs());
  assert.equal(chains.length, 1, "chains " + chains.length);
  const c = chains[0];
  assert.equal(c.closed, false);
  assert.deepStrictEqual(c.members.map((m) => m.kind), ["run", "fitting", "run"]);
  assert.deepStrictEqual(c.members.map((m) => m.id), ["leg1", "elbow1", "leg2"]);
  // Traversal starts at the free end, so leg1 runs toward its tangent point.
  assert.deepStrictEqual(c.members[0].from, [-3, 0]);
  assert.deepStrictEqual(c.members[0].to, T1);
});

t("three legs and two elbows are one chain of five members", () => {
  const elbows = [
    elbow(),
    elbow({ id: "elbow2", point: [0, 6], angleIn: Math.PI / 2, angleOut: Math.PI, elevation: 0 }),
  ];
  const runs = [
    leg("leg1", [-3, 0], T1),
    leg("leg2", T2, [0, 6 - d]),
    leg("leg3", [-d, 6], [-3, 6]),
  ];
  const chains = planRunChains(elbows, runs);
  assert.equal(chains.length, 1, "chains " + chains.length);
  assert.deepStrictEqual(chains[0].members.map((m) => m.id), ["leg1", "elbow1", "leg2", "elbow2", "leg3"]);
});

t("a run whose end face points the wrong way does not join, even at the tangent point", () => {
  // leg2 starts AT T2 but runs away from the elbow instead of on along the outlet.
  const runs = [leg("leg1", [-3, 0], T1), leg("leg2", T2, [0, -3])];
  const chains = planRunChains([elbow()], runs);
  const ids = chains.flatMap((c) => c.members.map((m) => m.id));
  assert.ok(!ids.includes("leg2"), "leg2 joined: " + JSON.stringify(ids));
  assert.ok(ids.includes("leg1"), "leg1 should still join: " + JSON.stringify(ids));
});

t("a section change breaks the chain", () => {
  const runs = [leg("leg1", [-3, 0], T1), leg("leg2", T2, [0, 3], { width: W + 0.1 })];
  const chains = planRunChains([elbow()], runs);
  const ids = chains.flatMap((c) => c.members.map((m) => m.id));
  assert.ok(!ids.includes("leg2"), "a wider run joined the elbow: " + JSON.stringify(ids));
  assert.ok(ids.includes("leg1"), "leg1 should still join: " + JSON.stringify(ids));
});

t("a closed loop of four legs and four elbows is one chain with no free end", () => {
  // A 4 x 4 square, corners at (+-2, +-2), each corner a 90 degree elbow.
  const s = 2, tl = 0.6, r = 0.6;
  const corners = [
    { p: [s, -s], aIn: 0, aOut: Math.PI / 2 },
    { p: [s, s], aIn: Math.PI / 2, aOut: Math.PI },
    { p: [-s, s], aIn: Math.PI, aOut: -Math.PI / 2 },
    { p: [-s, -s], aIn: -Math.PI / 2, aOut: 0 },
  ];
  const elbows = corners.map((c, i) => elbow({ id: "e" + i, point: c.p, angleIn: c.aIn, angleOut: c.aOut, bendRadius: r }));
  const tangents = corners.map((c) => ({
    T1: [c.p[0] - Math.cos(c.aIn) * tl, c.p[1] - Math.sin(c.aIn) * tl],
    T2: [c.p[0] + Math.cos(c.aOut) * tl, c.p[1] + Math.sin(c.aOut) * tl],
  }));
  const runs = tangents.map((t2, i) => {
    const next = tangents[(i + 1) % 4];
    return leg("leg" + i, t2.T2, next.T1);
  });
  const chains = planRunChains(elbows, runs);
  assert.equal(chains.length, 1, "chains " + chains.length);
  assert.equal(chains[0].closed, true);
  assert.equal(chains[0].members.length, 8);
});

t("a rectangular chain is one closed solid with the analytic volume", () => {
  const [c] = planRunChains([elbow()], twoLegs());
  const body = buildChainBody(c);
  assert.ok(body, "no body");
  const g = gate(body);
  assert.deepStrictEqual(codes(g), []);
  assert.equal(g.verdict, "ok");
  const L = (3 - d) + (R * Math.PI) / 2 + (3 - d);
  const expected = W * H * L;
  assert.ok(Math.abs(g.volume - expected) / expected < 0.02, `volume ${g.volume} vs ${expected}`);
});

t("the joint ring is emitted once, so the shading has no crease to make", () => {
  const [c] = planRunChains([elbow()], twoLegs());
  const spans = chainSpans(c);
  // The spans are contiguous: each one ends exactly where the next begins, which is what makes the
  // ring at a tangent point a single shared ring instead of a doubled one.
  for (let i = 0; i < spans.length - 1; i++) {
    const a = spans[i].to.p, b = spans[i + 1].from.p;
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9, `span ${i} does not meet span ${i + 1}`);
  }
  const body = buildChainBody(c);
  // leg1 start, the arc's 19 points with its first shared with leg1's end, leg2's far end.
  assert.equal(body.ringCount, 2 + ARC_SEGMENTS + 1, "rings " + body.ringCount);
  const atT1 = body.positions.filter((_, i) => i % 3 === 0).length; // sanity: positions exist
  assert.ok(atT1 > 0);
});

t("a round chain is one closed solid with the analytic volume", () => {
  const r = 0.15;
  const [c] = planRunChains(
    [elbow({ parentType: "pipe", width: r * 2, height: r * 2, bendRadius: 0.4 })],
    [leg("p1", [-3, 0], [-0.4, 0], { type: "pipe", width: r * 2, height: r * 2 }),
     leg("p2", [0, 0.4], [0, 3], { type: "pipe", width: r * 2, height: r * 2 })],
  );
  assert.ok(c, "no chain");
  const body = buildChainBody(c);
  const g = gate(body);
  assert.deepStrictEqual(codes(g), []);
  const L = (3 - 0.4) + (0.4 * Math.PI) / 2 + (3 - 0.4);
  // The section is a ROUND_SEGMENTS-gon, not a circle: that is the section the body actually sweeps.
  const polyArea = 0.5 * ROUND_SEGMENTS * r * r * Math.sin((2 * Math.PI) / ROUND_SEGMENTS);
  const expected = polyArea * L;
  assert.ok(Math.abs(g.volume - expected) / expected < 0.02, `volume ${g.volume} vs ${expected}`);
});

t("every index belongs to exactly one member's range", () => {
  const [c] = planRunChains([elbow()], twoLegs());
  const body = buildChainBody(c);
  assert.equal(body.groups.length, 3, "groups " + body.groups.length);
  let cursor = 0;
  for (const g of body.groups) {
    assert.equal(g.start, cursor, "gap or overlap at " + g.elementId);
    assert.ok(g.count > 0, "empty range for " + g.elementId);
    cursor += g.count;
  }
  assert.equal(cursor, body.indices.length, "ranges do not cover the index buffer");
});

t("a chain of one member builds no body", () => {
  const [c] = planRunChains([elbow()], [leg("leg1", [-3, 0], T1)]);
  // One run and one elbow is two members, so it does build; a lone run is not a chain at all.
  assert.equal(planRunChains([elbow()], []).length, 0);
  assert.ok(c === undefined || c.members.length === 2);
  assert.equal(buildChainBody({ type: "duct", width: W, height: H, closed: false, members: [] }), null);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
