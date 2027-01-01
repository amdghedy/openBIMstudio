/* Stored connector semantics for plain MEP runs (stored-connectors.ts +
 * system-tree.ts with stored connections + model-lifecycle.ts).
 *
 * Proves: run ports are derived from geometry (bidirectional); coincident
 * ports are adopted into stored port-to-port edges; a run end on another
 * run's body gets NO edge and is reported unadopted (and is NOT connected
 * in the tree); stored edges survive a JSON save/reload round-trip through
 * the lifecycle snapshot (the exact shape projects.ts persists as
 * mepLifecycle); a named system keeps its identity across a model edit;
 * a mixed-system cluster is an error through the stored-edge path; and
 * legacy callers without a connection list keep pure-geometry behaviour.
 *
 * Run: `node tests/mep-stored-connectors.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "msc-"));
execSync(
  `npx tsc src/modules/mep/stored-connectors.ts src/modules/mep/system-tree.ts src/modules/mep/model-lifecycle.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict --ignoreDeprecations 5.0`,
  { stdio: "inherit" },
);
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const sc = require(find(out, "stored-connectors.js"));
const st = require(find(out, "system-tree.js"));
const { MepModelLifecycle } = require(find(out, "model-lifecycle.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const run = (id, type, s, e, extra = {}) => ({ id, type, params: { start: s, end: e, elevation: 3, height: 0.3, thickness: 0.3, ...extra } });
const fit = (id, pt, kind, aIn, aOut, extra = {}) => ({ id, type: "fitting", params: { point: pt, elevation: 3, height: 0.3, thickness: 0.3, fittingKind: kind, angleIn: aIn, angleOut: aOut, parentType: "duct", bendRadius: 0.45, ...extra } });

/** All derived run ports for a set of elements, keyed by element id. */
function deriveAll(elements) {
  const out = [];
  for (const e of elements) {
    const ports = sc.deriveRunConnectors(e);
    if (ports) out.push(...ports);
  }
  return out;
}

// ── deriveRunConnectors ──────────────────────────────────────────────────

t("duct run derives two bidirectional rectangular ports at its ends", () => {
  const ports = sc.deriveRunConnectors(run("A", "duct", [0, 0], [5, 0], { width: 0.4, height: 0.3 }));
  assert.strictEqual(ports.length, 2);
  assert.deepStrictEqual(ports.map((p) => p.def.name), ["start", "end"]);
  assert.strictEqual(ports[0].def.domain, "duct");
  assert.strictEqual(ports[0].def.shape, "rectangular");
  assert.deepStrictEqual(ports[0].def.size, [0.4, 0.3]);
  assert.deepStrictEqual(ports[0].worldOrigin, [0, 3, 0]);
  assert.deepStrictEqual(ports[1].worldOrigin, [5, 3, 0]);
  // Bidirectional: draw order is not flow direction.
  assert.strictEqual(ports[0].def.flowDirection, "inout");
  assert.strictEqual(ports[1].def.flowDirection, "inout");
  // Directions point out of the run at each end.
  assert.ok(ports[0].worldDirection[0] < 0 && ports[1].worldDirection[0] > 0);
});

t("pipe run derives round ports sized from thickness; classification override is honoured", () => {
  const el = run("P", "pipe", [0, 0], [5, 0], { thickness: 0.05 });
  el.properties = { systemClassification: "chilled-water" };
  const ports = sc.deriveRunConnectors(el);
  assert.strictEqual(ports[0].def.domain, "pipe");
  assert.strictEqual(ports[0].def.shape, "round");
  assert.strictEqual(ports[0].def.size, 0.05);
  assert.strictEqual(ports[0].def.systemClassification, "chilled-water");
});

t("deriveRunConnectors returns null for fittings, degenerate and missing geometry", () => {
  assert.strictEqual(sc.deriveRunConnectors(fit("E", [5, 0], "elbow", 0, Math.PI / 2)), null);
  assert.strictEqual(sc.deriveRunConnectors(run("Z", "duct", [1, 1], [1, 1])), null);
  const missing = run("M", "duct", [0, 0], [5, 0]);
  delete missing.params.end;
  assert.strictEqual(sc.deriveRunConnectors(missing), null);
});

