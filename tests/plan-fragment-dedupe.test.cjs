/**
 * The item-duplication guard in the plan's fragments path.
 *
 * A merged mesh with no per-element index ranges makes getElementTriangles
 * return the whole mesh for every item id. The plan then chained and filled the
 * same geometry once per item: measured live on a 46-element import, 33 real
 * fills came out as 4158 polygons, every one of them repeated exactly 126 times
 * (126 = the item count), and the segments only looked sane because those are
 * deduplicated by edge key.
 *
 * These assertions pin the wiring rather than the existence of a helper: the
 * signature must be computed from the triangles, the skip must happen before any
 * fill is emitted, the set must be per model, and the skips must reach the stats
 * so the next duplication cannot hide behind a silent drop.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const gen = rd("src/modules/drawings/plan-generator.ts");
const types = rd("src/modules/drawings/plan-types.ts");
const fill = rd("src/modules/drawings/plan-fragment-fill.ts");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const at = (s, needle) => { const i = s.indexOf(needle); assert.ok(i >= 0, "missing: " + needle); return i; };

t("the generator imports the signature from the fill module", () => {
  assert.ok(/import \{[^}]*triSetSignature[^}]*\} from "\.\/plan-fragment-fill"/.test(gen));
  assert.ok(/export function triSetSignature\(/.test(fill), "the module exports it");
});

t("the signature is computed from the triangles, not from a count", () => {
  const sig = at(fill, "export function triSetSignature(");
  const body = fill.slice(sig, sig + 2200);
  assert.ok(/for \(let i = 0; i < n; i \+= stride\)/.test(body), "walks the triangle data");
  assert.ok(/Math\.imul/.test(body), "hashes the vertex values");
  assert.ok(/last = tris!?\[n - 1\]/.test(body), "the tail is always hashed");
});

t("the seen-set is per model, declared inside the fragments model loop", () => {
  const loop = at(gen, "for (const [modelId, model] of ctx.fragments.list)");
  const seen = at(gen, "const seenTriSets = new Set<string>();");
  const idsLoop = gen.indexOf("for (let i = 0; i < ids.length; i++)", loop);
  assert.ok(idsLoop > 0, "ids loop found");
  assert.ok(seen > loop && seen < idsLoop, "declared after the model loop starts and before its ids loop");
});

t("a repeated triangle set is skipped before any fill is emitted", () => {
  const skip = at(gen, "if (seenTriSets.has(triSig))");
  const bump = at(gen, "fragmentDuplicateItems++");
  const fills = at(gen, "const cutFill = fragmentCutFills(tris,");
  assert.ok(skip < fills, "the guard runs before the fill call");
  assert.ok(bump > skip && bump < fills, "the skip is counted before the fill call");
  const between = gen.slice(skip, fills);
  assert.ok(/continue;/.test(between), "the skip leaves the iteration");
});

t("the skips reach the plan stats", () => {
  assert.ok(/fragmentDuplicateItems,/.test(gen), "in the returned stats object");
  assert.ok(/fragmentDuplicateItems\?: number;/.test(types), "declared on the stats type");
});

console.log(`\nplan-fragment-dedupe: ${n} passed, 0 failed`);
