#!/usr/bin/env node
// Adds MISSING registered commands to documentation/tool-catalog.json as status "unverified" (never promotes anything),
// and refreshes module/name/discipline on EXISTING entries from the
// registration site so metadata cannot rot (Batch 0c gate enforces it).
// Only statically resolved label/category overwrite name/discipline; an
// unresolved (dynamic) label/category leaves the catalog text alone.
// Covers literal and dynamically resolved commands alike, plus a pattern
// entry (`<prefix>*`, `"dynamic": true`) for each data-driven template
// (clash scenarios, saved schedules, per-level switches) that has none.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanSource } from "./tool-catalog-lib.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const p = path.join(root, "documentation/tool-catalog.json");
const cat = JSON.parse(readFileSync(p, "utf8"));
const byId = new Map(cat.tools.map((t) => [t.id, t]));
let added = 0, updated = 0;
const { commands, patterns } = scanSource(root);
for (const c of commands) {
  const existing = byId.get(c.id);
  if (!existing) {
    const entry = { id: c.id, name: c.label || c.id, discipline: c.category || "General", module: c.file, status: "unverified", tests: [], verifiedScenarios: [] };
    byId.set(c.id, entry); cat.tools.push(entry); added++;
    continue;
  }
  let changed = false;
  if (existing.module !== c.file) { existing.module = c.file; changed = true; }
  if (c.label && existing.name !== c.label) { existing.name = c.label; changed = true; }
  if (c.category && existing.discipline !== c.category) { existing.discipline = c.category; changed = true; }
  if (changed) updated++;
}
for (const pat of patterns) {
  const id = `${pat.prefix}*`;
  const existing = byId.get(id);
  if (!existing) {
    const entry = { id, name: `Dynamic commands (${pat.prefix}*)`, discipline: pat.category || "General", module: pat.file, status: "unverified", dynamic: true, tests: [], verifiedScenarios: [] };
    byId.set(id, entry); cat.tools.push(entry); added++;
    continue;
  }
  // Pattern name is synthetic; module/discipline still track the site.
  let changed = false;
  if (existing.module !== pat.file) { existing.module = pat.file; changed = true; }
  if (pat.category && existing.discipline !== pat.category) { existing.discipline = pat.category; changed = true; }
  if (changed) updated++;
}
cat.tools.sort((a, b) => a.id.localeCompare(b.id));
writeFileSync(p, JSON.stringify(cat, null, 2) + "\n");
console.log(`added ${added} entries (all "unverified"), updated ${updated} existing entries' module/name/discipline; total ${cat.tools.length}`);