// ── Adoption ─────────────────────────────────────────────────────────────

t("two ducts joined end-to-end adopt one stored edge (end to start)", () => {
  const A = run("A", "duct", [0, 0], [5, 0]);
  const B = run("B", "duct", [5, 0], [10, 0]);
  const { quads, unadopted } = sc.adoptStoredConnections([A, B], []);
  assert.strictEqual(unadopted.length, 0);
  assert.strictEqual(quads.length, 1);
  assert.deepStrictEqual(quads[0], {
    sourceElementId: "A", sourceConnector: "end",
    targetElementId: "B", targetConnector: "start",
  });
});

t("two runs joined start-to-start are adoptable (draw order is not flow)", () => {
  const A = run("A", "duct", [5, 0], [0, 0]); // drawn right-to-left
  const B = run("B", "duct", [5, 0], [10, 0]);
  const { quads, unadopted } = sc.adoptStoredConnections([A, B], []);
  assert.strictEqual(unadopted.length, 0);
  assert.strictEqual(quads.length, 1);
  assert.strictEqual(quads[0].sourceConnector, "start");
  assert.strictEqual(quads[0].targetConnector, "start");
});

t("a run end on another run's body adopts nothing and is reported no-port-pair", () => {
  const A = run("A", "duct", [0, 0], [10, 0]);
  const C = run("C", "duct", [5, 0], [5, 5]); // C's start lands mid-body on A
  const { quads, unadopted } = sc.adoptStoredConnections([A, C], []);
  assert.strictEqual(quads.length, 0);
  assert.strictEqual(unadopted.length, 1);
  assert.strictEqual(unadopted[0].reason, "no-port-pair");
  assert.ok(unadopted[0].detail.includes("junction fitting"));
});

t("a duct touching a pipe end-to-end is incompatible (domain), not adopted", () => {
  const A = run("A", "duct", [0, 0], [5, 0]);
  const P = run("P", "pipe", [5, 0], [10, 0]);
  const { quads, unadopted } = sc.adoptStoredConnections([A, P], []);
  assert.strictEqual(quads.length, 0);
  assert.strictEqual(unadopted.length, 1);
  assert.strictEqual(unadopted[0].reason, "incompatible-ports");
  assert.ok(unadopted[0].detail.includes("domain mismatch"));
});

t("P0-05: two runs meeting at a right angle are not adopted (perpendicular ports)", () => {
  const A = run("A", "duct", [0, 0], [5, 0]);
  const B = run("B", "duct", [5, 0], [5, 5]); // corner join, no elbow fitting
  const { quads, unadopted } = sc.adoptStoredConnections([A, B], []);
  assert.strictEqual(quads.length, 0);
  assert.strictEqual(unadopted.length, 1);
  assert.strictEqual(unadopted[0].reason, "incompatible-ports");
  assert.ok(unadopted[0].detail.includes("direction-opposition"), unadopted[0].detail);
});

t("P0-05: overlapping runs whose coincident ports point the same way are not adopted", () => {
  const A = run("A", "duct", [0, 0], [5, 0]);
  const B = run("B", "duct", [5, 0], [0, 0]); // same segment, drawn back over A
  const { quads, unadopted } = sc.adoptStoredConnections([A, B], []);
  assert.strictEqual(quads.length, 0);
  assert.strictEqual(unadopted.length, 1);
  assert.strictEqual(unadopted[0].reason, "incompatible-ports");
  assert.ok(unadopted[0].detail.includes("direction-opposition"), unadopted[0].detail);
});

t("adoption is idempotent: already-edged pairs adopt nothing new", () => {
  const A = run("A", "duct", [0, 0], [5, 0]);
  const B = run("B", "duct", [5, 0], [10, 0]);
  const first = sc.adoptStoredConnections([A, B], []);
  assert.strictEqual(first.quads.length, 1);
  const edge = {
    id: "conn-1", sourceElementId: "A", sourceConnector: "end",
    targetElementId: "B", targetConnector: "start", fittings: [],
    route: [[5, 3, 0], [5, 3, 0]], createdAt: 1,
  };
  const second = sc.adoptStoredConnections([A, B], [edge]);
  assert.strictEqual(second.quads.length, 0);
  assert.strictEqual(second.unadopted.length, 0);
});

