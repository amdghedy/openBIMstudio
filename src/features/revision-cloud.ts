// BIM-style revisions + revision clouds.
//
// The UI in this file (Revision Settings panel, Annotate > Revision Cloud
// placement) used to keep its own localStorage copy (`obs.revisions.v1`)
// while the titleblock, the sheet register and the sheet PDF read the
// production store in modules/revisions/model.ts (`obs.revisions.records.v2`).
// A revision created in the panel therefore never reached a sheet, and a
// cloud placed here never rendered anywhere. This file now delegates all
// storage to the production store; the v1 keys are migrated once on setup
// when the v2 store is empty, then removed.

import { ctx } from "../core/context";
import { registerCommand } from "./command-palette";
import { confirmDialog } from "./form-modal";
import {
  listAllRevisions,
  listAllClouds,
  addRevisionRecord,
  updateRevisionRecord,
  updateRevisionRecordChecked,
  removeRevisionRecord,
  addRevisionCloudDef,
  removeCloudDef,
  updateCloudDef,
  assignCloud,
  replaceAllRevisions,
  onRevisionStoreChange,
  countCloudsForRevision,
  formatRevisionLabel,
  getRevisionSettings,
  nextRevisionLabel,
  revisionShortLabel,
  setRevisionSettings,
  type RevisionNumberingScheme,
  type RevisionRecord,
  type RevisionCloudDef,
  type RevisionSettings,
  type RevisionStatus,
} from "../modules/revisions/model";
import { listViews, getView } from "../modules/views/store";
import { listSheets, getSheet } from "../modules/sheets/sheets";

export interface RevisionEntry {
  id: string;
  sequence: number;
  sequenceLabel: string;
  description: string;
  date: string;
  issuedTo: string;
  issuedBy: string;
  checkedBy: string;
  approvedBy: string;
  status: RevisionStatus;
  sheetIds: string[];
  visible: boolean;
}

export interface RevCloud {
  id: string;
  revisionId: string;
  points: [number, number][];
  viewId: string | null;
}

const STORAGE_REV_LEGACY = "obs.revisions.v1";
const STORAGE_CLOUD_LEGACY = "obs.revisionClouds.v1";

function toEntry(r: RevisionRecord): RevisionEntry {
  return {
    id: r.id,
    sequence: r.sequence,
    sequenceLabel: r.sequenceLabel,
    description: r.description,
    date: r.date,
    issuedTo: r.issuedTo,
    issuedBy: r.issuedBy,
    checkedBy: r.checkedBy,
    approvedBy: r.approvedBy,
    status: r.status,
    sheetIds: [...r.sheetIds],
    visible: r.visible !== false,
  };
}

function toCloud(c: RevisionCloudDef): RevCloud {
  return { id: c.id, revisionId: c.revisionId, points: c.points, viewId: c.viewId };
}

export function listRevisions(): RevisionEntry[] {
  return listAllRevisions().map(toEntry);
}

export function listClouds(): RevCloud[] {
  return listAllClouds().map(toCloud);
}

export function onRevisionsChange(cb: () => void): () => void {
  return onRevisionStoreChange(cb);
}

export function addRevision(partial?: Partial<RevisionEntry>): RevisionEntry {
  const rec = addRevisionRecord({
    sequence: partial?.sequence,
    sequenceLabel: partial?.sequenceLabel,
    description: partial?.description,
    date: partial?.date,
    issuedTo: partial?.issuedTo,
    issuedBy: partial?.issuedBy,
    checkedBy: partial?.checkedBy,
    approvedBy: partial?.approvedBy,
    status: partial?.status,
    sheetIds: partial?.sheetIds,
    visible: partial?.visible,
  });
  return toEntry(rec);
}

export function updateRevision(id: string, patch: Partial<RevisionEntry>): boolean {
  return updateRevisionRecord(id, patch);
}

export function removeRevision(id: string): void {
  removeRevisionRecord(id);
}

/**
 * Place a cloud in a specific view. A cloud with no view is wrong data
 * waiting to happen — it used to render in every view and on every
 * sheet — so placement without a view (explicit, or the plan view
 * currently on screen) refuses instead of guessing.
 */
