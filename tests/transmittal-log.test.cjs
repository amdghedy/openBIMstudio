/**
 * tests/transmittal-log.test.cjs
 *
 * The drawing register can build a transmittal, but nothing remembered that a
 * set went out. This suite pins the log that fixes it:
 *
 *  - a record is a snapshot (sheet rows are copied, never referenced), so a
 *    later renumber or revision cannot rewrite what was sent,
 *  - the log persists in the session mirror and travels inside the project
 *    file (save + load), and a malformed section is repaired, not thrown,
 *  - the panel offers an explicit "Issue transmittal" action, records what
 *    the register showed at that moment, and lists the history with the
 *    sheets that were already stale when they went out.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const store = read("src/modules/sheets/transmittal-log.ts");
const types = read("src/modules/projects/types.ts");
const projects = read("src/modules/projects/projects.ts");
const panel = read("src/features/drawing-register-panel.ts");

test("a record is a snapshot, not a live reference", () => {
  assert.ok(store.includes("sheets: input.sheets.map((s) => ({"), "sheet rows are copied on write");
  assert.ok(store.includes("sheetCount: input.sheets.length"), "count is taken at issue time");
  assert.ok(store.includes("outstanding: input.outstanding ?? 0"), "stale-at-issue count is stored");
  assert.ok(!/records\.push\(input/.test(store), "the caller's object is never stored directly");
});

test("the log persists and reads newest first", () => {
  assert.ok(store.includes('"obs.sheets.transmittals.v1"'), "session mirror key");
  assert.ok(store.includes("localStorage.setItem(STORAGE_KEY, JSON.stringify(records))"), "writes the mirror");
  assert.ok(store.includes("records.slice().sort((a, b) => (a.issuedAt < b.issuedAt ? 1"), "newest first");
  assert.ok(store.includes("export function removeTransmittal"), "entries can be removed");
});

test("the log travels inside the project file", () => {
  assert.ok(types.includes("export interface TransmittalRecord {"), "record type lives with the project types");
  assert.ok(types.includes("transmittals?: TransmittalRecord[];"), "ProjectDoc carries the log");
  assert.ok(projects.includes("current.transmittals = tl.serializeTransmittals();"), "save snapshots the log");
  assert.ok(projects.includes("tl.loadTransmittalsFromProject(doc.transmittals);"), "load restores it");
  assert.ok(store.includes("export function serializeTransmittals"), "deep copy on save");
  assert.ok(store.includes("Array.isArray(r.sheets) ? r.sheets.map((s) => ({ ...s })) : []"), "malformed rows are repaired, not thrown");
});

test("issuing is an explicit action that records what the register showed", () => {
  assert.ok(panel.includes('id="obs-reg-issue-btn"'), "issue button exists");
  assert.ok(panel.includes('promptLine("Issue transmittal"'), "asks who it is issued to");
  assert.ok(panel.includes("recordTransmittal({"), "records the transmittal");
  assert.ok(panel.includes("sheetId: r.sheetId,") && panel.includes("revision: r.currentRevision,"), "records the revision each sheet went out at");
  assert.ok(panel.includes("outstanding,"), "records how many sheets were stale at issue");
  assert.ok(panel.includes('downloadFile(registerToHTML(rows), "transmittal.html"'), "hands over the transmittal document");
});

test("the history is visible in the panel and exportable", () => {
  assert.ok(panel.includes("Issued transmittals"), "history heading");
  assert.ok(panel.includes("No transmittals issued yet."), "empty state explains how to start it");
  assert.ok(panel.includes("stale at issue"), "a stale sheet is called out in the history");
  assert.ok(panel.includes('id="obs-reg-log-csv"'), "history CSV export");
  assert.ok(panel.includes("export function openDrawingRegisterPanel"), "panel entry point unchanged");
});

console.log(`\ntransmittal-log: ${passed} passed`);