t("fitting-joined runs ARE adoption candidates: a fitting is a node with ports", () => {
  // This case used to pin the opposite: fittings stayed positional and no edge
  // was ever stored across one. That is what made a real duct chain report
  // "4 connectors, 0 relationships" on the served build (1 Jan 2027), so the
  // junction is a node now - the elbow's arms are ports like a run's ends.
  // fit() uses bendRadius 0.45 and turns 90 degrees, so the joint sits at the
  // tangent point r * tan(turn/2) = 0.45 m - the length the app trims a joined
  // run by.
  const ARM = 0.45;
  const A = run("A", "duct", [0, 0], [5 - ARM, 0]);
  const E = fit("E", [5, 0], "elbow", 0, Math.PI / 2);
  const B = run("B", "duct", [5, ARM], [5, 8]);
  const { quads, unadopted } = sc.adoptStoredConnections([A, E, B], []);
  assert.strictEqual(quads.length, 2, "one edge per run onto the elbow: " + JSON.stringify(unadopted));
  assert.deepStrictEqual(unadopted, []);
  const edges = quads.map((q) => `${q.sourceElementId}:${q.sourceConnector}->${q.targetElementId}:${q.targetConnector}`).sort();
  assert.ok(edges.some((x) => /^A:end->E:arm\d$/.test(x)), "run A joins an elbow arm: " + edges.join(", "));
  assert.ok(edges.some((x) => /^B:start->E:arm\d$/.test(x)), "run B joins an elbow arm: " + edges.join(", "));
});

t("a run that stops short of the elbow's arm is reported, not joined", () => {
  const A = run("A", "duct", [0, 0], [5 - 0.45 - 0.5, 0]); // 0.5 m short of the joint
  const E = fit("E", [5, 0], "elbow", 0, Math.PI / 2);
  const { quads, unadopted } = sc.adoptStoredConnections([A, E], []);
  assert.strictEqual(quads.length, 0, "no edge where the geometry does not meet");
  const why = unadopted.find((u) => u.elementAId === "A" || u.elementBId === "A");
  assert.ok(why, "the contact is reported for the user");
  assert.strictEqual(why.reason, "port-not-coincident", "with the reason that says what to fix");
});

// ── Lifecycle round-trip (the real persistence boundary) ────────────────

t("a stored connector edge survives a save/reload round-trip through the lifecycle snapshot", () => {
  const A = run("A", "duct", [0, 0], [5, 0]);
  const B = run("B", "duct", [5, 0], [10, 0]);
  const lifecycle = new MepModelLifecycle();
  lifecycle.hydrate({ connectors: deriveAll([A, B]) });
  const sync = sc.syncStoredConnections([A, B], lifecycle);
  assert.strictEqual(sync.adopted.length, 1);
  assert.strictEqual(sync.failed.length, 0);
  assert.strictEqual(lifecycle.listConnections().length, 1);
  // This JSON round-trip is exactly what the project save/load does with
  // `mepLifecycle` (projects.ts: snapshot on save, hydrate on load).
  const saved = JSON.parse(JSON.stringify(lifecycle.snapshot()));
  const reloaded = new MepModelLifecycle();
  reloaded.hydrate(saved);
  const edges = reloaded.listConnections();
  assert.strictEqual(edges.length, 1);
  assert.strictEqual(edges[0].sourceElementId, "A");
  assert.strictEqual(edges[0].sourceConnector, "end");
  assert.strictEqual(edges[0].targetElementId, "B");
  assert.strictEqual(edges[0].targetConnector, "start");
  const snap = reloaded.snapshot();
  assert.strictEqual(snap.connectors.find((c) => c.ownerElementId === "A" && c.def.name === "end").engaged, true);
  assert.strictEqual(snap.connectors.find((c) => c.ownerElementId === "B" && c.def.name === "start").connectedTo, "A");
  assert.strictEqual(snap.connectors.find((c) => c.ownerElementId === "A" && c.def.name === "start").engaged, false);
});