export function placeCloud(
  revisionId: string,
  points: [number, number][],
  viewId?: string | null,
): RevCloud | null {
  if (!points || points.length < 3) return null;
  let boundView = viewId ?? null;
  if (!boundView) {
    try {
      const pv = (ctx.features as Record<string, unknown>).planView as
        | { currentViewId?: () => string; annotationViewId?: () => string }
        | undefined;
      // Clouds are annotation records: on a dependent view they bind
      // to the primary's set, where every surface reads them.
      boundView = typeof pv?.annotationViewId === "function"
        ? pv.annotationViewId()
        : typeof pv?.currentViewId === "function" ? pv.currentViewId() : null;
    } catch { boundView = null; }
  }
  if (!boundView) return null;
  const c = addRevisionCloudDef({ revisionId, points, viewId: boundView, sheetId: null });
  return toCloud(c);
}

export function removeCloud(id: string): void {
  removeCloudDef(id);
}

/**
 * One-time migration of the legacy v1 store (used by this panel before the
 * unification) into the production v2 store. Runs only when the v2 store
 * is empty and v1 data exists; the v1 keys are removed after a successful
 * import so the migration never runs twice and never resurrects old data.
 */
export function migrateLegacyRevisionStore(): { revisions: number; clouds: number } {
  if (listAllRevisions().length > 0 || listAllClouds().length > 0) {
    return { revisions: 0, clouds: 0 };
  }
  let legacyRevs: unknown = null;
  let legacyClouds: unknown = null;
  try {
    legacyRevs = JSON.parse(localStorage.getItem(STORAGE_REV_LEGACY) || "null");
    legacyClouds = JSON.parse(localStorage.getItem(STORAGE_CLOUD_LEGACY) || "null");
  } catch {
    return { revisions: 0, clouds: 0 };
  }
  if (!Array.isArray(legacyRevs) && !Array.isArray(legacyClouds)) {
    return { revisions: 0, clouds: 0 };
  }
  const revs: RevisionRecord[] = [];
  if (Array.isArray(legacyRevs)) {
    for (const raw of legacyRevs) {
      if (!raw || typeof raw !== "object") continue;
      const r = raw as Record<string, unknown>;
      if (typeof r.id !== "string" || typeof r.sequence !== "number") continue;
      revs.push({
        id: r.id,
        sequence: r.sequence,
        sequenceLabel: `Rev ${String(r.sequence).padStart(2, "0")}`,
        description: typeof r.description === "string" ? r.description : "",
        date: typeof r.date === "string" ? r.date : new Date().toISOString().slice(0, 10),
        issuedTo: typeof r.issuedTo === "string" ? r.issuedTo : "",
        issuedBy: typeof r.issuedBy === "string" ? r.issuedBy : "",
        checkedBy: "",
        approvedBy: "",
        status: "draft",
        sheetIds: [],
        elementIds: [],
        visible: r.visible !== false,
      });
    }
  }
  const clouds: RevisionCloudDef[] = [];
  if (Array.isArray(legacyClouds)) {
    for (const raw of legacyClouds) {
      if (!raw || typeof raw !== "object") continue;
      const c = raw as Record<string, unknown>;
      if (typeof c.id !== "string" || typeof c.revisionId !== "string") continue;
      if (!Array.isArray(c.points) || c.points.length < 3) continue;
      clouds.push({
        id: c.id,
        revisionId: c.revisionId,
        points: c.points as [number, number][],
        viewId: typeof c.viewId === "string" ? c.viewId : null,
        sheetId: null,
      });
    }
  }
  if (!revs.length && !clouds.length) return { revisions: 0, clouds: 0 };
  replaceAllRevisions(revs, clouds);
  try {
    localStorage.removeItem(STORAGE_REV_LEGACY);
    localStorage.removeItem(STORAGE_CLOUD_LEGACY);
  } catch { /* ignore */ }
  return { revisions: revs.length, clouds: clouds.length };
}

