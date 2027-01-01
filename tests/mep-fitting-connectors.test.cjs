/* A fitting is a node with ports, not a gap in the network.
 *
 * Measured on the served build (1 Jan 2027, production index-hREG7dtv): a duct
 * chain drawn with the app's auto-inserted elbow - two runs, one elbow, the
 * runs trimmed back to make room - reported "4 connectors, 0 relationships"
 * and both runs as disconnected-equipment. The mechanism: deriveRunConnectors
 * returns null for a fitting, and adoption skipped every pair that was not
 * run-to-run, so no edge could ever exist across a fitting. Every real duct or
 * pipe system has fittings, so the stored network was empty by construction.
 *
 * This pins the fix: a fitting derives one port per arm from the same trim
 * geometry the app draws it with, adoption joins run -> fitting -> run, and a
 * run that stops short of the arm is reported as port-not-coincident instead
 * of counting as connected.
 *
 * Run: `node tests/mep-fitting-connectors.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "mfit-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* */ }
execSync(
  `npx tsc src/modules/mep/stored-connectors.ts src/modules/mep/connectors.ts src/modules/mep/connectivity.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict --ignoreDeprecations 5.0`,
  { stdio: "inherit", cwd: root },
);
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const sc = require(find(out, "stored-connectors.js"));
const conn = require(find(out, "connectors.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const near = (a, b, what, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} !== ${b}`);

// A 600 x 400 duct elbow turning 90 degrees with a 0.3 m bend radius. The joint
// sits at the tangent point the app trims the run to: r * tan(turn / 2) = r.
const W = 0.6, H = 0.4;
const R = Math.max(W, H) / 2;
const arm = R;
const elbow = (id, pt, extra = {}) => ({ id, type: "fitting", params: { point: pt, elevation: 3, height: H, thickness: W, fittingKind: "elbow", angleIn: 0, angleOut: Math.PI / 2, parentType: "duct", bendRadius: Math.max(W, H) / 2, ...extra } });
const run = (id, s, e, extra = {}) => ({ id, type: "duct", params: { start: s, end: e, elevation: 3, height: H, thickness: W, ...extra } });

t("an elbow derives one port per arm, at the tangent point", () => {
  const ports = sc.deriveFittingConnectors(elbow("E", [10, 10]));
  assert.strictEqual(ports.length, 2, "elbow has two arms");
  assert.deepStrictEqual(ports.map((p) => p.def.name), ["arm0", "arm1"]);
  // arm0 at angleIn + PI = PI (pointing -x), arm1 at angleOut = PI/2 (pointing +z).
  near(ports[0].worldOrigin[0], 10 - arm, "arm0 x");
  near(ports[0].worldOrigin[2], 10, "arm0 z");
  near(ports[1].worldOrigin[0], 10, "arm1 x");
  near(ports[1].worldOrigin[2], 10 + arm, "arm1 z");
  near(ports[0].worldOrigin[1], 3, "elevation");
  assert.strictEqual(ports[0].def.flowDirection, "inout", "a junction port is bidirectional");
  assert.strictEqual(ports[0].def.domain, "duct");
  assert.strictEqual(ports[0].def.shape, "rectangular");
  assert.deepStrictEqual(ports[0].def.size, [W, H]);
});

t("a tee derives three ports, a cap one", () => {
  const tee = sc.deriveFittingConnectors(elbow("T", [0, 0], { fittingKind: "tee" }));
  assert.strictEqual(tee.length, 3, "tee: two mains and the branch");
  const cap = sc.deriveFittingConnectors(elbow("C", [0, 0], { fittingKind: "cap" }));
  assert.strictEqual(cap.length, 1, "cap: one open end");
});

t("a round fitting derives round ports from the pipe diameter", () => {
  const ports = sc.deriveFittingConnectors(elbow("P", [0, 0], { parentType: "pipe", thickness: 0.1, height: 0.1 }));
  assert.strictEqual(ports[0].def.domain, "pipe");
  assert.strictEqual(ports[0].def.shape, "round");
  near(ports[0].def.size, 0.1, "diameter");
});

t("a run joined to an elbow is adopted, and the chain reads connected", () => {
  // The app trims each run back to the arm length, so the run ends sit exactly
  // on the arm ends: -x arm at 10 - arm, +z arm at 10 + arm.
  const e = elbow("E", [10, 10]);
  const a = run("A", [0, 10], [10 - arm, 10]);
  const b = run("B", [10, 10 + arm], [10, 20]);
  const els = [a, e, b];
  const res = sc.adoptStoredConnections(els, []);
  assert.strictEqual(res.quads.length, 2, "one edge per run: " + JSON.stringify(res.unadopted));
  const edges = res.quads.map((q) => `${q.sourceElementId}:${q.sourceConnector}->${q.targetElementId}:${q.targetConnector}`).sort();
  // The arm index follows the sorted arm angles, so the assertion is on the
  // edge, not on which index a run lands on.
  assert.ok(edges.some((x) => /^A:end->E:arm\d$/.test(x)), "run A joins an arm: " + edges.join(", "));
  assert.ok(edges.some((x) => /^B:start->E:arm\d$/.test(x)), "run B joins an arm: " + edges.join(", "));
  assert.deepStrictEqual(res.unadopted, [], "nothing left unadopted");
});

t("the stored edges leave no disconnected connector in the diagnostics", () => {
  const e = elbow("E", [10, 10]);
  const a = run("A", [0, 10], [10 - arm, 10]);
  const b = run("B", [10, 10 + arm], [10, 20]);
  const els = [a, e, b];
  const res = sc.adoptStoredConnections(els, []);
  const ports = els.flatMap((el) => sc.deriveRunConnectors(el) ?? sc.deriveFittingConnectors(el) ?? []);
  const connections = res.quads.map((q) => ({
    sourceElementId: q.sourceElementId, sourceConnector: q.sourceConnector,
    targetElementId: q.targetElementId, targetConnector: q.targetConnector,
  }));
  const issues = conn.validateMepNetworkTopology(ports, connections);
  const disconnected = issues.filter((i) => i.code === "disconnected-equipment" || i.code === "disconnected-connector");
  assert.deepStrictEqual(disconnected.map((i) => i.message), [], "no disconnected ports");
});

t("a run that stops short of the arm is reported, not joined", () => {
  const e = elbow("E", [10, 10]);
  const short = run("A", [0, 10], [10 - arm - 0.5, 10]); // 0.5 m short of the arm end
  const res = sc.adoptStoredConnections([short, e], []);
  assert.strictEqual(res.quads.length, 0, "no edge for a run that does not reach the joint");
  const why = res.unadopted.find((u) => u.elementAId === "A" || u.elementBId === "A");
  assert.ok(why, "the contact is reported");
  assert.strictEqual(why.reason, "port-not-coincident", "with the reason a user can act on");
});

t("the trim relation is pinned: the port sits at the tangent point", () => {
  // If the app's trimming ever changes, this is the test that fails rather
  // than a network that silently comes apart.
  const ports = sc.deriveFittingConnectors(elbow("E", [0, 0]));
  const dist = Math.hypot(ports[0].worldOrigin[0], ports[0].worldOrigin[2]);
  near(dist, R * Math.tan(Math.PI / 4), "port distance from the fitting centre");
});

t("an elbow the app inserted itself takes its arms from the runs that meet it", () => {
  // The app stores only the corner point for an inserted elbow - no angleIn,
  // no angleOut - so defaulting to 0 and PI/2 put the ports on an axis that
  // had nothing to do with the drawn plan (measured on the served build: the
  // plan is rotated, the runs meet at -45 and +45 degrees, and every joint
  // came back port-not-coincident). The arms now point at the runs.
  const centre = [10, 10];
  const dirs = [-Math.PI / 4, Math.PI / 4];
  const ARM = 0.96;
  const e = { id: "E", type: "fitting", params: { point: centre, elevation: 3, height: 0.4, thickness: 0.6, parentType: "duct" } };
  // Runs collinear with their arms: the run axis and the arm axis agree, which
  // is the geometry the app produces when it trims a joined run.
  const a = { id: "A", type: "duct", params: { start: [centre[0] + Math.cos(dirs[0]) * (ARM + 6), centre[1] + Math.sin(dirs[0]) * (ARM + 6)], end: [centre[0] + Math.cos(dirs[0]) * ARM, centre[1] + Math.sin(dirs[0]) * ARM], elevation: 3, height: 0.4, thickness: 0.6 } };
  const b = { id: "B", type: "duct", params: { start: [centre[0] + Math.cos(dirs[1]) * ARM, centre[1] + Math.sin(dirs[1]) * ARM], end: [centre[0] + Math.cos(dirs[1]) * (ARM + 6), centre[1] + Math.sin(dirs[1]) * (ARM + 6)], elevation: 3, height: 0.4, thickness: 0.6 } };
  const ports = sc.deriveFittingConnectors(e, [a, b]);
  assert.strictEqual(ports.length, 2, "two arms, one per run");
  const angles = ports.map((p) => Math.atan2(p.worldOrigin[2] - centre[1], p.worldOrigin[0] - centre[0])).sort((x, y) => x - y);
  near(angles[0], dirs[0], "first arm points at run A", 1e-6);
  near(angles[1], dirs[1], "second arm points at run B", 1e-6);
  const res = sc.adoptStoredConnections([a, e, b], []);
  assert.strictEqual(res.quads.length, 2, "both runs adopt onto the arms: " + JSON.stringify(res.unadopted));
});

t("the served geometry: an inserted elbow joins both of its runs", () => {
  // The exact element data the deployed app produced on 1 Jan 2027 for a
  // two-click chain (probe .fitparams.mjs): the elbow carries fittingKind
  // elbow, angleIn -45 degrees, angleOut 59.8 degrees and bendRadius 0.9, and
  // the runs are trimmed to 1.168 m from its centre - which is
  // 0.9 * tan(104.8/2), the tangent point, not fittingArmLength (2.16).
  const e = { id: "E", type: "fitting", params: { point: [9.46, -37.57], height: 0.4, thickness: 0.6, elevation: 0, angleIn: -0.7853981633974483, angleOut: 1.0434849645353304, bendRadius: 0.9, parentType: "duct", fittingKind: "elbow" } };
  const a = { id: "A", type: "duct", params: { height: 0.4, thickness: 0.6, elevation: 0, start: [-37.57, 9.46], end: [8.633812479679396, -36.74381247967939] } };
  const b = { id: "B", type: "duct", params: { height: 0.4, thickness: 0.6, elevation: 0, start: [10.047955414490291, -36.560306943651405], end: [38.89, 12.97] } };
  const res = sc.adoptStoredConnections([a, e, b], []);
  assert.strictEqual(res.quads.length, 2, "both runs adopt onto the elbow: " + JSON.stringify(res.unadopted));
  assert.deepStrictEqual(res.unadopted, [], "nothing left over");
  // What the panel will read: 6 ports (2 runs x 2, elbow x 2), 2 edges, and no
  // disconnected port anywhere in the chain.
  const ports = [a, e, b].flatMap((el) => sc.deriveRunConnectors(el) ?? sc.deriveFittingConnectors(el, [a, b]) ?? []);
  assert.strictEqual(ports.length, 6, "six ports: " + ports.length);
  const issues = conn.validateMepNetworkTopology(ports, res.quads);
  const disconnected = issues.filter((i) => /disconnected/.test(i.code));
  assert.deepStrictEqual(disconnected.map((i) => i.message), [], "no disconnected port in the chain");
});

t("a tee at a split host run takes three arms and joins all three", () => {
  // This is the shape a branch makes once the app splits the host run at the
  // branch point: two host halves ending at the tee's centre and the branch
  // running away from it.
  const T = { id: "T", type: "fitting", params: { point: [5, 0], elevation: 3, height: 0.3, thickness: 0.3, fittingKind: "tee", parentType: "duct", angleIn: 0, angleOut: Math.PI / 2 } };
  const west = { id: "W", type: "duct", params: { start: [0, 0], end: [5, 0], elevation: 3, height: 0.3, thickness: 0.3 } };
  const east = { id: "E2", type: "duct", params: { start: [5, 0], end: [10, 0], elevation: 3, height: 0.3, thickness: 0.3 } };
  const branch = { id: "B", type: "duct", params: { start: [5, 0], end: [5, 6], elevation: 3, height: 0.3, thickness: 0.3 } };
  const els = [west, T, east, branch];
  const ports = sc.deriveFittingConnectors(T, els);
  assert.ok(ports.length >= 3, "at least three arms: " + JSON.stringify(ports.map((p) => p.def.name)));
  const res = sc.adoptStoredConnections(els, []);
  assert.strictEqual(res.quads.length, 3, "three runs join the tee: " + JSON.stringify(res.unadopted));
});

t("a coincident joint carries no route spur", () => {
  // Main found every stored edge on the served build carrying
  // [port, port+0.7, port-0.7, port] with two "union" fittings - a stub out and
  // back around a 180 degree turn. Anything consuming connection.route (BOM,
  // clash report, IFC export) would draw that spur at every joint.
  const a = { ownerElementId: "A", def: { name: "end", origin: [0, 0, 0], direction: [1, 0, 0], domain: "duct", shape: "rectangular", size: [0.3, 0.3], flowDirection: "inout", systemClassification: "duct-default" }, worldOrigin: [5, 3, 0], worldDirection: [1, 0, 0], engaged: false, connectedTo: null };
  const b = { ownerElementId: "B", def: { name: "start", origin: [0, 0, 0], direction: [-1, 0, 0], domain: "duct", shape: "rectangular", size: [0.3, 0.3], flowDirection: "inout", systemClassification: "duct-default" }, worldOrigin: [5, 3, 0], worldDirection: [-1, 0, 0], engaged: false, connectedTo: null };
  const preview = conn.previewMepConnection(a, b);
  assert.strictEqual(preview.valid, true, "a coincident pair is a valid joint: " + preview.reasons.join("; "));
  assert.strictEqual(preview.route.length, 2, "route is port to port: " + JSON.stringify(preview.route));
  assert.strictEqual(preview.fittings.length, 0, "no union fittings at a coincident joint");
});

t("a facing joint with a 2 cm arm gap carries no route spur", () => {
  // The served build reads a 0.02 m gap at every tee arm: a fitting's arm port
  // sits just inside the fitting, so the two ports are neither coincident nor
  // far apart. The path finder still left each port along its own direction for
  // a stub and came back, giving route length 4 with two "union" fittings at a
  // 180 degree turn - a spur every consumer of connection.route would draw.
  // Ports that face each other in line are one joint.
  const mk = (name, origin, dir) => ({ ownerElementId: name, def: { name: "arm", origin: [0, 0, 0], direction: dir, domain: "duct", shape: "rectangular", size: [0.3, 0.3], flowDirection: "inout", systemClassification: "duct-default" }, worldOrigin: origin, worldDirection: dir, engaged: false, connectedTo: null });
  const a = mk("A", [2.5, 2.75, 0], [1, 0, 0]);
  const b = mk("T", [2.48, 2.75, 0], [-1, 0, 0]);
  const preview = conn.previewMepConnection(a, b);
  assert.strictEqual(preview.valid, true, "a facing pair is a valid joint: " + preview.reasons.join("; "));
  assert.strictEqual(preview.route.length, 2, "route is port to port: " + JSON.stringify(preview.route));
  assert.strictEqual(preview.fittings.length, 0, "no union fittings at a facing joint");
  assert.ok(Math.abs(preview.distance - 0.02) < 1e-6, "the gap really is 2 cm: " + preview.distance);
});

t("an offset facing pair keeps the routed path", () => {
  // The control for the rule above: the same anti-parallel directions, but the
  // ports sit 0.2 m apart across the axis. That is a real offset joint - a duct
  // cannot be a straight line between them - so the path finder must still
  // produce a routed path rather than a diagonal.
  const mk = (name, origin, dir) => ({ ownerElementId: name, def: { name: "arm", origin: [0, 0, 0], direction: dir, domain: "duct", shape: "rectangular", size: [0.3, 0.3], flowDirection: "inout", systemClassification: "duct-default" }, worldOrigin: origin, worldDirection: dir, engaged: false, connectedTo: null });
  const a = mk("A", [2.5, 2.75, 0], [1, 0, 0]);
  const b = mk("B", [2.48, 2.75, 0.2], [-1, 0, 0]);
  const preview = conn.previewMepConnection(a, b);
  assert.ok(preview.route.length > 2, "an offset pair is routed, not a diagonal: " + JSON.stringify(preview.route));
  const straight = Math.hypot(0.02, 0.2);
  let len = 0;
  for (let i = 1; i < preview.route.length; i++) len += Math.hypot(preview.route[i][0] - preview.route[i - 1][0], preview.route[i][1] - preview.route[i - 1][1], preview.route[i][2] - preview.route[i - 1][2]);
  assert.ok(len > straight + 1e-6, "the routed path is longer than the straight line: " + len + " vs " + straight);
});

t("a fitting with no geometry derives nothing", () => {
  assert.strictEqual(sc.deriveFittingConnectors({ id: "X", type: "fitting", params: {} }), null);
  assert.strictEqual(sc.deriveFittingConnectors(run("A", [0, 0], [1, 0])), null, "a run is not a fitting");
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