t("sync reports a rejected edge instead of throwing when a port is already engaged", () => {
  // Three collinear runs meet at one point (5,0): A–B and A–C are both
  // adoptable (their ports oppose), but a port is a single connection,
  // so only one edge can exist. The second quad is reported as a
  // failure and the stored edge is left untouched. (B–C is not a
  // candidate: its coincident ports point the same way, P0-05.)
  const A = run("A", "duct", [0, 0], [5, 0]);
  const B = run("B", "duct", [5, 0], [10, 0]);
  const C = run("C", "duct", [10, 0], [5, 0]);
  const lifecycle = new MepModelLifecycle();
  lifecycle.hydrate({ connectors: deriveAll([A, B, C]) });
  const sync = sc.syncStoredConnections([A, B, C], lifecycle);
  assert.strictEqual(sync.adopted.length, 1);
  assert.strictEqual(sync.failed.length, 1);
  assert.strictEqual(lifecycle.listConnections().length, 1);
});

// ── System tree over stored edges ────────────────────────────────────────

function storedTree(elements, connections) {
  const registry = new st.MepSystemRegistry();
  const tree = st.computeMepSystemTree(elements, { registry, connections });
  return { registry, tree };
}

t("tree over stored edges: end-to-end runs are one system, the body-touch run is not connected", () => {
  const A = run("A", "duct", [0, 0], [10, 0]);
  const B = run("B", "duct", [10, 0], [15, 0]); // end-to-end with A
  const C = run("C", "duct", [5, 0], [5, 5]); // start lands mid-body on A
  const lifecycle = new MepModelLifecycle();
  lifecycle.hydrate({ connectors: deriveAll([A, B, C]) });
  const sync = sc.syncStoredConnections([A, B, C], lifecycle);
  assert.strictEqual(sync.adopted.length, 1);
  assert.strictEqual(sync.unadopted.length, 1);
  const { tree } = storedTree([A, B, C], lifecycle.listConnections());
  assert.strictEqual(tree.clusters.length, 2);
  const ab = tree.clusters.find((c) => c.memberIds.includes("A"));
  assert.deepStrictEqual([...ab.memberIds].sort(), ["A", "B"]);
  assert.strictEqual(ab.system, "supply-air");
  assert.strictEqual(ab.label, "Supply Air 1");
  const cOnly = tree.clusters.find((c) => c.memberIds.includes("C"));
  assert.deepStrictEqual(cOnly.memberIds, ["C"]);
  assert.strictEqual(cOnly.unconnected, true);
  assert.strictEqual(tree.unadoptedContacts.length, 1);
  assert.strictEqual(tree.unadoptedContacts[0].reason, "no-port-pair");
  assert.strictEqual(tree.unadoptedContacts[0].elementAId, "A");
  assert.strictEqual(tree.unadoptedContacts[0].elementBId, "C");
});

t("tree without a connection list keeps pure-geometry behaviour (legacy fallback)", () => {
  const A = run("A", "duct", [0, 0], [10, 0]);
  const B = run("B", "duct", [10, 0], [15, 0]);
  const C = run("C", "duct", [5, 0], [5, 5]); // start lands mid-body on A
  const tree = st.computeMepSystemTree([A, B, C]);
  assert.strictEqual(tree.clusters.length, 1);
  assert.deepStrictEqual([...tree.clusters[0].memberIds].sort(), ["A", "B", "C"]);
  assert.deepStrictEqual(tree.unadoptedContacts, []);
});