export async function beginCloudPlacement(): Promise<void> {
  const visible = listRevisions().filter(function (r) { return r.visible; });
  if (!visible.length) {
    const ok = await confirmDialog(
      "Revision cloud",
      `No revisions defined. Create ${nextRevisionLabel()} now?`,
    );
    if (!ok) return;
    addRevision({ description: "Initial revision" });
  }
  const visibleNow = listRevisions().filter(function (r) { return r.visible; });
  const active = visibleNow[visibleNow.length - 1];
  if (!active) return;

  const pv = (ctx.features as Record<string, unknown>).planView as
    | {
        beginPolygonCapture?: (
          kind: string,
          onComplete: (pts: [number, number][], viewId?: string) => void,
        ) => boolean;
      }
    | undefined;
  if (!pv || typeof pv.beginPolygonCapture !== "function") {
    // No capture surface: say so and place nothing. The old fallback
    // silently dropped a fixed 5x3 m rectangle at the origin, bound to
    // no view, so it appeared in every view and on every sheet.
    window.dispatchEvent(new CustomEvent("obs-toast", {
      detail: {
        message: "Revision cloud not placed: the plan view is not available for polygon capture.",
        kind: "error",
      },
    }));
    return;
  }

  window.dispatchEvent(new CustomEvent("obs-toast", {
    detail: {
      message: active.sequenceLabel + " - click 3+ points around the change, then click the first point or press Enter to close. Esc cancels.",
      kind: "info",
    },
  }));

  const started = pv.beginPolygonCapture(
    "revision-cloud",
    function (pts: [number, number][], viewId?: string) {
      const cloud = placeCloud(active.id, pts, viewId ?? null);
      window.dispatchEvent(new CustomEvent("obs-toast", {
        detail: cloud
          ? { message: "Revision cloud placed in this view.", kind: "success" }
          : { message: "Revision cloud not placed: no view to bind it to.", kind: "error" },
      }));
    },
  );
  if (!started) {
    window.dispatchEvent(new CustomEvent("obs-toast", {
      detail: {
        message: "Revision cloud not placed: polygon capture could not start.",
        kind: "error",
      },
    }));
  }
}

const REVISION_STATUS_OPTIONS: Array<[RevisionStatus, string]> = [
  ["draft", "Draft"],
  ["for-review", "For review"],
  ["for-approval", "For approval"],
  ["issued-for-construction", "Issued for construction"],
  ["as-built", "As-built"],
  ["superseded", "Superseded"],
];

function revToast(message: string, kind: "success" | "error" = "success"): void {
  window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message, kind } }));
}

/**
 * Revision Settings (Batch 6 Wave 3, audit 60): the numbering scheme
 * (numeric / alpha / custom-prefix, start, pad, apply-to-existing),
 * and per revision the full issue record — label (unique), date,
 * issued to/by, checked, approved, status, visibility and sheet
 * scope — plus delete with a cloud-count warning. Every edit goes
 * through the checked store path; a refusal is shown and reverted,
 * never half-applied.
 */
