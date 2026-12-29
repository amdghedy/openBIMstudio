/**
 * Gap register generator.
 *
 * Source of truth for maturity is the product registry in
 * src/features/feature-maturity.ts (66 entries, drift-tested by
 * tests/feature-registry.test.cjs). This script reads it, merges the
 * Stage-A audit additions recorded in docs/gap-register-additions.json,
 * and writes the machine-readable register to docs/gap-register.json.
 *
 * Rules: a maturity class only moves up when the evidence named in the row
 * exists; a row is never upgraded because code exists.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";

const REG = "src/features/feature-maturity.ts";
const ADD = "docs/gap-register-additions.json";
const OUT = "docs/gap-register.json";

const src = readFileSync(REG, "utf8");

/** Parse the registry's entry array without importing TypeScript. */
function parseRegistry(text) {
  const body = text.slice(text.indexOf("export const FEATURE_MATURITY"));
  const entries = [];
  // Each entry starts at `  {` inside the array and ends at `  },`
  const blocks = body.split(/\n  \{\n/).slice(1);
  for (const raw of blocks) {
    const block = raw.split(/\n  \},/)[0];
    const str = (k) => {
      const m = block.match(new RegExp(`\\b${k}: "((?:[^"\\\\]|\\\\.)*)"`));
      return m ? m[1] : null;
    };
    const list = (k) => {
      const m = block.match(new RegExp(`\\b${k}: \\[([\\s\\S]*?)\\]`));
      if (!m) return [];
      return [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]);
    };
    const id = str("id");
    if (!id) continue;
    entries.push({
      id,
      area: str("area"),
      maturity: str("status"),
      origin: REG,
      source_files: list("source"),
      evidence: list("evidence"),
      limitations: list("limitations"),
      affirmed_in: str("affirmedIn"),
    });
  }
  return entries;
}

const AREA_STAGE = {
  Platform: "B", Modeling: "C", Families: "C", MEP: "E", Drawings: "I",
  Documentation: "I", Interoperability: "G", Linking: "F", Navigation: "F",
  Collaboration: "K", Analysis: "H", Interface: "L", "4D/5D scheduling": "J",
};
const MATURITY_PRIORITY = { unavailable: 1, planned: 1, experimental: 2, limited: 3, verified: 5 };

const registry = parseRegistry(src).map((e) => ({
  ...e,
  stage: AREA_STAGE[e.area] ?? "?",
  priority: MATURITY_PRIORITY[e.maturity] ?? 4,
}));

const additions = JSON.parse(readFileSync(ADD, "utf8")).features.map((e) => ({
  origin: ADD,
  stage: "?",
  priority: MATURITY_PRIORITY[e.maturity] ?? 4,
  source_files: [],
  evidence: [],
  limitations: [],
  ...e,
}));

// One row per id. An audit addition is the more specific record of the same
// capability, so it refines the registry row instead of standing beside it -
// two rows with one id made the register impossible to track (clash-detection
// was listed twice, once from each source).
const byId = new Map();
for (const e of registry) byId.set(e.id, e);
for (const a of additions) {
  const prev = byId.get(a.id);
  byId.set(a.id, prev ? { ...prev, ...a, origin: `${prev.origin} + ${a.origin}` } : a);
}
const all = [...byId.values()].sort((a, b) =>
  a.priority - b.priority || String(a.stage).localeCompare(String(b.stage)) || a.id.localeCompare(b.id));

const counts = {};
for (const e of all) counts[e.maturity] = (counts[e.maturity] ?? 0) + 1;

let commit = process.env.GITHUB_SHA?.slice(0, 8) ?? "";
if (!commit) {
  try {
    commit = execSync("git rev-parse --short=8 HEAD", { encoding: "utf8" }).trim();
  } catch {
    commit = "";
  }
}

writeFileSync(OUT, JSON.stringify({
  schema: "openbimstudio-gap-register/1",
  generated: { at: new Date().toISOString(), base: commit || "working tree", generator: "scripts/gap-register.mjs" },
  rules: {
    maturity: "verified = implemented in the application and runtime-verified with the evidence named in the row; limited = implemented with documented boundaries; experimental = present but not hardened for production data; unavailable = honestly labelled absence; planned = scoped, not started.",
    evidence: "Section 19 of the master brief: implementation location, user workflow in the actual application, unit + integration + persistence tests, undo/redo where applicable, interoperability against an external tool where claimed, failure handling, screenshots or logs, an accurate maturity status and documented limitations.",
    upgrade: "A row moves up only when the evidence it names exists. Code presence never raises a class.",
  },
  counts: { total: all.length, by_maturity: counts, from_registry: registry.length, from_stage_a_audit: additions.length },
  features: all,
}, null, 2) + "\n");

console.log(`wrote ${OUT}: ${all.length} rows (${registry.length} registry + ${additions.length} audit), ${JSON.stringify(counts)}`);
