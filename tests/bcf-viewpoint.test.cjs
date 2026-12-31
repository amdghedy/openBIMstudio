/* A BCF viewpoint has to say something a reader can use.
 *
 * Two things were written badly for native geometry: the Visibility exceptions
 * repeated each selected component as a bare <Component/> (the only identifier
 * they carried was an IfcGuid, and native elements have none), so the block
 * named nothing; and the clash export wrote no camera at all, so a viewer
 * selected the clashing elements and never moved to them.
 *
 * Run: node tests/bcf-viewpoint.test.cjs
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-bcfvp-"));
execSync(
  `npx tsc src/modules/export/bcf-viewpoint.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { stdio: "pipe", cwd: root },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; }
    else if (f.name === n) return p;
  }
};
const { cameraFromClash, exceptionsBlock } = require(find(out, "bcf-viewpoint.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const boxA = { min: { x: 0, y: 0, z: 0 }, max: { x: 8, y: 3, z: 0.2 } };
const boxB = { min: { x: 1.9, y: 0, z: -2.5 }, max: { x: 2.2, y: 0.4, z: 2.4 } };
const point = { x: 2.05, y: 0.2, z: 0 };

t("a clash gets a camera that looks at the two elements", () => {
  const cam = cameraFromClash({ boxA, boxB, point });
  const centre = {
    x: (Math.min(boxA.min.x, boxB.min.x) + Math.max(boxA.max.x, boxB.max.x)) / 2,
    y: (Math.min(boxA.min.y, boxB.min.y) + Math.max(boxA.max.y, boxB.max.y)) / 2,
    z: (Math.min(boxA.min.z, boxB.min.z) + Math.max(boxA.max.z, boxB.max.z)) / 2,
  };
  assert.ok(cam, "a camera came back");
  assert.deepStrictEqual(cam.up, { x: 0, y: 1, z: 0 }, "up is the world up");
  assert.strictEqual(cam.fieldOfView, 50, "50 degree field of view");
  // the camera sits on the line from the centre along the view direction
  const d = cam.direction;
  const toCam = { x: cam.position.x - centre.x, y: cam.position.y - centre.y, z: cam.position.z - centre.z };
  const cross = {
    x: toCam.y * d.z - toCam.z * d.y,
    y: toCam.z * d.x - toCam.x * d.z,
    z: toCam.x * d.y - toCam.y * d.x,
  };
  assert.ok(Math.hypot(cross.x, cross.y, cross.z) < 1e-6, "the camera sits on its own view axis through the clash point");
  const dot = toCam.x * d.x + toCam.y * d.y + toCam.z * d.z;
  assert.ok(dot < 0, "the camera looks from the outside towards the elements");
});

t("the distance frames both elements inside the field of view", () => {
  const cam = cameraFromClash({ boxA, boxB, point });
  const min = { x: Math.min(boxA.min.x, boxB.min.x), y: Math.min(boxA.min.y, boxB.min.y), z: Math.min(boxA.min.z, boxB.min.z) };
  const max = { x: Math.max(boxA.max.x, boxB.max.x), y: Math.max(boxA.max.y, boxB.max.y), z: Math.max(boxA.max.z, boxB.max.z) };
  const centre = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
  const halfExtent = Math.max(max.x - min.x, max.y - min.y, max.z - min.z) / 2;
  const dist = Math.hypot(cam.position.x - centre.x, cam.position.y - centre.y, cam.position.z - centre.z);
  const halfAngle = (25 * Math.PI) / 180;
  assert.ok(dist * Math.tan(halfAngle) >= halfExtent, `the half-extent ${halfExtent.toFixed(2)} m fits: ${(dist * Math.tan(halfAngle)).toFixed(2)} m at ${dist.toFixed(2)} m`);
});

t("no boxes, no camera", () => {
  assert.strictEqual(cameraFromClash({ boxA: null, boxB: null, point: null }), null, "null boxes");
});

t("exceptions name the reference a native element actually has", () => {
  const xml = exceptionsBlock([{ authoringToolId: "1", originatingSystem: "__authored__" }]);
  assert.match(xml, /<Visibility DefaultVisibility="false">/, "the block is written");
  assert.match(xml, /AuthoringToolId="1"/, "the authoring id is there");
  assert.match(xml, /OriginatingSystem="__authored__"/, "and where it came from");
  assert.ok(!/<Component\s*\/>/.test(xml), "no bare Component");
});

t("an IfcGuid is written when there is one", () => {
  const xml = exceptionsBlock([{ ifcGuid: "0YvctVUKr0kugbFTf53O9L", authoringToolId: "42", originatingSystem: "model-1" }]);
  assert.match(xml, /IfcGuid="0YvctVUKr0kugbFTf53O9L"/, "the guid is there");
  assert.match(xml, /AuthoringToolId="42"/, "and the authoring id");
});

t("a component with no identifier is dropped, and the block disappears with nothing left", () => {
  const xml = exceptionsBlock([{ ifcGuid: undefined, authoringToolId: undefined, originatingSystem: undefined }]);
  assert.strictEqual(xml, "", "no identifiers, no block");
  const mixed = exceptionsBlock([{}, { authoringToolId: "7", originatingSystem: "__authored__" }]);
  assert.match(mixed, /AuthoringToolId="7"/, "the identifiable one survives");
  assert.ok(!/<Component\s*\/>/.test(mixed), "the blank one is gone");
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
if (fail) process.exit(1);
