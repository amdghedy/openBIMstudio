/**
 * Batch 6 Wave 2 — viewport types, rotation (incl. true north), activation,
 * alignment/guides, duplicate-placement guard (audit 56-58 + deferral).
 *
 * Behavioural where modules are pure/store-level (sheets store, viewport
 * types, furniture captions, sheet-layout transform, placement snapping,
 * PDF rotation matrix — bundled from the real TypeScript); static scans
 * where the surface is DOM-bound (panels, SVG composer).
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const zlib = require("zlib");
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

async function main() {
  const esbuild = require("esbuild");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch6w2-"));
  const entry = `
    export * as sheets from "./src/modules/sheets/sheets";
    export * as furniture from "./src/modules/sheets/sheet-furniture";
    export * as vtypes from "./src/modules/sheets/viewport-types";
    export * as placement from "./src/modules/sheets/sheet-placement";
    export * as layout from "./src/modules/views/sheet-layout";
    export * as pdf from "./src/modules/export/pdf";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
  });
  const { sheets: S, furniture: F, vtypes: V, placement: P, layout: L, pdf: PDF } =
    require(path.join(out, "bundle.cjs"));

  const reset = () => S.loadSheetsFromProject([], []);
  reset();
  const vpInput = (over = {}) => ({
    viewId: "view-1", viewType: "plan", x: 20, y: 20, width: 200, height: 140,
    scale: "1:100", title: "Level 1 Plan", ...over,
  });

  // ── Viewport type library ─────────────────────────────────────────────
  t("library seeds Standard / No Title / Presentation", () => {
    const types = S.listViewportTypes();
    assert.deepStrictEqual(types.map((x) => x.name),
      ["Standard", "No Title", "Presentation"]);
    assert.strictEqual(types[1].titleStyle, "none");
    assert.strictEqual(types[1].showScaleBar, false);
    assert.strictEqual(types[2].titleStyle, "name-scale");
    assert.strictEqual(types[2].borderStyle, "none");
  });

  t("new viewports take the Standard type; unknown type ids fall back", () => {
    const s = S.createSheet({ number: "A-101", name: "Plans" });
    const vp = S.addViewport(s.id, vpInput());
    assert.strictEqual(vp.viewportTypeId, "vp-type-standard");
    const s2 = S.createSheet({ number: "A-102", name: "Plans 2" });
    const vp2 = S.addViewport(s2.id, vpInput({
      viewId: "view-2", viewportTypeId: "vp-type-gone",
    }));
    assert.strictEqual(vp2.viewportTypeId, "vp-type-standard");
  });

  t("type CRUD: create/duplicate/rename/edit/delete with refusals", () => {
    const created = S.createViewportType({ name: "Detail", titleStyle: "number-name" });
    assert.strictEqual(created.titleStyle, "number-name");
    const dup = S.duplicateViewportType(created.id);
    assert.strictEqual(dup.name, "Detail (copy)");
    assert.strictEqual(dup.titleStyle, "number-name");
    assert.ok(S.updateViewportType(created.id, { name: "  Detail A  " }).ok);
    assert.strictEqual(S.getViewportType(created.id).name, "Detail A");
    assert.ok(!S.updateViewportType(created.id, { name: "   " }).ok, "blank name refused");
    assert.ok(!S.updateViewportType(created.id, { titleStyle: "bogus" }).ok);
    assert.ok(!S.updateViewportType("nope", { name: "X" }).ok);
    assert.ok(S.deleteViewportType(dup.id).ok);
    assert.ok(!S.deleteViewportType("nope").ok);
  });

  t("delete refuses while a viewport uses the type, naming the sheet", () => {
    const s = S.listSheets().find((x) => x.number === "A-101");
    const r = S.deleteViewportType("vp-type-standard");
    assert.ok(!r.ok);
    assert.ok(r.error.includes("A-101"), r.error);
    void s;
  });

  t("assign applies type fitMode and keeps per-viewport overrides", () => {
    const type = S.createViewportType({
      name: "Scaled", titleStyle: "none", showScaleBar: false,
      borderStyle: "dashed", fitMode: "scale",
    });
    const sheet = S.listSheets().find((x) => x.number === "A-101");
    const vp = sheet.viewports[0];
    S.updateViewport(sheet.id, vp.id, { titleStyle: "name" });
    assert.ok(S.assignViewportType(sheet.id, vp.id, type.id).ok);
    const after = S.getSheet(sheet.id).viewports[0];
    assert.strictEqual(after.fitMode, "scale", "type fit applied on assign");
    assert.strictEqual(after.titleStyle, "name", "override retained");
    const style = V.resolveViewportStyle(after, S.getViewportType(type.id));
    assert.strictEqual(style.titleStyle, "name", "override wins");
    assert.strictEqual(style.showScaleBar, false, "type wins where no override");
    assert.strictEqual(style.borderStyle, "dashed");
    assert.ok(!S.assignViewportType(sheet.id, vp.id, "gone").ok);
  });

  t("resolve falls back to Standard for legacy viewports", () => {
    assert.deepStrictEqual(V.resolveViewportStyle({}, undefined),
      { titleStyle: "standard", showScaleBar: true, borderStyle: "solid" });
    assert.deepStrictEqual(
      V.resolveViewportStyle({ titleStyle: "bogus", borderStyle: "wavy" }, null),
      { titleStyle: "standard", showScaleBar: true, borderStyle: "solid" });
  });

  // ── Caption styles ────────────────────────────────────────────────────
  t("caption styles: none/name/number-name/name-scale/standard", () => {
    const plan = { title: "Level 1", scale: "1:100", detailNumber: 3, viewType: "plan" };
    assert.strictEqual(F.viewTitleText(plan, "Level 1", 100, "none"), "");
    assert.strictEqual(F.viewTitleText(plan, "Level 1", 100, "name"), "Level 1");
    assert.strictEqual(F.viewTitleText(plan, "Level 1", 100, "number-name"), "3 · Level 1");
    assert.strictEqual(F.viewTitleText(plan, "Level 1", 100, "name-scale"), "Level 1 · 1:100");
    assert.strictEqual(F.viewTitleText(plan, "Level 1", 100, "standard"), "Level 1 · 1:100",
      "standard keeps plans unnumbered");
    const detail = { title: "Wall Detail", scale: "1:20", detailNumber: 2, viewType: "detail" };
    assert.strictEqual(F.viewTitleText(detail, "Wall Detail", 20), "2 · Wall Detail · 1:20",
      "standard default unchanged for detail");
    assert.strictEqual(F.viewTitleText({ ...plan, titleStyle: "none" }, "Level 1", 100), "",
      "viewport override applies without a resolved type");
    assert.strictEqual(F.viewTitleText(plan, "Level 1", 34, "name-scale"),
      "Level 1 · 1:34 (fitted)", "fitted scale stays truthful");
  });

  // ── Duplicate placement guard ─────────────────────────────────────────
  t("a model view sits on one sheet only; legend/schedule repeat", () => {
    reset();
    const a = S.createSheet({ number: "A-101", name: "Plans" });
    const b = S.createSheet({ number: "A-102", name: "Plans 2" });
    assert.ok(S.addViewport(a.id, vpInput()));
    assert.strictEqual(S.addViewport(b.id, vpInput()), null, "second sheet refused");
    assert.strictEqual(S.addViewport(a.id, vpInput()), null, "same sheet refused");
    assert.strictEqual(S.getSheet(b.id).viewports.length, 0);
    const msg = S.duplicatePlacementMessage("Level 1 Plan", "view-1");
    assert.ok(msg.includes("A-101") && msg.includes("detail 1"), msg);
    assert.ok(S.addViewport(a.id, vpInput({ viewId: "leg-1", viewType: "legend" })));
    assert.ok(S.addViewport(b.id, vpInput({ viewId: "leg-1", viewType: "legend" })),
      "legend repeats");
    assert.ok(S.addViewport(a.id, vpInput({ viewId: "sch-1", viewType: "schedule" })));
    assert.ok(S.addViewport(b.id, vpInput({ viewId: "sch-1", viewType: "schedule" })),
      "schedule repeats");
    for (const kind of ["section", "elevation", "detail", "drafting", "3d"]) {
      assert.ok(S.addViewport(a.id, vpInput({ viewId: `v-${kind}`, viewType: kind })));
      assert.strictEqual(
        S.addViewport(b.id, vpInput({ viewId: `v-${kind}`, viewType: kind })), null,
        `${kind} refused on second sheet`);
    }
  });

  t("legacy duplicates are reported, not deleted", () => {
    const mk = (id, number) => ({
      id, number, name: number, size: "A1", orientation: "landscape",
      viewports: [{ id: `${id}-vp`, viewId: "view-x", viewType: "plan",
        x: 20, y: 20, width: 100, height: 80, scale: "1:100", detailNumber: 1 }],
      annotations: [], createdAt: 0, updatedAt: 0,
    });
    S.loadSheetsFromProject([mk("s1", "A-101"), mk("s2", "A-201")], []);
    const dupes = S.duplicateViewPlacements();
    assert.strictEqual(dupes.length, 1);
    assert.deepStrictEqual(dupes[0].placements.map((p) => p.sheetNumber), ["A-101", "A-201"]);
    assert.strictEqual(S.listSheets().length, 2, "nothing deleted");
  });

  t("duplicateSheet keeps legends/schedules, drops model views", () => {
    reset();
    const a = S.createSheet({ number: "A-101", name: "Plans" });
    S.addViewport(a.id, vpInput());
    S.addViewport(a.id, vpInput({ viewId: "leg-1", viewType: "legend" }));
    const copy = S.duplicateSheet(a.id);
    assert.strictEqual(copy.viewports.length, 1);
    assert.strictEqual(copy.viewports[0].viewType, "legend");
    assert.notStrictEqual(copy.viewports[0].id, S.getSheet(a.id).viewports[1].id);
  });

  // ── Detail number editing ─────────────────────────────────────────────
  t("detail number edit validates uniqueness on the sheet", () => {
    reset();
    const a = S.createSheet({ number: "A-101", name: "Plans" });
    const v1 = S.addViewport(a.id, vpInput());
    const v2 = S.addViewport(a.id, vpInput({ viewId: "view-2", detailNumber: 1 }));
    assert.strictEqual(v2.detailNumber, 2, "pinned duplicate renumbered next-free");
    assert.ok(!S.updateViewportChecked(a.id, v2.id, { detailNumber: 1 }).ok);
    assert.ok(S.updateViewportChecked(a.id, v2.id, { detailNumber: 7 }).ok);
    assert.ok(!S.validateDetailNumber(a.id, 0).ok);
    assert.ok(!S.validateDetailNumber(a.id, 1.5).ok);
    assert.ok(S.validateDetailNumber(a.id, 7, v2.id).ok, "own number is fine");
    void v1;
  });

  // ── Rotation ──────────────────────────────────────────────────────────
  t("rotation normalisation and true-north alignment sign", () => {
    assert.strictEqual(V.normalizeViewportRotation(370), 10);
    assert.strictEqual(V.normalizeViewportRotation(-190), 170);
    assert.strictEqual(V.normalizeViewportRotation(180), 180);
    assert.strictEqual(V.normalizeViewportRotation(NaN), 0);
    assert.strictEqual(V.normalizeViewportRotation(undefined), 0);
    // True north 30° clockwise from project north: rotate drawing -30°
    // (counter-clockwise) so true north points up.
    assert.strictEqual(V.trueNorthViewportRotation(30), -30);
    assert.strictEqual(V.trueNorthViewportRotation(-12.5), 12.5);
    assert.strictEqual(V.trueNorthViewportRotation(0), 0);
  });

  t("transform: 90° swaps the content box, centre and scale hold", () => {
    const sheet = { id: "s", number: "A-101", name: "P", size: "A1", orientation: "landscape", viewports: [] };
    const view = { id: "v", name: "Plan", kind: "plan", scale: 100 };
    const scene = { bounds: { minX: 0, minZ: 0, maxX: 10, maxZ: 6 }, layers: {} };
    const base = { id: "vp", viewId: "v", viewType: "plan", x: 20, y: 30, width: 200, height: 100, scale: "1:100", fitMode: "scale" };
    const flat = L.computeViewportTransform(base, sheet, view, scene);
    assert.strictEqual(flat.rotation, 0);
    assert.strictEqual(flat.widthMm, 200);
    const rot = L.computeViewportTransform({ ...base, rotation: 90 }, sheet, view, scene);
    assert.strictEqual(rot.rotation, 90);
    assert.ok(Math.abs(rot.widthMm - 100) < 1e-9, `box w ${rot.widthMm}`);
    assert.ok(Math.abs(rot.heightMm - 200) < 1e-9, `box h ${rot.heightMm}`);
    assert.strictEqual(rot.centerX, 120);
    assert.strictEqual(rot.centerY, 80);
    assert.strictEqual(rot.scaleDenom, 100, "paper scale unchanged by rotation");
    const rot270 = L.computeViewportTransform({ ...base, rotation: -90 }, sheet, view, scene);
    assert.strictEqual(rot270.rotation, -90);
    assert.ok(Math.abs(rot270.widthMm - 100) < 1e-9);
    // Arbitrary angle with a filling solution: box fits inside the rect
    // when rotated. (At 30° on a 2:1 rect no axis-aligned box fills it;
    // the fallback is the rect itself and the clip trims corners.)
    const box = L.rotatedContentBox(200, 100, 10);
    const c = Math.abs(Math.cos(Math.PI / 18)), s = Math.abs(Math.sin(Math.PI / 18));
    assert.ok(box.widthMm * c + box.heightMm * s <= 200 + 1e-6);
    assert.ok(box.widthMm * s + box.heightMm * c <= 100 + 1e-6);
    assert.deepStrictEqual(L.rotatedContentBox(200, 100, 30),
      { widthMm: 200, heightMm: 100 }, "no filling box -> rect fallback");
    // Content fit at 45° still fits the drawing inside the rect.
    const fit45 = L.computeViewportTransform(
      { ...base, rotation: 45, fitMode: "content" }, sheet, view, scene);
    const drawnW = (10 * 1.08 * 1000) / fit45.scaleDenom;
    const drawnH = (6 * 1.08 * 1000) / fit45.scaleDenom;
    const k = Math.SQRT1_2;
    assert.ok(drawnW * k + drawnH * k <= 200 + 1, "rotated drawing fits width");
    assert.ok(drawnW * k + drawnH * k <= 100 + 1 || drawnH * k + drawnW * k <= 100 + 1);
  });

  await ta("PDF rotation emits a clockwise cm matrix about the centre", async () => {
    const { doc, regular, bold } = await PDF.createPdfDocument();
    const page = doc.addPage([595, 842]);
    const scene = {
      bounds: { minX: 0, minZ: 0, maxX: 10, maxZ: 10 }, generatedAt: 0,
      layers: {
        below: [], grid: [], overhead: [], cut: [], symbols: [], annotation: [],
        project: [{
          kind: "line", x1: 0, z1: 0, x2: 10, z2: 0,
          stroke: { color: "#000000", widthPt: 0.5, dash: null },
        }],
      },
    };
    PDF.drawScene2DToPdf(page, regular, bold, scene, 2, 100, 200,
      { x: 50, y: 150, w: 200, h: 100 }, undefined, null,
      { degClockwise: 90, centerXPt: 150, centerYPt: 200 });
    const bytes = await doc.save({ useObjectStreams: false });
    const raw = Buffer.from(bytes).toString("latin1");
    let text = "";
    const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      const data = Buffer.from(m[1], "latin1");
      try { text += zlib.inflateSync(data).toString("latin1"); }
      catch { text += data.toString("latin1"); }
    }
    // 90° clockwise in y-up space: a=0 b=-1 c=1 d=0, e=cx-cy=-50, f=cy+cx=350.
    const cm = /(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) cm/g;
    let found = null, foundAt = -1;
    while ((m = cm.exec(text)) !== null) {
      const nums = m.slice(1).map(Number);
      if (Math.abs(nums[0]) < 1e-6 && Math.abs(nums[1] + 1) < 1e-6
        && Math.abs(nums[2] - 1) < 1e-6 && Math.abs(nums[3]) < 1e-6) {
        found = nums; foundAt = m.index;
      }
    }
    assert.ok(found, "rotation cm present");
    assert.ok(Math.abs(found[4] + 50) < 0.01 && Math.abs(found[5] - 350) < 0.01,
      `centre held: e=${found[4]} f=${found[5]}`);
    // Clip (W n) is emitted before the rotation matrix.
    const clipAt = text.search(/\nW\n/);
    assert.ok(clipAt >= 0 && clipAt < foundAt, "clip before rotate");
  });

  // ── Snapping / align / distribute ─────────────────────────────────────
  t("snap: edges/centres/margins/grid with guides, threshold respected", () => {
    const others = [{ x: 100, y: 50, w: 80, h: 60 }];
    // Left edge 2mm from other's left edge -> snaps, guide at 100.
    let r = P.snapViewportRect({ x: 102, y: 200, w: 50, h: 40 }, others);
    assert.strictEqual(r.rect.x, 100);
    assert.deepStrictEqual(r.guides, [{ axis: "x", at: 100, kind: "edge" }]);
    // Centre alignment.
    r = P.snapViewportRect({ x: 114, y: 200, w: 50, h: 40 }, others);
    assert.strictEqual(r.rect.x + 25, 140, "centres align");
    assert.strictEqual(r.guides[0].kind, "center");
    // Beyond threshold: no snap, no guides.
    r = P.snapViewportRect({ x: 110, y: 200, w: 50, h: 40 }, others);
    assert.strictEqual(r.rect.x, 110);
    assert.strictEqual(r.guides.length, 0);
    // Margin target + guide grid.
    r = P.snapViewportRect({ x: 22, y: 48, w: 50, h: 40 }, [],
      { targetsX: [{ at: 20, kind: "margin" }], gridMm: 25 });
    assert.strictEqual(r.rect.x, 20);
    assert.strictEqual(r.rect.y, 50, "top edge snaps to 25mm grid");
    assert.ok(r.guides.some((g) => g.kind === "grid" && g.at === 50));
  });

  t("snap resize: moving edge snaps, anchor stays", () => {
    const others = [{ x: 200, y: 50, w: 80, h: 60 }];
    const r = P.snapResizeRect({ x: 20, y: 20, w: 178, h: 100 }, "se", others);
    assert.strictEqual(r.rect.x, 20);
    assert.strictEqual(r.rect.w, 180, "right edge snapped to 200");
    assert.ok(r.guides.some((g) => g.axis === "x" && g.at === 200));
    const nw = P.snapResizeRect({ x: 198, y: 20, w: 100, h: 100 }, "nw", others);
    assert.strictEqual(nw.rect.x, 200);
    assert.strictEqual(nw.rect.w, 98, "right edge anchored");
  });

  t("align and distribute arithmetic", () => {
    const rect = { x: 60, y: 90, w: 50, h: 40 };
    assert.strictEqual(P.alignViewportRect(rect, [{ x: 20, y: 30, w: 50, h: 40 }], "left", 20).x, 20);
    assert.strictEqual(P.alignViewportRect(rect, [], "top", 20).y, 20, "margin fallback");
    const three = [
      { x: 0, y: 0, w: 50, h: 40 },
      { x: 70, y: 10, w: 50, h: 40 },
      { x: 200, y: 20, w: 50, h: 40 },
    ];
    const dist = P.distributeViewportRects(three, "horizontal");
    assert.deepStrictEqual(dist.map((r) => r.x), [0, 100, 200], "equal 50mm gaps");
    assert.deepStrictEqual(
      P.distributeViewportRects(three.slice(0, 2), "horizontal").map((r) => r.x),
      [0, 70], "fewer than three unchanged");
    const distV = P.distributeViewportRects(
      three.map((r) => ({ ...r, y: r.x })), "vertical");
    assert.deepStrictEqual(distV.map((r) => r.y), [0, 100, 200]);
  });

  // ── Persistence ───────────────────────────────────────────────────────
  t("viewport types + rotation/overrides persist save/load + mirror", () => {
    reset();
    const a = S.createSheet({ number: "A-101", name: "Plans" });
    const vp = S.addViewport(a.id, vpInput({ rotation: 370 }));
    assert.strictEqual(vp.rotation, 10, "rotation normalised on add");
    S.updateViewport(a.id, vp.id, { titleStyle: "none", showScaleBar: false });
    const snap = S.getSheetsForSave();
    assert.ok(Array.isArray(snap.viewportTypes) && snap.viewportTypes.length >= 3);
    S.loadSheetsFromProject([], []);
    S.loadSheetsFromProject(snap.sheets, snap.titleblocks, snap.viewportTypes);
    const back = S.getSheet(a.id).viewports[0];
    assert.strictEqual(back.rotation, 10);
    assert.strictEqual(back.titleStyle, "none");
    assert.strictEqual(back.viewportTypeId, "vp-type-standard");
    assert.ok(S.getViewportType("vp-type-presentation"));
    const mirror = JSON.parse(store.get("obs.sheets.v1"));
    assert.ok(Array.isArray(mirror.viewportTypes), "session mirror carries types");
    // Legacy project (no viewportTypes) seeds and resolves Standard.
    S.loadSheetsFromProject(snap.sheets, snap.titleblocks, undefined);
    assert.strictEqual(S.listViewportTypes().length, 3);
  });

  // ── Static surface pins ───────────────────────────────────────────────
  t("all drawers honour style + rotation (static pins)", () => {
    const composer = read("src/modules/sheets/sheet-composer.ts");
    const pdf = read("src/modules/export/sheet-pdf.ts");
    const batch = read("src/modules/export/batch-plotter.ts");
    const panel = read("src/features/sheets-2d-panel.ts");
    for (const [name, src] of [["composer", composer], ["pdf", pdf], ["batch", batch], ["panel", panel]]) {
      assert.ok(src.includes("resolveViewportStyle"), `${name} resolves type style`);
      assert.ok(src.includes("style.titleStyle"), `${name} caption style`);
      assert.ok(src.includes("style.showScaleBar"), `${name} scale bar toggle`);
      assert.ok(src.includes("style.borderStyle"), `${name} border style`);
    }
    assert.ok(composer.includes("rotate(${tf.rotation}"), "composer rotates content");
    assert.ok(pdf.includes("degClockwise: tf.rotation"), "pdf rotates content");
    assert.ok(batch.includes("degClockwise: tf.rotation"), "batch rotates content");
    assert.ok(panel.includes("rotate(${tf.rotation}"), "panel rotates content");
  });

  t("panel UI: type controls, activation, guides, align/distribute", () => {
    const panel = read("src/features/sheets-2d-panel.ts");
    for (const label of [
      "Edit VP Type", "New VP Type", "Duplicate VP Type", "Delete VP Type",
      "Viewport Properties", "Activate View", "Align True North",
      "Guide Grid: 10 mm", "Align Left", "Align Top",
      "Distribute H", "Distribute V",
    ]) {
      assert.ok(panel.includes(label), `control: ${label}`);
    }
    assert.ok(panel.includes("activateViewport(vp)"), "dblclick activates");
    assert.ok(panel.includes("editSheetNoteText"), "note dblclick still edits");
    assert.ok(panel.includes("data-guide-grid"), "guide grid drawn");
    assert.ok(panel.includes("data-guide"), "live guides drawn");
    assert.ok(panel.includes("ev.altKey"), "Alt disables snap");
    assert.ok(panel.includes("obs.sheetGuideGridMm"), "guide grid persisted");
    assert.ok(panel.includes("validateDetailNumber"), "detail edit validated");
    assert.ok(panel.includes("updateView(viewDef.id, { scale: denom })"),
      "scale edit updates view in paper-scale fit");
  });

  t("canonical panel: viewport remove, guard message (Wave 4 facade)", () => {
    // The second panel that carried rm-vp rows is retired; viewport
    // removal and the one-sheet guard live in the canonical panel.
    const facade = read("src/features/sheets-panel.ts");
    assert.ok(facade.includes("toggleSheets2dPanel"), "facade delegates");
    const panel = read("src/features/sheets-2d-panel.ts");
    assert.ok(panel.includes("removeViewport(currentSheetId, selectedVpId)"),
      "Delete Viewport removes");
    assert.ok(panel.includes("duplicatePlacementMessage(viewDef.name, viewId)"),
      "add-vp names existing placement");
    assert.ok(panel.includes("findFreeViewportSpot"), "add-vp uses free spot");
  });

  t("projects persistence carries viewportTypes", () => {
    const projects = read("src/modules/projects/projects.ts");
    assert.ok(projects.includes("current.viewportTypes = snap.viewportTypes"));
    assert.ok(projects.includes("doc.viewportTypes"));
    const types = read("src/modules/projects/types.ts");
    assert.ok(types.includes("viewportTypes?: ViewportTypeDef[]"));
    assert.ok(types.includes("rotation?: number"));
  });

  t("the view picker defaults to the view the user is looking at", () => {
    const panel = read("src/features/sheets-2d-panel.ts");
    // It used to default to views[0]. A level can carry more than one plan view
    // with the same name (a seeded "Level 0 Plan" beside the level's own), so
    // the placed viewport drew a view the plan canvas was not on: the sheet
    // kept the walls and the grid bubbles and silently lost the matchline.
    assert.ok(panel.includes('import { getActiveViewIdForDialogs } from "../modules/view-templates/active-view";'));
    assert.ok(panel.includes("const activeView = getActiveViewIdForDialogs();"));
    assert.ok(panel.includes("const fallback = activeView && allValues.includes(activeView) ? activeView : allValues[0];"));
    assert.ok(panel.includes("viewPicker.value = allValues.includes(prevPickerValue) ? prevPickerValue : fallback;"));
    assert.ok(!panel.includes("prevPickerValue) ? prevPickerValue : allValues[0];"), "the picker must not fall back to views[0] while a view is active");
  });

  console.log(`\nbatch6-wave2: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
