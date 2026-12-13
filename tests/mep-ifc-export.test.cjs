/* The authored IFC export carries MEP connectivity.
 *
 * Two claims, both about the file rather than about the writer's intent:
 *
 *   1. A model with stored connectors and a stored port-to-port edge exports
 *      one IfcDistributionPort per connector (nested under its element) and
 *      one IfcRelConnectsPorts per edge, in the IFC4 and IFC2X3 attribute
 *      orders.
 *   2. Reading that file back through the importer's own reconstruction
 *      (reconstructFromStepText) rebuilds the network: the two ducts land in
 *      one cluster, joined through the ports. Without the stored edge they do
 *      not, which is the negative case that keeps the first claim honest.
 *
 * Also pins that a model with no MEP data emits no port entities at all, so
 * every existing export is byte-identical to before this change.
 *
 * Run: `node tests/mep-ifc-export.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
// Compile below ROOT so Node's package resolution still reaches node_modules.
const out = fs.mkdtempSync(path.join(root, ".mep-ifc-export-"));
// The repo package.json is "type": "module"; the compiled output is CommonJS.
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };
const find = (d, n) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { const r = find(p, n); if (r) return r; }
    else if (e.name === n) return p;
  }
  return null;
};

execSync(
  `npx tsc --rootDir src --outDir "${out}" --module commonjs --moduleResolution node --target es2020 --skipLibCheck --ignoreDeprecations 5.0 ` +
  `src/modules/bim-gaps/authored-ifc.ts src/modules/mep/ifc-reconstruction.ts`,
  { cwd: root, stdio: "inherit" },
);
const { exportAuthoredToIfc } = require(find(out, "authored-ifc.js"));
const { reconstructFromStepText } = require(find(out, "ifc-reconstruction.js"));

const LEVELS = [{ id: "l0", name: "Level 0", elevation: 0 }];
const OPTS = { schema: "IFC4", levels: LEVELS, timestamp: "2026-12-13T00:00:00", projectName: "MEP round trip" };

const duct = (id, x0, x1) => ({
  id, type: "duct",
  params: { start: [x0, 0], end: [x1, 0], width: 0.6, height: 0.4, thickness: 0.05, elevation: 0, height2: 0 },
  levelId: "l0",
});
const RUNS = [duct("duct-a", 0, 5), duct("duct-b", 5, 10)];

/** The four stored connectors of the two runs, as the lifecycle derives them. */
const PORTS = [
  { id: "duct-a:start", elementId: "duct-a", name: "start", predefinedType: "DUCT", flowDirection: "SOURCEANDSINK", position: [0, 0, 0] },
  { id: "duct-a:end", elementId: "duct-a", name: "end", predefinedType: "DUCT", flowDirection: "SOURCEANDSINK", position: [5, 0, 0] },
  { id: "duct-b:start", elementId: "duct-b", name: "start", predefinedType: "DUCT", flowDirection: "SOURCEANDSINK", position: [5, 0, 0] },
  { id: "duct-b:end", elementId: "duct-b", name: "end", predefinedType: "DUCT", flowDirection: "SOURCEANDSINK", position: [10, 0, 0] },
];
const EDGES = [{ id: "conn-1", portAId: "duct-a:end", portBId: "duct-b:start" }];

const count = (text, name) => (text.match(new RegExp(`=${name}\\(`, "g")) ?? []).length;

