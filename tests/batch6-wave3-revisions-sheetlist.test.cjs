/**
 * Batch 6 Wave 3 — revision numbering/issue data, revision table,
 * true Sheet List (audit 59-61).
 *
 * Behavioural where modules are pure/store-level (revision model,
 * table rows/layout, sheet-list rows/layout, sheets store,
 * documentation persistence — bundled from the real TypeScript);
 * static scans where the surface is DOM-bound (settings panel,
 * register editor, Sheets 2D panel, PDF/batch drawers).
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const ta = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
if (typeof global.CustomEvent === "undefined") {
  global.CustomEvent = class CustomEvent extends Event {
    constructor(type, init) { super(type); this.detail = init && init.detail; }
  };
}
global.window = new EventTarget();

async function main() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch6w3-"));
  const entry = `
    export * as model from "./src/modules/revisions/model";
    export * as cloud from "./src/modules/revisions/cloud-renderer";
    export * as table from "./src/modules/revisions/titleblock";
    export * as history from "./src/modules/revisions/history";
    export * as sheets from "./src/modules/sheets/sheets";
    export * as list from "./src/modules/sheets/sheet-list";
    export * as index from "./src/modules/sheets/sheet-index";
    export * as register from "./src/modules/sheets/sheet-register";
    export * as furniture from "./src/modules/sheets/sheet-furniture";
    export * as doc from "./src/modules/documentation/documentation-persistence";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
  });
  const B = require(path.join(out, "bundle.cjs"));
  const M = B.model, C = B.cloud, T = B.table, S = B.sheets;
  const L = B.list, I = B.index, R = B.register, F = B.furniture, D = B.doc;

  const resetRevs = () => M.replaceAllRevisions([], []);
  const resetSheets = () => S.loadSheetsFromProject([], []);
  const mkSheet = (over = {}) => ({
    id: "s1", number: "A-101", name: "Plans", size: "A1",
    orientation: "landscape", viewports: [], annotations: [],
    createdAt: 1, updatedAt: 1, ...over,
  });
  const mkRev = (over = {}) => ({
    id: "r1", sequence: 1, sequenceLabel: "Rev 01", description: "Issue",
    date: "2026-12-01", issuedTo: "Client", issuedBy: "AM",
    checkedBy: "JK", approvedBy: "NS", status: "draft",
    sheetIds: [], elementIds: [], visible: true, ...over,
  });

  // ── Numbering schemes ───────────────────────────────────────────
  t("numeric scheme: Rev 01, start-at-0, pad", () => {
    assert.strictEqual(M.formatRevisionLabel({ scheme: "numeric" }, 1), "Rev 01");
    assert.strictEqual(M.formatRevisionLabel({ scheme: "numeric", startAt: 0 }, 1), "Rev 00");
    assert.strictEqual(M.formatRevisionLabel({ scheme: "numeric", startAt: 5, pad: 3 }, 2), "Rev 006");
  });

  t("alpha scheme: A..Z then AA, AB", () => {
    const alpha = { scheme: "alpha" };
    assert.strictEqual(M.formatRevisionLabel(alpha, 1), "Rev A");
    assert.strictEqual(M.formatRevisionLabel(alpha, 26), "Rev Z");
    assert.strictEqual(M.formatRevisionLabel(alpha, 27), "Rev AA");
    assert.strictEqual(M.formatRevisionLabel(alpha, 28), "Rev AB");
    assert.strictEqual(M.alphaRevisionLabel(52), "AZ");
    assert.strictEqual(M.alphaRevisionLabel(53), "BA");
  });

  t("custom-prefix scheme: P01 / C01 with pad and start", () => {
    assert.strictEqual(
      M.formatRevisionLabel({ scheme: "custom-prefix", prefix: "P" }, 1), "P01");
    assert.strictEqual(
      M.formatRevisionLabel({ scheme: "custom-prefix", prefix: "C", startAt: 3, pad: 3 }, 1), "C003");
    assert.strictEqual(
      M.formatRevisionLabel({ scheme: "custom-prefix", prefix: "" }, 2), "P02",
      "blank prefix falls back, never a bare number");
  });

  t("settings normalize untrusted input", () => {
    assert.deepStrictEqual(M.normalizeRevisionSettings(null),
      { scheme: "numeric", prefix: "", startAt: 1, pad: 2 });
    assert.strictEqual(M.normalizeRevisionSettings({ scheme: "bogus" }).scheme, "numeric");
    assert.strictEqual(M.normalizeRevisionSettings({ scheme: "alpha", startAt: 0 }).startAt, 1);
    assert.strictEqual(M.normalizeRevisionSettings({ pad: 99 }).pad, 6);
    assert.strictEqual(M.normalizeRevisionSettings({ prefix: " P 1 " }).prefix, "P1");
  });

  t("added revisions take the scheme label; sequence stays order", () => {
    resetRevs();
    M.setRevisionSettings({ scheme: "alpha" });
    const a = M.addRevisionRecord({ description: "First" });
    const b = M.addRevisionRecord({ description: "Second" });
    assert.strictEqual(a.sequenceLabel, "Rev A");
    assert.strictEqual(b.sequenceLabel, "Rev B");
    assert.strictEqual(b.sequence, 2);
    assert.strictEqual(M.nextRevisionLabel(), "Rev C");
  });

  t("changing scheme future-only keeps existing labels", () => {
    resetRevs();
    const a = M.addRevisionRecord({ description: "Numeric era" });
    assert.strictEqual(a.sequenceLabel, "Rev 01");
    const res = M.setRevisionSettings({ scheme: "alpha" });
    assert.strictEqual(res.relabelled, 0);
    assert.strictEqual(M.listAllRevisions()[0].sequenceLabel, "Rev 01");
    assert.strictEqual(M.addRevisionRecord({}).sequenceLabel, "Rev B");
  });

  t("apply-to-existing regenerates labels preserving sequence", () => {
    resetRevs();
    M.addRevisionRecord({ description: "One" });
    M.addRevisionRecord({ description: "Two", sequenceLabel: "CUSTOM" });
    const res = M.setRevisionSettings(
      { scheme: "custom-prefix", prefix: "P" }, { applyToExisting: true });
    assert.strictEqual(res.relabelled, 2);
    assert.deepStrictEqual(
      M.listAllRevisions().map((r) => [r.sequence, r.sequenceLabel]),
      [[1, "P01"], [2, "P02"]]);
  });

  t("custom label uniqueness: add throws, update refuses whole", () => {
    resetRevs();
    const a = M.addRevisionRecord({ sequenceLabel: "T1" });
    assert.throws(() => M.addRevisionRecord({ sequenceLabel: "t1" }), /already used/);
    const b = M.addRevisionRecord({});
    const bad = M.updateRevisionRecordChecked(b.id, { sequenceLabel: "T1", description: "nope" });
    assert.strictEqual(bad.ok, false);
    assert.notStrictEqual(
      M.listAllRevisions().find((r) => r.id === b.id).description, "nope",
      "refused patch applies nothing");
    assert.ok(M.updateRevisionRecordChecked(b.id, { sequenceLabel: "T2" }).ok);
    assert.strictEqual(M.validateRevisionLabel("  ", a.id).ok, false);
    assert.ok(M.validateRevisionLabel("T1", a.id).ok, "own label is fine");
  });

  t("generated label skips a custom label that claims it", () => {
    resetRevs();
    M.addRevisionRecord({ sequenceLabel: "Rev 02" });
    const next = M.addRevisionRecord({});
    assert.strictEqual(next.sequence, 2);
    assert.strictEqual(next.sequenceLabel, "Rev 03");
  });

  t("date and status validation on add/update", () => {
    resetRevs();
    assert.throws(() => M.addRevisionRecord({ date: "2026-02-30" }), /not a valid/);
    const a = M.addRevisionRecord({ date: "2026-02-28" });
    assert.strictEqual(M.updateRevisionRecordChecked(a.id, { date: "28/02/2026" }).ok, false);
    assert.strictEqual(M.updateRevisionRecordChecked(a.id, { status: "bogus" }).ok, false);
    assert.ok(M.updateRevisionRecordChecked(a.id, {
      issuedTo: "Client", issuedBy: "AM", checkedBy: "JK",
      approvedBy: "NS", status: "issued-for-construction",
    }).ok);
    const rec = M.listAllRevisions()[0];
    assert.strictEqual(rec.checkedBy, "JK");
    assert.strictEqual(rec.status, "issued-for-construction");
  });

  t("short delta label strips Rev, keeps custom", () => {
    assert.strictEqual(M.revisionShortLabel("Rev A"), "A");
    assert.strictEqual(M.revisionShortLabel("Rev 01"), "01");
    assert.strictEqual(M.revisionShortLabel("P01"), "P01");
    assert.strictEqual(M.revisionShortLabel({ sequenceLabel: "T1" }), "T1");
  });

  t("sheet cloud draw list carries the delta label", () => {
    const clouds = [{
      id: "c1", revisionId: "r1",
      points: [[0, 0], [20, 0], [20, 10], [0, 10]],
      viewId: null, sheetId: "s1",
    }];
    const drawn = C.sheetCloudDrawList(
      clouds, new Map([["r1", { sequence: 27, label: "AA" }]]));
    assert.strictEqual(drawn.length, 1);
    assert.strictEqual(drawn[0].label, "AA");
    assert.strictEqual(drawn[0].sequence, 27);
    const legacy = C.sheetCloudDrawList(clouds, new Map([["r1", 2]]));
    assert.strictEqual(legacy[0].label, "2", "numeric map still works");
    assert.strictEqual(C.sheetCloudDrawList(clouds, new Map()).length, 0);
  });

  t("visibility and sheet scope govern getSheetRevisions", () => {
    resetRevs();
    M.addRevisionRecord({ description: "Wide" });
    M.addRevisionRecord({ description: "S1 only", sheetIds: ["s1"] });
    M.addRevisionRecord({ description: "Hidden", visible: false });
    assert.deepStrictEqual(
      M.getSheetRevisions("s1").map((r) => r.description), ["Wide", "S1 only"]);
    assert.deepStrictEqual(
      M.getSheetRevisions("s2").map((r) => r.description), ["Wide"]);
  });

  t("history counts hidden and names checked/issued-to", () => {
    const h = B.history.summarizeRevisions([
      mkRev({ issuedTo: "Client", checkedBy: "JK" }),
      mkRev({ id: "r2", sequence: 2, sequenceLabel: "Rev 02", visible: false }),
    ], []);
    assert.strictEqual(h.hiddenCount, 1);
    assert.strictEqual(h.rows.length, 1);
    assert.ok(B.history.describeRevision(h.rows[0]).includes("issued to Client"));
    assert.ok(B.history.describeRevision(h.rows[0]).includes("checked by JK"));
    assert.ok(B.history.formatRevisionHistory(h).includes("1 hidden revision"));
  });

  t("titleblock revision.current prints the full label", () => {
    const rows = F.titleblockRows(undefined, mkSheet(), "2026-12-21", [], undefined,
      { revisionLabel: "Rev B" });
    assert.strictEqual(rows.find((r) => r.label === "Rev").value, "Rev B");
  });

  // ── Revision table ──────────────────────────────────────────────
  t("table rows: issued-to/by, hidden excluded, sequence order", () => {
    const rows = T.revisionTableRows([
      mkRev({ id: "r2", sequence: 2, sequenceLabel: "Rev B", issuedTo: "GC" }),
      mkRev({}),
      mkRev({ id: "r3", sequence: 3, sequenceLabel: "Rev C", visible: false }),
    ]);
    assert.deepStrictEqual(rows.map((r) => r.rev), ["Rev 01", "Rev B"]);
    assert.strictEqual(rows[0].issuedTo, "Client");
    assert.strictEqual(rows[0].issuedBy, "AM");
  });

  t("table overflow: latest rows plus honest earlier note", () => {
    const revs = Array.from({ length: 10 }, (_, i) => mkRev({
      id: "r" + i, sequence: i + 1,
      sequenceLabel: "Rev " + String(i + 1).padStart(2, "0"),
    }));
    const rows = T.revisionTableRows(revs, 6);
    assert.strictEqual(rows.length, 6);
    assert.strictEqual(rows[0].note, true);
    assert.ok(rows[0].description.includes("+5 earlier revisions"), rows[0].description);
    assert.strictEqual(rows[1].rev, "Rev 06");
    assert.strictEqual(rows[5].rev, "Rev 10");
    assert.strictEqual(T.revisionTableRows(revs).length, 10, "no cap = all rows");
  });

  t("table layout follows titleblock family", () => {
    const bottom = T.revisionTableLayout({
      sheetW: 841, sheetH: 594, layout: "bottom-band", margin: 6, rowCount: 3,
    });
    assert.ok(bottom.y + bottom.height <= 594 - 6 - 40, "above bottom band");
    assert.strictEqual(bottom.x + bottom.width, 841 - 6, "right aligned");
    const strip = T.revisionTableLayout({
      sheetW: 841, sheetH: 594, layout: "right-strip", margin: 6, rowCount: 3,
    });
    const stripRect = F.titleblockLayout(841, 594, { layout: "right-strip" }, 6).rect;
    assert.ok(strip.x + strip.width <= stripRect.x, "left of the strip");
    assert.strictEqual(strip.y + strip.height, stripRect.y + stripRect.height,
      "bottom aligned with strip");
    const compact = T.revisionTableLayout({
      sheetW: 420, sheetH: 297, layout: "compact", margin: 6, rowCount: 3,
    });
    const compactRect = F.titleblockLayout(420, 297, { layout: "compact" }, 6).rect;
    assert.ok(compact.y + compact.height <= compactRect.y, "above compact block");
    assert.ok(compact.width <= 420 - 12, "width adapts to sheet");
    assert.deepStrictEqual(
      bottom.columns.map((c) => c.label),
      ["REV", "DATE", "DESCRIPTION", "ISSUED TO", "BY"]);
  });

  t("table SVG escapes user text and shows issued-to", () => {
    const svg = T.renderRevisionTableSvg([
      mkRev({ description: '<script>alert("x")</script>', issuedTo: "A & B" }),
    ], 0, 0, 190);
    assert.ok(!svg.includes("<script>"), "no raw injection");
    assert.ok(svg.includes("&lt;script&gt;") || svg.includes("&lt;scri"));
    assert.ok(svg.includes("ISSUED TO"));
    assert.ok(svg.includes("A &amp; B"));
    const injected = T.injectRevisionTableIntoSvg(
      "<svg><rect/></svg>", [mkRev({})], 841, 594, "right-strip", 6);
    assert.ok(injected.includes("obs-titleblock-revision-table"));
    assert.strictEqual(
      T.injectRevisionTableIntoSvg("<svg/>", [mkRev({ visible: false })], 841, 594),
      "<svg/>", "hidden-only history draws no table");
  });

  // ── Sheet List definitions + rows ───────────────────────────────
  t("default list seeds; CRUD with refusals", () => {
    resetSheets();
    const lists = S.listSheetLists();
    assert.strictEqual(lists.length, 1);
    assert.strictEqual(lists[0].name, "Default Sheet List");
    const created = S.createSheetList({ name: "Structural" });
    const dup = S.duplicateSheetList(created.id);
    assert.strictEqual(dup.name, "Structural (copy)");
    assert.ok(S.deleteSheetList(dup.id).ok);
    assert.ok(!S.updateSheetListChecked(created.id, { name: " " }).ok);
    assert.ok(!S.updateSheetListChecked(created.id, { fields: [] }).ok);
    assert.ok(S.updateSheetListChecked(created.id, {
      fields: ["number", "name"], groupBy: "discipline",
    }).ok);
    assert.strictEqual(S.getSheetList(created.id).groupBy, "discipline");
    // Placed list cannot be deleted under its table.
    const sheet = S.createSheet({ number: "A-001", name: "Cover" });
    I.placeSheetListOnSheet(sheet.id, created.id);
    const refused = S.deleteSheetList(created.id);
    assert.strictEqual(refused.ok, false);
    assert.ok(refused.error.includes("A-001"), refused.error);
    resetSheets();
    assert.strictEqual(S.deleteSheetList(S.listSheetLists()[0].id).ok, false,
      "last list cannot be deleted");
  });

  t("normalize repairs a malformed definition", () => {
    const def = L.normalizeSheetListDef({
      id: "x", name: "", fields: ["number", "bogus", "number"],
      filter: { placeholder: "bogus" }, sort: { field: "bogus", dir: "up" },
      groupBy: "bogus",
    });
    assert.deepStrictEqual(def.fields, ["number"]);
    assert.strictEqual(def.filter.placeholder, "include");
    assert.strictEqual(def.sort.field, "number");
    assert.strictEqual(def.groupBy, "none");
    assert.strictEqual(L.normalizeSheetListDef({ name: "no id" }), null);
  });

  const listSheetsFixture = () => [
    mkSheet({ id: "s1", number: "A-101", name: "Plans",
      parameters: { discipline: "Architectural", status: "issued", drawnBy: "AM", checkedBy: "JK" } }),
    mkSheet({ id: "s2", number: "ST-201", name: "Framing",
      parameters: { discipline: "Architectural", status: "draft" } }),
    mkSheet({ id: "s3", number: "S-101", name: "Foundations",
      parameters: { status: "issued" } }),
    mkSheet({ id: "s4", number: "A-401", name: "Future", placeholder: true,
      parameters: { discipline: "Architectural" } }),
  ];

  t("register discipline parameter beats number prefix", () => {
    resetRevs();
    const rows = R.buildDrawingRegister(listSheetsFixture());
    assert.strictEqual(rows.find((r) => r.sheetId === "s2").discipline,
      "Architectural", "ST- number does not override the parameter");
    assert.strictEqual(rows.find((r) => r.sheetId === "s3").discipline,
      "Structural", "prefix inference still works without a parameter");
    assert.strictEqual(rows[0].drawnBy, "AM");
    assert.strictEqual(rows[0].sheetCheckedBy, "JK");
  });

  t("sheet list rows: fields, placeholder filter modes, search", () => {
    resetRevs();
    M.addRevisionRecord({ description: "Issue", issuedTo: "Client", sheetIds: ["s1"] });
    const sheets = listSheetsFixture();
    const base = L.defaultSheetListDef();
    const all = L.buildSheetListRows(sheets, base);
    assert.strictEqual(all.length, 4, "placeholders included by default");
    assert.strictEqual(all.find((r) => r.sheetId === "s1").values.revision, "Rev 01");
    assert.strictEqual(all.find((r) => r.sheetId === "s4").values.placeholder, "Yes");
    assert.strictEqual(all.find((r) => r.sheetId === "s1").values.drawnBy, "AM");
    const excl = L.buildSheetListRows(sheets,
      { ...base, filter: { placeholder: "exclude" } });
    assert.strictEqual(excl.length, 3);
    const only = L.buildSheetListRows(sheets,
      { ...base, filter: { placeholder: "only" } });
    assert.deepStrictEqual(only.map((r) => r.sheetId), ["s4"]);
    const searched = L.buildSheetListRows(sheets,
      { ...base, filter: { placeholder: "include", search: "framing" } });
    assert.deepStrictEqual(searched.map((r) => r.sheetId), ["s2"]);
    const byDisc = L.buildSheetListRows(sheets,
      { ...base, filter: { placeholder: "include", discipline: "structural" } });
    assert.deepStrictEqual(byDisc.map((r) => r.sheetId), ["s3"]);
    const byStatus = L.buildSheetListRows(sheets,
      { ...base, filter: { placeholder: "include", status: "issued" } });
    assert.deepStrictEqual(byStatus.map((r) => r.sheetId).sort(), ["s1", "s3"]);
  });

  t("sheet list sort and grouping", () => {
    resetRevs();
    const sheets = listSheetsFixture();
    const base = L.defaultSheetListDef();
    const desc = L.buildSheetListRows(sheets,
      { ...base, sort: { field: "number", dir: "desc" } });
    assert.strictEqual(desc[0].values.number, "ST-201");
    const grouped = L.buildSheetListRows(sheets,
      { ...base, groupBy: "discipline" });
    const groups = L.groupSheetListRows(grouped);
    assert.deepStrictEqual(groups.map((g) => g.group),
      ["Architectural", "Structural"]);
    assert.strictEqual(groups[0].rows.length, 3);
  });

  t("sheet list CSV/HTML export selected fields, escaped", () => {
    resetRevs();
    const sheets = [mkSheet({ name: 'Plans <b>& "quotes"</b>' })];
    const def = { ...L.defaultSheetListDef(), fields: ["number", "name"] };
    const rows = L.buildSheetListRows(sheets, def);
    const csv = L.sheetListToCSV(def, rows);
    assert.ok(csv.startsWith("Sheet Number,Sheet Name"));
    assert.ok(!csv.includes("Discipline"), "only selected fields");
    assert.ok(csv.includes('""quotes""'), "csv quotes doubled");
    const html = L.sheetListToHTML(def, rows, "Proj <x>");
    assert.ok(html.includes("&lt;b&gt;"));
    assert.ok(!html.includes("<b>&"));
    assert.ok(html.includes("Proj &lt;x&gt;"));
  });

  t("sheet list table layout + SVG: title/header/group/rows", () => {
    resetRevs();
    const sheets = listSheetsFixture();
    const def = { ...L.defaultSheetListDef(), groupBy: "discipline" };
    const rows = L.buildSheetListRows(sheets, def);
    const lay = L.sheetListTableLayout(def, rows, 20, 30, 300);
    assert.deepStrictEqual(
      lay.lines.slice(0, 3).map((l) => l.kind), ["title", "header", "group"]);
    assert.strictEqual(lay.width, 300);
    assert.ok(lay.height > 0);
    const svg = L.sheetListTableSvg(def, rows, 20, 30, 300);
    assert.ok(svg.includes('class="obs-sheet-list"'));
    assert.ok(svg.includes("Default Sheet List"));
    assert.ok(svg.includes("Architectural"));
    const evil = L.sheetListTableSvg(def,
      L.buildSheetListRows([mkSheet({ name: "<script>x</script>" })], def),
      0, 0, 300);
    assert.ok(!evil.includes("<script>"));
  });

  t("place on sheet: one live table, update in place, legacy removed", () => {
    resetRevs(); resetSheets();
    const cover = S.createSheet({ number: "A-001", name: "Cover" });
    S.createSheet({ number: "A-101", name: "Plans" });
    S.addSheetAnnotation(cover.id,
      { kind: "sheet-index", text: "stale line", x: 20, y: 30 });
    const first = I.writeSheetIndexToCover();
    assert.strictEqual(first.sheetId, cover.id);
    assert.strictEqual(first.count, 2);
    assert.strictEqual(first.updated, false);
    const second = I.writeSheetIndexToCover();
    assert.strictEqual(second.updated, true);
    const anns = S.getSheet(cover.id).annotations;
    assert.strictEqual(anns.filter((a) => a.kind === "sheet-list").length, 1);
    assert.strictEqual(anns.filter((a) => a.kind === "sheet-index").length, 0);
    assert.strictEqual(I.placeSheetListOnSheet("nope"), null);
    assert.strictEqual(I.placeSheetListOnSheet(cover.id, "nope"), null);
  });

  // ── Persistence ─────────────────────────────────────────────────
  t("revision settings serialize/restore with the documentation snapshot", () => {
    resetRevs();
    M.setRevisionSettings({ scheme: "custom-prefix", prefix: "C", startAt: 1, pad: 2 });
    M.addRevisionRecord({ description: "Construction issue", issuedTo: "GC" });
    const snap = D.serializeDocumentation();
    assert.strictEqual(snap.revisions.settings.scheme, "custom-prefix");
    resetRevs();
    assert.strictEqual(M.getRevisionSettings().scheme, "numeric",
      "reset returns to default, not the previous scheme");
    const restored = D.restoreDocumentation(snap);
    assert.ok(restored.applied);
    assert.strictEqual(M.getRevisionSettings().prefix, "C");
    assert.strictEqual(M.listAllRevisions()[0].sequenceLabel, "C01");
    assert.strictEqual(M.listAllRevisions()[0].issuedTo, "GC");
    // Session mirror carries the scheme too.
    assert.ok((store.get("obs.revisions.settings.v1") || "").includes("custom-prefix"));
  });

  t("restore repairs duplicate labels and keeps delta corner", () => {
    resetRevs();
    const snap = {
      version: 1,
      revisions: {
        revisions: [
          mkRev({ id: "a", sequenceLabel: "Rev A" }),
          mkRev({ id: "b", sequence: 2, sequenceLabel: "rev a" }),
        ],
        clouds: [{
          id: "c1", revisionId: "a",
          points: [[0, 0], [1, 0], [1, 1]],
          viewId: "v1", sheetId: null, deltaCorner: "sw",
          deltaOffset: [1.5, -2],
        }],
        settings: { scheme: "alpha" },
      },
    };
    const restored = D.restoreDocumentation(snap);
    const labels = M.listAllRevisions().map((r) => r.sequenceLabel);
    assert.strictEqual(new Set(labels.map((l) => l.toLowerCase())).size, 2,
      "labels unique after restore: " + labels.join(","));
    assert.ok(restored.issues.some((i) => i.includes("duplicate revision label")));
    const cloud = M.listAllClouds()[0];
    assert.strictEqual(cloud.deltaCorner, "sw");
    assert.deepStrictEqual(cloud.deltaOffset, [1.5, -2]);
    assert.strictEqual(M.getRevisionSettings().scheme, "alpha");
  });

  t("sheet lists persist in the save snapshot and session mirror", () => {
    resetSheets();
    const created = S.createSheetList({ name: "Issued Set" });
    S.updateSheetListChecked(created.id, {
      fields: ["number", "revision"], groupBy: "status",
      filter: { placeholder: "exclude" },
    });
    const snap = S.getSheetsForSave();
    assert.ok(snap.sheetLists.some((d) => d.name === "Issued Set"));
    assert.ok((store.get("obs.sheets.v1") || "").includes("Issued Set"),
      "session mirror carries definitions");
    resetSheets();
    assert.strictEqual(S.listSheetLists().length, 1, "seeded after reset");
    S.loadSheetsFromProject(snap.sheets, snap.titleblocks,
      snap.viewportTypes, snap.sheetLists);
    const back = S.getSheetList(created.id);
    assert.deepStrictEqual(back.fields, ["number", "revision"]);
    assert.strictEqual(back.groupBy, "status");
    assert.strictEqual(back.filter.placeholder, "exclude");
  });

  // ── Static UI / surface pins ────────────────────────────────────
  t("revision settings UI: scheme, issue data, scope, visibility, delete", () => {
    const src = read("src/features/revision-cloud.ts");
    for (const pin of [
      "Numbering scheme", "custom-prefix", "Apply to existing revisions",
      "Issued to", "Issued by", "Checked by", "Approved by",
      "Scope: all sheets (project-wide)", "Scope: selected sheets",
      "Visible", "countCloudsForRevision", "will be deleted too",
      "updateRevisionRecordChecked", "setRevisionSettings",
      "hidden revision(s)",
    ]) assert.ok(src.includes(pin), "missing pin: " + pin);
  });

  t("register panel is a sheet list editor with place-on-sheet", () => {
    const src = read("src/features/drawing-register-panel.ts");
    for (const pin of [
      "obs-list-select", "obs-list-new", "obs-list-dup", "obs-list-del",
      "data-field", "data-move", "obs-list-discipline", "obs-list-status",
      "obs-list-placeholder", "obs-list-search", "obs-list-sort",
      "obs-list-group", "Place on Sheet", "placeSheetListOnSheet",
      "sheetListToCSV", "sheetListToHTML", "groupSheetListRows",
    ]) assert.ok(src.includes(pin), "missing pin: " + pin);
  });

  t("live/composer/PDF/batch surfaces draw table + sheet list + delta label", () => {
    const panel = read("src/features/sheets-2d-panel.ts");
    assert.ok(panel.includes('"Sheet List"'), "Sheets 2D place button");
    assert.ok(panel.includes("revisionTableSvgForSheet"), "live revision table");
    assert.ok(panel.includes("sheetListTableSvg"), "live sheet list table");
    assert.ok(panel.includes("drawn.label"), "live delta label");
    const composer = read("src/modules/sheets/sheet-composer.ts");
    assert.ok(composer.includes("sheetListTableSvg"));
    assert.ok(composer.includes("injectRevisionTableIntoSvg(svg, revs, w, h, layout.revisionTable.layout"));
    assert.ok(composer.includes("escapeXml(c.label)"));
    const pdf = read("src/modules/export/sheet-pdf.ts");
    assert.ok(pdf.includes("export function drawRevisionTable"));
    assert.ok(pdf.includes("revisionTableRows(revs, lay.maxRows)"));
    assert.ok(pdf.includes("drawSheetListTable"));
    assert.ok(pdf.includes("cloud.label"));
    const batch = read("src/modules/export/batch-plotter.ts");
    assert.ok(batch.includes("drawRevisionTable(page, sheet"));
    assert.ok(batch.includes("buildSheetListRows(sheets, defaultSheetList())"));
    const ann = read("src/modules/views/annotation-layer.ts");
    assert.ok(ann.includes("revisionShortLabel(revision)"), "annotation delta");
    const plan = read("src/features/plan-view-panel.ts");
    assert.ok(plan.includes("revisionShortLabel(revision)"), "plan delta");
    const projects = read("src/modules/projects/projects.ts");
    assert.ok(projects.includes("current.sheetLists = snap.sheetLists;"));
    assert.ok(projects.includes("doc.sheetLists"));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