t("tree reports the fitting contacts it has no stored edge for", () => {
  // A fitting is a node with ports now, so a run joined to one is a contact
  // that either has a stored edge or is reported. With a connection list
  // supplied the stored model is the only source of truth - for fittings as
  // well as runs - so an empty list reports the contacts AND leaves the chain
  // split. That is the convergence the 1 Jan 2027 finding needed: the
  // selection path and the diagnostics cannot disagree any more.
  // fit() here: bendRadius 0.45, 90-degree turn -> the joint is at 0.45 m, the
  // tangent point the app trims a joined run to.
  const ARM = 0.45;
  const A = run("A", "duct", [0, 0], [5 - ARM, 0]);
  const E = fit("E", [5, 0], "elbow", 0, Math.PI / 2);
  const B = run("B", "duct", [5, ARM], [5, 8]);
  const tree = st.computeMepSystemTree([A, E, B], { connections: [] });
  assert.strictEqual(tree.clusters.length, 3, "no stored edge, no joined cluster - the two notions agree");
  assert.ok(tree.unadoptedContacts.length >= 1, "the contacts are reported, not silently joined");
  // And with the edges adopted the chain is one cluster through the fitting.
  const adopted = sc.adoptStoredConnections([A, E, B], []);
  const joined = st.computeMepSystemTree([A, E, B], { connections: adopted.quads });
  assert.strictEqual(joined.clusters.length, 1, "one chain through the elbow");
});

t("a named system keeps its identity across a model edit (stored-edge path)", () => {
  const A = run("A", "duct", [0, 0], [5, 0]);
  const B = run("B", "duct", [5, 0], [10, 0]);
  const lifecycle = new MepModelLifecycle();
  lifecycle.hydrate({ connectors: deriveAll([A, B]) });
  sc.syncStoredConnections([A, B], lifecycle);
  const connections = lifecycle.listConnections();
  const registry = new st.MepSystemRegistry();
  const tree1 = st.computeMepSystemTree([A, B], { registry, connections });
  assert.strictEqual(tree1.clusters[0].persistentId, "mep-sys-1");
  assert.strictEqual(tree1.clusters[0].label, "Supply Air 1");
  st.stampSystemNames([A, B], tree1);
  // Edit: add an unrelated run far away. The system must NOT renumber.
  const D = run("D", "duct", [20, 20], [25, 20]);
  const tree2 = st.computeMepSystemTree([A, B, D], { registry, connections });
  const ab = tree2.clusters.find((c) => c.memberIds.includes("A"));
  assert.strictEqual(ab.persistentId, "mep-sys-1");
  assert.strictEqual(ab.label, "Supply Air 1");
});

t("a mixed-system cluster is an error through the stored-edge path", () => {
  const A = run("A", "duct", [0, 0], [5, 0]);
  A.properties = { system: "supply-air" };
  const B = run("B", "duct", [5, 0], [10, 0]);
  B.properties = { system: "return-air" };
  const lifecycle = new MepModelLifecycle();
  lifecycle.hydrate({ connectors: deriveAll([A, B]) });
  sc.syncStoredConnections([A, B], lifecycle);
  const tree = st.computeMepSystemTree([A, B], { connections: lifecycle.listConnections() });
  assert.strictEqual(tree.clusters.length, 1);
  assert.strictEqual(tree.conflictCount, 1);
  const c = tree.clusters[0];
  assert.strictEqual(c.system, null);
  assert.strictEqual(c.label, "System Conflict 1");
  assert.deepStrictEqual([...c.conflicts].sort(), ["return-air", "supply-air"]);
  assert.strictEqual(c.persistentId, null);
});

t("stored edges naming deleted elements are ignored, not fatal", () => {
  const A = run("A", "duct", [0, 0], [5, 0]);
  const B = run("B", "duct", [5, 0], [10, 0]);
  const C = run("C", "duct", [10, 0], [15, 0]);
  const lifecycle = new MepModelLifecycle();
  lifecycle.hydrate({ connectors: deriveAll([A, B, C]) });
  sc.syncStoredConnections([A, B, C], lifecycle);
  assert.strictEqual(lifecycle.listConnections().length, 2);
  // C is deleted from the model afterwards; its edges dangle.
  const tree = st.computeMepSystemTree([A, B], { connections: lifecycle.listConnections() });
  assert.strictEqual(tree.clusters.length, 1);
  assert.deepStrictEqual([...tree.clusters[0].memberIds].sort(), ["A", "B"]);
});

console.log(`\nmep-stored-connectors: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
