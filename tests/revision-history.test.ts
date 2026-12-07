/**
 * Revision history: the records the drawing register writes, in readable order.
 *
 * The cases that matter are the ones a project manager would notice: the newest
 * revision first, sheet ids resolved to sheet numbers and names, a revision that
 * covered no sheet reading as project-wide, a hidden record not drawn but still
 * counted, and the sequence line reading in revision order rather than sort order.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { projectExportFileName } from "../src/modules/projects/export-name";
import {
  describeRevision,
  formatRevisionHistory,
  summarizeRevisions,
} from "../src/modules/revisions/history";

const rec = (over: Record<string, unknown>) =>
  ({
    id: "r",
    sequence: 1,
    sequenceLabel: "Rev A",
    description: "",
    date: "2026-12-01",
    issuedTo: "",
    issuedBy: "",
    checkedBy: "",
    approvedBy: "",
    status: "draft",
    sheetIds: [],
    elementIds: [],
    ...over,
  }) as any;

const sheets = [
  { id: "s1", number: "A-101", name: "Site plan" },
  { id: "s2", number: "A-102", name: "Floor plan" },
];

const records = [
  rec({ id: "r1", sequence: 1, sequenceLabel: "Rev A", date: "2026-11-01", sheetIds: ["s1"], elementIds: ["e1", "e2"], status: "superseded", issuedBy: "Amr Hassan", approvedBy: "Nadia Salem", description: "First issue" }),
  rec({ id: "r2", sequence: 2, sequenceLabel: "Rev B", date: "2026-12-05", sheetIds: ["s1", "s2"], elementIds: ["e3"], status: "issued-for-construction", issuedBy: "Sara Fathy" }),
  rec({ id: "r3", sequence: 3, sequenceLabel: "Rev C", date: "2026-12-06", visible: false }),
  rec({ id: "r4", sequence: 4, sequenceLabel: "Rev D", date: "2026-12-07", sheetIds: ["gone"], status: "for-review" }),
];

const h = summarizeRevisions(records, sheets);

assert.deepEqual(h.rows.map((r) => r.label), ["Rev D", "Rev B", "Rev A"], "newest sequence first, hidden record left out");
assert.equal(h.hiddenCount, 1, "the hidden record is counted, not silently dropped");
assert.deepEqual(h.sequence, ["Rev A", "Rev B", "Rev D"], "the sequence line reads in revision order");
assert.deepEqual(h.rows[1].sheets.map((s) => s.label), ["A-101 Site plan", "A-102 Floor plan"], "sheet ids resolve to number and name");
assert.deepEqual(h.rows[0].sheets.map((s) => s.label), ["gone"], "a deleted sheet keeps its id rather than vanishing");
assert.equal(h.rows[1].elements, 1, "element count comes from the record");

assert.equal(
  describeRevision(h.rows[1]),
  "Rev B — 2026-12-05 — issued-for-construction — A-101 Site plan, A-102 Floor plan, 1 element — issued by Sara Fathy",
  "a revision line names sheets, change count and issuer",
);
assert.equal(
  describeRevision(summarizeRevisions([rec({ id: "x", sequence: 1 })], []).rows[0]),
  "Rev A — 2026-12-01 — draft — project-wide",
  "a revision with no sheets reads as project-wide",
);
assert.equal(
  formatRevisionHistory(summarizeRevisions([], [])),
  "No revision has been recorded yet. The drawing register records one when a sheet is issued.",
  "an empty project explains where revisions come from",
);

const text = formatRevisionHistory(h);
assert.ok(text.startsWith("3 revisions on record — sequence: Rev A → Rev B → Rev D"), "the header counts and shows the sequence");
assert.ok(text.includes("1 hidden revision not shown."), "the hidden count is stated");
assert.ok(text.includes("First issue"), "the description is carried into the text");

// The panel must draw the shared summary, not recount for itself.
const panel = readFileSync(new URL("../src/features/revision-history-panel.ts", import.meta.url), "utf8");
assert.ok(panel.includes("summarizeRevisions(listAllRevisions(), listSheets())"), "the panel reads the shared summary");
assert.ok(panel.includes('id: "drawings.revisionHistory"'), "a palette command opens it");
assert.ok(panel.includes('id="obs-rev-save"'), "the history can be saved as a file, not only copied");
assert.ok(panel.includes('projectExportFileName(projectName, "revisions")'), "the saved name comes from the shared helper");
assert.equal(
  projectExportFileName("Tower A", "revisions", new Date(2026, 11, 7)),
  "tower-a-revisions-2026-12-07.txt",
  "the file says which project and which day it describes",
);

console.log("revision-history: 16 assertions passed");