/** Top-level attributes of a STEP line: commas inside a list or a string do not split. */
function attrsOf(line) {
  const body = line.slice(line.indexOf("(") + 1, line.lastIndexOf(")"));
  const out = [];
  let depth = 0, quoted = false, cur = "";
  for (const ch of body) {
    if (ch === "'") quoted = !quoted;
    else if (!quoted && ch === "(") depth++;
    else if (!quoted && ch === ")") depth--;
    if (ch === "," && !quoted && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}
const linesWith = (text, name) => text.split("\n").filter((l) => l.includes(`=${name}(`));

console.log("=== MEP connectivity in the authored IFC export ===");

const withMep = exportAuthoredToIfc(RUNS, { ...OPTS, mepPorts: PORTS, mepConnections: EDGES });
const text4 = withMep.text;

t("IFC4 writes one IfcDistributionPort per stored connector", () => {
  assert.strictEqual(count(text4, "IFCDISTRIBUTIONPORT"), 4, "four ports");
  assert.strictEqual(withMep.stats.byClass.IFCDISTRIBUTIONPORT, 4);
});

t("each port is nested under its own element", () => {
  assert.strictEqual(count(text4, "IFCRELNESTS"), 4, "one IfcRelNests per port");
  // Relating object must be the element, related objects a one-port list.
  for (const line of linesWith(text4, "IFCRELNESTS")) {
    const a = attrsOf(line);
    assert.strictEqual(a.length, 6, "six attributes");
    assert.ok(/^#\d+$/.test(a[4]), `relating object is an entity: ${a[4]}`);
    assert.ok(/^\(#\d+\)$/.test(a[5]), `one related port: ${a[5]}`);
  }
});

t("the stored edge becomes one IfcRelConnectsPorts between the two ports", () => {
  assert.strictEqual(count(text4, "IFCRELCONNECTSPORTS"), 1, "one edge");
  const [line] = linesWith(text4, "IFCRELCONNECTSPORTS");
  assert.ok(line, "edge written");
  // GlobalId, OwnerHistory, Name, Description, RelatingPort, RelatedPort, RealizingElement
  const a = attrsOf(line);
  assert.strictEqual(a.length, 7, `seven attributes in IFC4, got ${a.length}`);
  assert.ok(/^#\d+$/.test(a[4]) && /^#\d+$/.test(a[5]), `two port references: ${a[4]} ${a[5]}`);
  assert.strictEqual(a[6], "$", "no realizing element");
});

t("port names carry the connector name, so the pair is readable", () => {
  assert.ok(/IFCDISTRIBUTIONPORT\('[^']+',#\d+,'start'/.test(text4), "name is attribute 3");
  assert.ok(/IFCDISTRIBUTIONPORT\('[^']+',#\d+,'end'/.test(text4), "end port named");
});

t("IFC2X3 writes the same ports in the 8-attribute order", () => {
  const r23 = exportAuthoredToIfc(RUNS, { ...OPTS, schema: "IFC2X3", mepPorts: PORTS, mepConnections: EDGES });
  assert.strictEqual(count(r23.text, "IFCDISTRIBUTIONPORT"), 4, "four ports on 2X3 too");
  const [line] = linesWith(r23.text, "IFCDISTRIBUTIONPORT");
  assert.strictEqual(attrsOf(line).length, 8, "eight attributes in IFC2X3");
  assert.strictEqual(count(r23.text, "IFCRELCONNECTSPORTS"), 1, "one edge on 2X3");
});

t("the importer's own reconstruction rebuilds the run from the file", () => {
  const r = reconstructFromStepText(text4);
  assert.strictEqual(r.counts.ports, 4, "four ports read back");
  assert.strictEqual(r.counts.portConnections, 1, "one port connection read back");
  assert.strictEqual(r.clusters.length, 1, `one cluster, got ${JSON.stringify(r.clusters.map((c) => c.members.map((m) => m.expressId)))}`);
  assert.strictEqual(r.clusters[0].members.length, 2, "both ducts in the cluster");
  assert.deepStrictEqual(r.unconnected, [], "nothing left unconnected");
});

t("without the stored edge the same file does not connect the runs", () => {
  const r = reconstructFromStepText(exportAuthoredToIfc(RUNS, { ...OPTS, mepPorts: PORTS }).text);
  assert.strictEqual(r.clusters.length, 0, "no cluster without an edge");
  assert.strictEqual(r.unconnected.length, 2, "both runs reported unconnected");
});

t("a model with no MEP data emits no ports, and the file is unchanged", () => {
  const plain = exportAuthoredToIfc(RUNS, OPTS).text;
  assert.strictEqual(count(plain, "IFCDISTRIBUTIONPORT"), 0, "no ports");
  assert.strictEqual(count(plain, "IFCRELCONNECTSPORTS"), 0, "no edges");
  assert.strictEqual(plain, exportAuthoredToIfc(RUNS, OPTS).text, "deterministic with a fixed timestamp");
  assert.ok(plain.length < text4.length, "the MEP file is the longer one");
});

console.log(`=== mep-ifc-export: ${pass} passed, ${fail} failed ===`);
if (fail) process.exit(1);