export function openRevisionPanel(): void {
  const ov = document.createElement("div");
  ov.style.cssText = "position:fixed;inset:0;z-index:9500;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center";
  const card = document.createElement("div");
  card.style.cssText = "background:#1b1c26;border:1px solid #34353f;border-radius:10px;padding:16px;width:880px;max-width:96vw;max-height:88vh;overflow:auto;color:#e2e8f0;font:12px system-ui";
  const closeFn = function () { ov.remove(); };
  ov.onmousedown = function (e) { if (e.target === ov) closeFn(); };

  const inputCss = "padding:3px 6px;background:#0e1017;border:1px solid #34353f;border-radius:4px;color:#e2e8f0;font-size:11px;min-width:0";
  const labelCss = "font-size:10px;color:#6b7280;text-transform:uppercase;display:block;margin-bottom:2px";

  const render = function () {
    const scrollTop = card.scrollTop;
    const revisions = listAllRevisions()
      .slice().sort((a, b) => a.sequence - b.sequence);
    const clouds = listClouds();
    const settings = getRevisionSettings();
    const sheets = listSheets();
    const hiddenCount = revisions.filter((r) => r.visible === false).length;
    card.innerHTML = "";

    const head = document.createElement("div");
    head.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:10px";
    head.innerHTML = '<b style="font-size:14px">Revision Settings</b>';
    const closeBtn = document.createElement("button");
    closeBtn.textContent = "x";
    closeBtn.style.cssText = "padding:4px 10px;background:transparent;color:#94a3b8;border:1px solid #34353f;border-radius:5px;cursor:pointer";
    closeBtn.onclick = closeFn;
    head.appendChild(closeBtn);
    card.appendChild(head);

    // ── Numbering scheme ──────────────────────────────────────────
    const schemeBox = document.createElement("div");
    schemeBox.style.cssText = "border:1px solid #34353f;border-radius:8px;padding:10px;margin-bottom:12px";
    const schemeTitle = document.createElement("div");
    schemeTitle.style.cssText = "font-weight:700;margin-bottom:8px";
    schemeTitle.textContent = "Numbering scheme";
    schemeBox.appendChild(schemeTitle);
    const schemeRow = document.createElement("div");
    schemeRow.style.cssText = "display:flex;gap:10px;flex-wrap:wrap;align-items:end";

    const mkField = (label: string, el: HTMLElement): HTMLElement => {
      const wrap = document.createElement("label");
      wrap.innerHTML = `<span style="${labelCss}">${label}</span>`;
      wrap.appendChild(el);
      return wrap;
    };
    const schemeSel = document.createElement("select");
    schemeSel.style.cssText = inputCss;
    schemeSel.title = "Revision numbering scheme";
    for (const [value, text] of [
      ["numeric", "Numeric (Rev 01)"],
      ["alpha", "Alphabetic (Rev A)"],
      ["custom-prefix", "Custom prefix (P01)"],
    ] as Array<[RevisionNumberingScheme, string]>) {
      const o = document.createElement("option");
      o.value = value; o.textContent = text;
      o.selected = settings.scheme === value;
      schemeSel.appendChild(o);
    }
    const prefixInput = document.createElement("input");
    prefixInput.style.cssText = inputCss + ";width:56px";
    prefixInput.value = settings.prefix ?? "";
    prefixInput.placeholder = "P";
    prefixInput.title = "Prefix for the custom-prefix scheme";
    const startInput = document.createElement("input");
    startInput.type = "number";
    startInput.style.cssText = inputCss + ";width:64px";
    startInput.value = String(settings.startAt ?? 1);
    startInput.title = "Label value of the first revision";
    const padInput = document.createElement("input");
    padInput.type = "number";
    padInput.style.cssText = inputCss + ";width:52px";
    padInput.value = String(settings.pad ?? 2);
    padInput.title = "Zero-pad width (numeric / custom prefix)";
    const applyExisting = document.createElement("input");
    applyExisting.type = "checkbox";
    const applyWrap = document.createElement("label");
    applyWrap.style.cssText = "display:flex;gap:6px;align-items:center;font-size:11px;color:#cbd5e1";
    applyWrap.append(applyExisting,
      document.createTextNode("Apply to existing revisions (regenerate labels)"));
    const preview = document.createElement("span");
    preview.style.cssText = "font-size:11px;color:#94a3b8";
    const readScheme = (): RevisionSettings => ({
      scheme: schemeSel.value as RevisionNumberingScheme,
      prefix: prefixInput.value,
      startAt: Number(startInput.value),
      pad: Number(padInput.value),
    });
    const refreshPreview = () => {
      const nextSeq = revisions.length
        ? Math.max(...revisions.map((r) => r.sequence)) + 1 : 1;
      preview.textContent =
        `Next revision: ${formatRevisionLabel(readScheme(), nextSeq)}`;
      prefixInput.disabled = schemeSel.value !== "custom-prefix";
      padInput.disabled = schemeSel.value === "alpha";
    };
    schemeSel.onchange = refreshPreview;
    prefixInput.oninput = refreshPreview;
    startInput.oninput = refreshPreview;
    padInput.oninput = refreshPreview;
    const applyBtn = document.createElement("button");
    applyBtn.textContent = "Apply scheme";
    applyBtn.style.cssText = "padding:6px 12px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600";
    applyBtn.onclick = () => {
      const result = setRevisionSettings(readScheme(), {
        applyToExisting: applyExisting.checked,
      });
      revToast(applyExisting.checked
        ? `Scheme applied — ${result.relabelled} label(s) regenerated`
        : "Scheme applied to future revisions");
      render();
    };
    schemeRow.append(
      mkField("Scheme", schemeSel),
      mkField("Prefix", prefixInput),
      mkField("Start at", startInput),
      mkField("Pad", padInput),
      applyWrap, applyBtn, preview,
    );
    schemeBox.appendChild(schemeRow);
    const schemeHint = document.createElement("div");
    schemeHint.style.cssText = "margin-top:6px;font-size:10.5px;color:#6b7280";
    schemeHint.textContent =
      "Sequence stays the integer order; only labels change. "
      + "Applying to existing revisions replaces custom labels.";
    schemeBox.appendChild(schemeHint);
    card.appendChild(schemeBox);
    refreshPreview();

    if (hiddenCount) {
      const note = document.createElement("div");
      note.style.cssText = "margin-bottom:8px;font-size:11px;color:#f59e0b";
      note.textContent =
        `${hiddenCount} hidden revision(s) — kept, but excluded from tables, clouds, register and history.`;
      card.appendChild(note);
    }

    // ── Per-revision issue record ─────────────────────────────────
    const patchRevision = (
      id: string, patch: Partial<RevisionRecord>,
    ): void => {
      const result = updateRevisionRecordChecked(id, patch);
      if (!result.ok) {
        revToast(result.error ?? "Revision update refused", "error");
      }
      render();
    };

    for (const r of revisions) {
      const box = document.createElement("div");
      box.style.cssText = "border:1px solid #2a2b36;border-radius:8px;padding:8px 10px;margin:6px 0"
        + (r.visible === false ? ";opacity:.65" : "");
      const grid = document.createElement("div");
      grid.style.cssText = "display:grid;grid-template-columns:86px 1.6fr 118px 1fr 1fr;gap:8px;align-items:end";
      const mkInput = (
        value: string, title: string,
        onChange: (v: string) => void, type = "text",
      ): HTMLInputElement => {
        const input = document.createElement("input");
        input.type = type;
        input.value = value;
        input.title = title;
        input.style.cssText = inputCss + ";width:100%;box-sizing:border-box";
        input.onchange = () => onChange(input.value);
        return input;
      };
      grid.append(
        mkField(`Label (seq ${r.sequence})`,
          mkInput(r.sequenceLabel, "Revision label (unique)",
            (v) => patchRevision(r.id, { sequenceLabel: v }))),
        mkField("Description",
          mkInput(r.description, "Description",
            (v) => patchRevision(r.id, { description: v }))),
        mkField("Date",
          mkInput(r.date, "Revision date",
            (v) => patchRevision(r.id, { date: v }), "date")),
        mkField("Issued to",
          mkInput(r.issuedTo, "Issued to",
            (v) => patchRevision(r.id, { issuedTo: v }))),
        mkField("Issued by",
          mkInput(r.issuedBy, "Issued by",
            (v) => patchRevision(r.id, { issuedBy: v }))),
      );
      box.appendChild(grid);

      const grid2 = document.createElement("div");
      grid2.style.cssText = "display:grid;grid-template-columns:1fr 1fr 1.2fr auto auto;gap:8px;align-items:end;margin-top:6px";
      const statusSel = document.createElement("select");
      statusSel.style.cssText = inputCss + ";width:100%";
      statusSel.title = "Revision status";
      for (const [value, text] of REVISION_STATUS_OPTIONS) {
        const o = document.createElement("option");
        o.value = value; o.textContent = text;
        o.selected = r.status === value;
        statusSel.appendChild(o);
      }
      statusSel.onchange = () =>
        patchRevision(r.id, { status: statusSel.value as RevisionStatus });
      const visibleBox = document.createElement("input");
      visibleBox.type = "checkbox";
      visibleBox.checked = r.visible !== false;
      visibleBox.title = "Visible in tables, clouds and register";
      visibleBox.onchange = () =>
        patchRevision(r.id, { visible: visibleBox.checked });
      const visibleWrap = document.createElement("label");
      visibleWrap.style.cssText = "display:flex;gap:6px;align-items:center;font-size:11px";
      visibleWrap.append(visibleBox, document.createTextNode("Visible"));
      const delBtn = document.createElement("button");
      delBtn.textContent = "Delete";
      delBtn.style.cssText = "padding:4px 10px;background:transparent;color:#fca5a5;border:1px solid rgba(239,68,68,.4);border-radius:4px;cursor:pointer";
      delBtn.onclick = () => {
        const cloudCount = countCloudsForRevision(r.id);
        void confirmDialog(
          "Delete revision",
          `Delete ${r.sequenceLabel} (${r.description})?`
            + (cloudCount
              ? ` Its ${cloudCount} revision cloud(s) will be deleted too.`
              : ""),
        ).then((ok) => {
          if (!ok) return;
          removeRevision(r.id);
          revToast(`${r.sequenceLabel} deleted`);
          render();
        });
      };
      grid2.append(
        mkField("Checked by",
          mkInput(r.checkedBy, "Checked by",
            (v) => patchRevision(r.id, { checkedBy: v }))),
        mkField("Approved by",
          mkInput(r.approvedBy, "Approved by",
            (v) => patchRevision(r.id, { approvedBy: v }))),
        mkField("Status", statusSel),
        visibleWrap,
        delBtn,
      );
      box.appendChild(grid2);

      // Sheet scope: project-wide (empty sheetIds) or selected sheets.
      const scopeRow = document.createElement("div");
      scopeRow.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap";
      const scopeSel = document.createElement("select");
      scopeSel.style.cssText = inputCss;
      scopeSel.title = "Sheets this revision covers";
      for (const [value, text] of [
        ["all", "Scope: all sheets (project-wide)"],
        ["selected", "Scope: selected sheets"],
      ] as const) {
        const o = document.createElement("option");
        o.value = value; o.textContent = text;
        o.selected = (r.sheetIds.length ? "selected" : "all") === value;
        scopeSel.appendChild(o);
      }
      scopeSel.onchange = () => {
        if (scopeSel.value === "all") {
          patchRevision(r.id, { sheetIds: [] });
        } else if (!r.sheetIds.length && sheets.length) {
          // Seed with the first sheet so "selected" is never an
          // empty list that secretly means project-wide.
          patchRevision(r.id, { sheetIds: [sheets[0].id] });
        } else {
          render();
        }
      };
      scopeRow.appendChild(scopeSel);
      if (r.sheetIds.length) {
        for (const sheet of sheets) {
          const wrap = document.createElement("label");
          wrap.style.cssText = "display:flex;gap:4px;align-items:center;font-size:11px;color:#cbd5e1";
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = r.sheetIds.includes(sheet.id);
          cb.onchange = () => {
            const next = cb.checked
              ? [...r.sheetIds, sheet.id]
              : r.sheetIds.filter((id) => id !== sheet.id);
            if (!next.length) {
              revToast(
                "A selected-sheets revision needs at least one sheet — "
                + "choose project-wide scope to cover every sheet.",
                "error",
              );
              render();
              return;
            }
            patchRevision(r.id, { sheetIds: next });
          };
          wrap.append(cb, document.createTextNode(
            `${sheet.number} ${sheet.name}`,
          ));
          scopeRow.appendChild(wrap);
        }
        const stale = r.sheetIds.filter(
          (id) => !sheets.some((sh) => sh.id === id),
        );
        if (stale.length) {
          const warn = document.createElement("span");
          warn.style.cssText = "font-size:10.5px;color:#f59e0b";
          warn.textContent =
            `Also covers ${stale.length} deleted sheet id(s).`;
          scopeRow.appendChild(warn);
        }
      }
      box.appendChild(scopeRow);
      card.appendChild(box);
    }

    const add = document.createElement("button");
    add.textContent = `+ Add Revision (${nextRevisionLabel()})`;
    add.style.cssText = "margin-top:10px;padding:7px 14px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600";
    add.onclick = function () {
      try {
        addRevision();
      } catch (e) {
        revToast(e instanceof Error ? e.message : String(e), "error");
      }
      render();
    };
    card.appendChild(add);

    const hint = document.createElement("div");
    hint.style.cssText = "margin-top:12px;font-size:10.5px;color:#6b7280;line-height:1.5";
    hint.textContent = "Clouds placed: " + clouds.length + ". Use Annotate > Revision Cloud in a plan, or + Cloud in the Sheets panel for a sheet-bound cloud.";
    card.appendChild(hint);

    // Cloud bindings (Batch 5 Wave 4): every cloud listed with where
    // it draws. Legacy unassigned clouds draw nowhere; assign one
    // to a view or a sheet here. Assigning interprets the stored
    // points in the target frame (view metres / sheet millimetres)
    // — the original capture frame is not recoverable, so the row
    // says so instead of pretending the outline was drawn there.
    const allClouds = listAllClouds();
    if (allClouds.length) {
      const head2 = document.createElement("div");
      head2.style.cssText = "margin-top:14px;font-size:11px;font-weight:700;color:#e2e8f0";
      head2.textContent = "Revision clouds";
      card.appendChild(head2);
      const labelById = new Map(
        listAllRevisions().map((r) => [r.id, revisionShortLabel(r)]),
      );
      for (const cloud of allClouds) {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;gap:6px;align-items:center;margin:5px 0;flex-wrap:wrap";
        const binding = cloud.viewId
          ? `view "${getView(cloud.viewId)?.name ?? cloud.viewId}"`
          : cloud.sheetId
            ? `sheet "${getSheet(cloud.sheetId)?.number ?? cloud.sheetId}"`
            : "unassigned — draws nowhere";
        const label = document.createElement("span");
        label.style.cssText = "font-size:11px;color:#cbd5e1;min-width:190px";
        label.textContent =
          `Delta ${labelById.get(cloud.revisionId) ?? "?"} cloud · ${binding} · ${cloud.points.length} points`;
        row.appendChild(label);
        const cornerSel = document.createElement("select");
        cornerSel.title = "Delta tag corner";
        cornerSel.style.cssText = inputCss;
        for (const [value, text] of [
          ["ne", "Delta NE"], ["nw", "Delta NW"],
          ["sw", "Delta SW"], ["se", "Delta SE"],
        ] as const) {
          const o = document.createElement("option");
          o.value = value; o.textContent = text;
          o.selected = (cloud.deltaCorner ?? "ne") === value;
          cornerSel.appendChild(o);
        }
        cornerSel.onchange = () => {
          updateCloudDef(cloud.id, {
            deltaCorner: cornerSel.value as "ne" | "nw" | "sw" | "se",
          });
          render();
        };
        row.appendChild(cornerSel);
        if (!cloud.viewId && !cloud.sheetId) {
          const targetSel = document.createElement("select");
          targetSel.title = "Assign this cloud to a view or a sheet";
          targetSel.style.cssText = inputCss;
          const none = document.createElement("option");
          none.value = ""; none.textContent = "Assign to…";
          targetSel.appendChild(none);
          for (const v of listViews()) {
            const o = document.createElement("option");
            o.value = `view:${v.id}`;
            o.textContent = `View: ${v.name}`;
            targetSel.appendChild(o);
          }
          for (const sh of listSheets()) {
            const o = document.createElement("option");
            o.value = `sheet:${sh.id}`;
            o.textContent = `Sheet: ${sh.number} ${sh.name}`;
            targetSel.appendChild(o);
          }
          targetSel.onchange = () => {
            const [kind, id] = targetSel.value.split(/:(.+)/);
            if (!id) return;
            assignCloud(cloud.id,
              kind === "view" ? { viewId: id } : { sheetId: id });
            render();
          };
          row.appendChild(targetSel);
          const warn = document.createElement("span");
          warn.style.cssText = "font-size:10px;color:#f59e0b;flex-basis:100%";
          warn.textContent =
            "Assigning reads the stored points in the target frame "
            + "(view metres / sheet millimetres); check the outline "
            + "afterwards — it may need deleting and re-placing.";
          row.appendChild(warn);
        }
        const del = document.createElement("button");
        del.textContent = "Delete cloud";
        del.style.cssText = "padding:3px 8px;background:transparent;color:#fca5a5;border:1px solid rgba(239,68,68,.4);border-radius:4px;cursor:pointer;font-size:11px";
        del.onclick = () => { removeCloudDef(cloud.id); render(); };
        row.appendChild(del);
        card.appendChild(row);
      }
    }
    card.scrollTop = scrollTop;
  };
  render();
  ov.appendChild(card);
  document.body.appendChild(ov);
}

export function setupRevisionCloud(): void {
  try {
    const migrated = migrateLegacyRevisionStore();
    if (migrated.revisions || migrated.clouds) {
      console.log(`[revision-cloud] migrated ${migrated.revisions} revision(s), ${migrated.clouds} cloud(s) from the legacy store`);
    }
  } catch (e) {
    console.warn("[revision-cloud] legacy migration failed", e);
  }
  try {
    registerCommand({
      id: "annotate.revisionCloud",
      label: "Annotate: Revision Cloud",
      category: "Annotation",
      run: () => beginCloudPlacement(),
    });
    registerCommand({
      id: "annotate.revisions.panel",
      label: "Annotate: Revision Settings...",
      category: "Annotation",
      run: () => openRevisionPanel(),
    });
  } catch (err) {
    console.warn("[revision-cloud] command registration failed", err);
  }

  (ctx.features as any).revisions = {
    list: listRevisions,
    clouds: listClouds,
    add: addRevision,
    update: updateRevision,
    remove: removeRevision,
    placeCloud: placeCloud,
    removeCloud: removeCloud,
    begin: beginCloudPlacement,
    panel: openRevisionPanel,
  };

  console.log("[revision-cloud] ready");
}
