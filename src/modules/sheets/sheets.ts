/**
 * Sheets & Drawing Production — professional documentation engine.
 *
 * Places plan views, 3D views and schedules onto titleblocked sheets.
 * Designed to compete with BIM sheets / Bentley drawing production.
 */
import type {
  CadLayerMappingDef, PrintSetDef, PrintSettingsDef, SheetDef,
  SheetListDef, SheetViewport, TitleblockDef, ViewportTypeDef,
} from "../projects/types";
import { paperSizeMm, normalizePaperId } from "../../core/paper-sizes";
import { region } from "../../core/region";
import { notifyModuleStateChanged } from "../projects/module-state";
import {
  VIEWPORT_TYPE_SEEDS, isViewportBorderStyle, isViewportTitleStyle,
  normalizeViewportRotation, viewportViewCanRepeat,
} from "./viewport-types";
import {
  cloneSheetListDef, defaultSheetListDef, normalizeSheetListDef,
  DEFAULT_SHEET_LIST_ID,
} from "./sheet-list";
import {
  clonePrintSet, clonePrintSettings, normalizePrintSet,
  normalizePrintSettings, printSetNameTaken,
} from "./print-setup";
import {
  cloneCadLayerMapping, normalizeCadLayerMapping,
} from "../export/cad-layer-mapping";
export type {
  CadLayerMappingDef, PrintSetDef, PrintSettingsDef, SheetDef,
  SheetListDef, SheetViewport, TitleblockDef, ViewportTypeDef,
};

const uid = () =>
  (crypto as any).randomUUID?.() ?? `sh-${Date.now()}-${Math.random().toString(16).slice(2)}`;


let sheets: SheetDef[] = [];
let titleblocks: TitleblockDef[] = [];
let viewportTypes: ViewportTypeDef[] = [];
let sheetLists: SheetListDef[] = [];
let printSets: PrintSetDef[] = [];
let printSettings: PrintSettingsDef = normalizePrintSettings(null);
let cadLayerMapping: CadLayerMappingDef = normalizeCadLayerMapping(null);
const listeners = new Set<() => void>();

/**
 * Session mirror so sheets survive a reload even before a project file is
 * saved (same pattern as the views store). Opening a project replaces this
 * mirror with the project's authoritative copy via loadSheetsFromProject().
 */
const STORAGE_KEY = "obs.sheets.v1";

function persist(): void {
  try {
    localStorage.setItem(
      STORAGE_KEY, JSON.stringify({ sheets, titleblocks, viewportTypes, sheetLists, printSets, printSettings, cadLayerMapping }),
    );
  } catch {
    /* storage full / unavailable — the ProjectDoc save path still covers it */
  }
}

function notify() {
  persist();
  for (const fn of listeners) fn();
  // Sheets/titleblocks are project data: a sheet-only edit must mark the
  // project dirty or autosave leaves the stored record stale. projects.ts
  // suppresses this during open/create hydration (loadSheetsFromProject).
  notifyModuleStateChanged();
}

let booted = false;

/** Boot: hydrate the store from the session mirror (no-op when absent/corrupt). */
export function bootSheetsStore(): void {
  if (booted) return;
  booted = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      ensureTitleblockLibrary();
      ensureViewportTypeLibrary();
      ensureSheetListLibrary();
      return;
    }
    const parsed = JSON.parse(raw) as {
      sheets?: SheetDef[]; titleblocks?: TitleblockDef[];
      viewportTypes?: ViewportTypeDef[]; sheetLists?: SheetListDef[];
      printSets?: PrintSetDef[]; printSettings?: PrintSettingsDef;
      cadLayerMapping?: CadLayerMappingDef;
    };
    if (Array.isArray(parsed.sheets)) sheets = parsed.sheets.map((s) => cloneSheet(s));
    if (Array.isArray(parsed.titleblocks)) titleblocks = parsed.titleblocks.map((t) => cloneTitleblock(t));
    if (Array.isArray(parsed.viewportTypes)) {
      viewportTypes = parsed.viewportTypes.map((t) => cloneViewportType(t));
    }
    if (Array.isArray(parsed.sheetLists)) {
      sheetLists = parsed.sheetLists
        .map((d) => normalizeSheetListDef(d))
        .filter((d): d is SheetListDef => !!d);
    }
    if (Array.isArray(parsed.printSets)) {
      printSets = parsed.printSets
        .map((d) => normalizePrintSet(d))
        .filter((d): d is PrintSetDef => !!d);
    }
    printSettings = normalizePrintSettings(parsed.printSettings);
    cadLayerMapping = normalizeCadLayerMapping(parsed.cadLayerMapping);
    dedupeSheetNumbersInPlace();
    ensureTitleblockLibrary();
    ensureViewportTypeLibrary();
    ensureSheetListLibrary();
  } catch {
    ensureTitleblockLibrary();
    ensureViewportTypeLibrary();
    ensureSheetListLibrary();
  }
}

/** Deep-copy a sheet (undo/redo snapshots, save/load). */
export function cloneSheet(s: SheetDef): SheetDef {
  return {
    ...s,
    viewports: (s.viewports ?? []).map((v) => ({ ...v })),
    annotations: (s.annotations ?? []).map((a) => ({ ...a })),
    parameters: s.parameters ? { ...s.parameters } : undefined,
  };
}

/** Deep-copy a titleblock (undo/redo snapshots, save/load). Logo is a string. */
export function cloneTitleblock(t: TitleblockDef): TitleblockDef {
  return { ...t, fields: (t.fields ?? []).map((f) => ({ ...f })) };
}

/** Deep-copy a viewport type (save/load). */
export function cloneViewportType(t: ViewportTypeDef): ViewportTypeDef {
  return { ...t };
}

// ── Unique sheet numbering (Batch 6 Wave 1, audit 55) ─────────────────────
//
// Sheet numbers are unique across the whole set, placeholders included,
// compared trimmed and case-insensitively ("a-101" collides with "A-101").
// API contract, chosen so existing callers keep working:
//   - validateSheetNumber() is the honest check UIs refuse with.
//   - createSheet() never duplicates: an explicit number that is taken is
//     auto-uniquified with a "-2"/"-3" suffix (callers expect a SheetDef,
//     and a throw would break ribbon/browser creation paths).
//   - updateSheetChecked() refuses a duplicate/blank renumber and reports
//     why; updateSheet() delegates and simply does not apply a bad patch
//     (returning false) instead of silently duplicating.

export interface SheetNumberValidation { ok: boolean; error?: string }

export function normalizeSheetNumber(number: string): string {
  return String(number ?? "").trim().toLowerCase();
}

export function validateSheetNumber(
  number: string,
  excludeSheetId?: string,
): SheetNumberValidation {
  const trimmed = String(number ?? "").trim();
  if (!trimmed) return { ok: false, error: "Sheet number cannot be blank." };
  const clash = sheets.find(
    (s) => s.id !== excludeSheetId
      && normalizeSheetNumber(s.number) === normalizeSheetNumber(trimmed),
  );
  if (clash) {
    return {
      ok: false,
      error: `Sheet number "${trimmed}" is already used by "${clash.number} — ${clash.name}".`,
    };
  }
  return { ok: true };
}

/** `desired` when free, else desired-2, desired-3, … (never a duplicate). */
export function uniqueSheetNumber(desired: string, excludeSheetId?: string): string {
  const base = String(desired ?? "").trim() || nextSheetNumber();
  if (validateSheetNumber(base, excludeSheetId).ok) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (validateSheetNumber(candidate, excludeSheetId).ok) return candidate;
  }
}

/**
 * Repair legacy duplicates on load: the first sheet keeps its number,
 * later duplicates are suffixed. Existing data is never dropped.
 */
function dedupeSheetNumbersInPlace(): void {
  const seen = new Set<string>();
  for (const s of sheets) {
    const key = normalizeSheetNumber(s.number);
    if (!key || seen.has(key)) {
      // uniqueSheetNumber checks against the live list, which still holds
      // the duplicates not yet repaired — exclude this sheet itself.
      s.number = uniqueSheetNumber(s.number?.trim() || "A-001", s.id);
    }
    seen.add(normalizeSheetNumber(s.number));
  }
}

export function onSheetsChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function listSheets(): SheetDef[] {
  return sheets.slice().sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
}

/** Point every viewport naming `from` at `to` (seeded duplicate plan
 *  merged into the canonical plan). Returns viewports moved. */
export function rekeySheetViewportViewId(from: string, to: string): number {
  if (from === to) return 0;
  let moved = 0;
  for (const sheet of sheets) {
    for (const vp of sheet.viewports ?? []) {
      if (vp.viewId === from) { vp.viewId = to; moved++; sheet.updatedAt = Date.now(); }
    }
  }
  if (moved) { persist(); notify(); }
  return moved;
}

export function getSheet(id: string): SheetDef | undefined {
  return sheets.find((s) => s.id === id);
}

export function createSheet(
  opts?: Partial<Pick<SheetDef, "number" | "name" | "size" | "orientation" | "placeholder" | "parameters" | "titleblockId">>,
): SheetDef {
  const n = sheets.length + 1;
  const sheet: SheetDef = {
    id: uid(),
    // Explicit numbers are honoured when free and auto-uniquified when
    // taken (see the numbering contract above); no number = next free.
    number: opts?.number?.trim() ? uniqueSheetNumber(opts.number) : nextSheetNumber(),
    name: opts?.name ?? `Sheet ${n}`,
    size: opts?.size ?? defaultSheetSize(),
    orientation: opts?.orientation ?? "landscape",
    placeholder: opts?.placeholder || undefined,
    parameters: opts?.parameters ? { ...opts.parameters } : undefined,
    viewports: [],
    annotations: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  // Attach the requested titleblock, else the library's first type.
  const tb = (opts?.titleblockId && getTitleblock(opts.titleblockId)) || titleblocks[0];
  if (tb) sheet.titleblockId = tb.id;
  sheets.push(sheet);
  notify();
  return sheet;
}

/** Create a placeholder sheet: reserves number/name, no viewports required. */
export function createPlaceholderSheet(
  opts?: Partial<Pick<SheetDef, "number" | "name" | "size" | "orientation" | "parameters" | "titleblockId">>,
): SheetDef {
  return createSheet({ ...opts, placeholder: true });
}

export interface UpdateSheetResult { ok: boolean; error?: string; sheet?: SheetDef }

/**
 * Checked sheet update: refuses a blank/duplicate renumber or an unknown
 * titleblock instead of applying it. UIs surface `error` and keep editing.
 */
export function updateSheetChecked(id: string, patch: Partial<SheetDef>): UpdateSheetResult {
  const s = sheets.find((x) => x.id === id);
  if (!s) return { ok: false, error: "Sheet not found." };
  const next: Partial<SheetDef> = { ...patch };
  if (next.number !== undefined) {
    const v = validateSheetNumber(next.number, id);
    if (!v.ok) return { ok: false, error: v.error };
    next.number = next.number.trim();
  }
  if (next.titleblockId !== undefined && next.titleblockId
      && !titleblocks.some((t) => t.id === next.titleblockId)) {
    return { ok: false, error: "That titleblock no longer exists." };
  }
  if (next.parameters) next.parameters = { ...next.parameters };
  if (next.viewports) next.viewports = next.viewports.map((v) => ({ ...v }));
  if (next.annotations) next.annotations = next.annotations.map((a) => ({ ...a }));
  Object.assign(s, next, { updatedAt: Date.now() });
  notify();
  return { ok: true, sheet: s };
}

/**
 * Legacy update: delegates to the checked path. A duplicate/blank
 * renumber is NOT applied (returns false) rather than silently creating
 * two sheets with one number.
 */
export function updateSheet(id: string, patch: Partial<SheetDef>): boolean {
  return updateSheetChecked(id, patch).ok;
}

/** Convert a sheet to/from placeholder (clearing the flag makes it real). */
export function setSheetPlaceholder(id: string, placeholder: boolean): boolean {
  return updateSheetChecked(id, { placeholder: placeholder || undefined }).ok;
}

/**
 * Merge per-sheet parameters (drawnBy/checkedBy/approvedBy/date/
 * discipline/status/custom). Blank values delete the key so titleblock
 * bindings fall back cleanly. `merge=false` replaces the whole record.
 */
export function updateSheetParameters(
  id: string,
  parameters: Record<string, string>,
  merge = true,
): boolean {
  const s = sheets.find((x) => x.id === id);
  if (!s) return false;
  const next: Record<string, string> = merge ? { ...(s.parameters ?? {}) } : {};
  for (const [k, v] of Object.entries(parameters)) {
    const value = String(v ?? "").trim();
    if (value) next[k] = value;
    else delete next[k];
  }
  s.parameters = Object.keys(next).length ? next : undefined;
  s.updatedAt = Date.now();
  notify();
  return true;
}

export function deleteSheet(id: string) {
  sheets = sheets.filter((s) => s.id !== id);
  notify();
}

/**
 * Duplicate a sheet (G11 Project Browser menu): the copy keeps the
 * annotations and the repeatable viewports (legends/schedules) with fresh
 * ids, a new id of its own, and the next free sheet number — the source
 * number is never reused, so the sorted sheet list stays unambiguous.
 * Model-view viewports are NOT copied (Batch 6 Wave 2): a view sits on
 * exactly one sheet, so copying them would silently break that rule the
 * way Revit's duplicate-sheet refuses to. Callers tell the user.
 */
export function duplicateSheet(id: string): SheetDef | null {
  const src = sheets.find((s) => s.id === id);
  if (!src) return null;
  const copy = cloneSheet(src);
  copy.id = uid();
  copy.name = `${src.name} (copy)`;
  copy.number = nextSheetNumber();
  copy.viewports = copy.viewports
    .filter((v) => viewportViewCanRepeat(v.viewType))
    .map((v) => ({ ...v, id: uid() }));
  copy.annotations = (copy.annotations ?? []).map((a) => ({ ...a, id: uid() }));
  copy.createdAt = Date.now();
  copy.updatedAt = Date.now();
  sheets.push(copy);
  notify();
  return copy;
}

function nextSheetNumber(): string {
  let max = 0;
  for (const s of sheets) {
    const m = /(\d+)$/.exec(s.number);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `A-${String(max + 1).padStart(3, "0")}`;
}

export interface ViewPlacement {
  sheet: SheetDef;
  viewport: SheetViewport;
}

/** Where a view already sits, if anywhere (first placement found). */
export function findViewPlacement(viewId: string): ViewPlacement | null {
  for (const sheet of sheets) {
    const viewport = sheet.viewports.find((v) => v.viewId === viewId);
    if (viewport) return { sheet, viewport };
  }
  return null;
}

/**
 * Legacy duplicate placements (Batch 6 Wave 2): model views that sit on
 * more than one sheet because they were placed before the guard existed.
 * They are reported, never silently deleted — removing a printed viewport
 * is the user's call.
 */
export function duplicateViewPlacements(): Array<{
  viewId: string;
  placements: Array<{ sheetId: string; sheetNumber: string; detailNumber?: number }>;
}> {
  const byView = new Map<string, Array<{ sheetId: string; sheetNumber: string; detailNumber?: number }>>();
  for (const sheet of sheets) {
    for (const vp of sheet.viewports) {
      if (viewportViewCanRepeat(vp.viewType)) continue;
      const list = byView.get(vp.viewId) ?? [];
      list.push({ sheetId: sheet.id, sheetNumber: sheet.number, detailNumber: vp.detailNumber });
      byView.set(vp.viewId, list);
    }
  }
  return [...byView.entries()]
    .filter(([, placements]) => placements.length > 1)
    .map(([viewId, placements]) => ({ viewId, placements }));
}

/** Human refusal for a duplicate placement, naming the existing sheet/detail. */
export function duplicatePlacementMessage(viewName: string, viewId: string): string {
  const existing = findViewPlacement(viewId);
  if (!existing) return `"${viewName}" is already placed on a sheet.`;
  const where = existing.viewport.detailNumber
    ? ` as detail ${existing.viewport.detailNumber}` : "";
  return `"${viewName}" is already on ${existing.sheet.number} ${existing.sheet.name}${where}. `
    + "A view can be placed on one sheet only — remove that viewport first, "
    + "or duplicate the view. Legends and schedules may repeat.";
}

/**
 * Place a viewport. Returns null (placing nothing) when the sheet is
 * missing OR when a non-repeatable view already sits on any sheet
 * (Batch 6 Wave 2, audit 58 — the Revit one-sheet rule, enforced at the
 * store so no caller can stack a second copy). Callers surface
 * duplicatePlacementMessage() when they get null for a known view.
 */
export function addViewport(sheetId: string, vp: Omit<SheetViewport, "id">): SheetViewport | null {
  const s = sheets.find((x) => x.id === sheetId);
  if (!s) return null;
  if (!viewportViewCanRepeat(vp.viewType) && findViewPlacement(vp.viewId)) return null;
  ensureViewportTypeLibrary();
  const viewport: SheetViewport = { ...vp, id: uid() };
  if (!viewport.viewportTypeId || !getViewportType(viewport.viewportTypeId)) {
    viewport.viewportTypeId = defaultViewportType()?.id;
  }
  viewport.rotation = normalizeViewportRotation(viewport.rotation) || undefined;
  // Detail numbering (Batch 3 Wave 1): every viewport placed through
  // here takes the next free detail number on its sheet, unless the
  // caller pinned a free one. Numbers are never reused while a viewport
  // holding one stays on the sheet, so a callout's "N / SHEETNO"
  // cannot silently retarget to a different view.
  const used = new Set(
    s.viewports.map((v) => v.detailNumber).filter((n): n is number => typeof n === "number" && n > 0),
  );
  if (typeof viewport.detailNumber !== "number" || !(viewport.detailNumber > 0)
      || used.has(viewport.detailNumber)) {
    let n = 1;
    while (used.has(n)) n++;
    viewport.detailNumber = n;
  }
  s.viewports.push(viewport);
  s.updatedAt = Date.now();
  notify();
  return viewport;
}

export function removeViewport(sheetId: string, viewportId: string) {
  const s = sheets.find((x) => x.id === sheetId);
  if (!s) return;
  s.viewports = s.viewports.filter((v) => v.id !== viewportId);
  s.updatedAt = Date.now();
  notify();
}

export function listTitleblocks(): TitleblockDef[] {
  return titleblocks.slice();
}

export function getTitleblock(id: string | undefined): TitleblockDef | undefined {
  return titleblocks.find((t) => t.id === id);
}

export function updateTitleblock(id: string, patch: Partial<TitleblockDef>): TitleblockDef | null {
  const t = titleblocks.find((x) => x.id === id);
  if (!t) return null;
  Object.assign(t, patch, patch.fields ? { fields: patch.fields.map((f) => ({ ...f })) } : {});
  for (const s of sheets) {
    if (s.titleblockId === id) s.updatedAt = Date.now();
  }
  notify();
  return t;
}


// ── Titleblock types (Batch 6 Wave 1, audit 53) ───────────────────────────

export interface CreateTitleblockOptions {
  name?: string;
  family?: string;
  layout?: TitleblockDef["layout"];
  size?: TitleblockDef["size"];
  fields?: TitleblockDef["fields"];
  logoDataUrl?: string;
  logoName?: string;
  /** Clone fields/logo/family/layout/size from this type, then apply opts. */
  cloneFromId?: string;
}

/** Create a titleblock type (seeded fields, or a clone of an existing type). */
export function createTitleblock(opts: CreateTitleblockOptions = {}): TitleblockDef {
  const src = opts.cloneFromId ? getTitleblock(opts.cloneFromId) : undefined;
  const base = src ? cloneTitleblock(src) : undefined;
  const tb: TitleblockDef = {
    id: uid(),
    name: opts.name?.trim() || (base ? `${base.name} (copy)` : "New Titleblock"),
    family: opts.family ?? base?.family ?? "Standard",
    layout: opts.layout ?? base?.layout ?? "bottom-band",
    size: opts.size ?? base?.size ?? defaultSheetSize(),
    fields: (opts.fields ?? base?.fields ?? standardTitleblockFields()).map((f) => ({ ...f })),
    logoDataUrl: opts.logoDataUrl ?? base?.logoDataUrl,
    logoName: opts.logoName ?? base?.logoName,
  };
  titleblocks.push(tb);
  notify();
  return tb;
}

export function duplicateTitleblock(id: string, name?: string): TitleblockDef | null {
  if (!getTitleblock(id)) return null;
  return createTitleblock({ cloneFromId: id, name });
}

export interface DeleteTitleblockResult { ok: boolean; error?: string }

/**
 * Delete a titleblock type. Refuses (honestly, with the reason) when a
 * sheet still uses it or it is the last type in the library — sheets are
 * never left pointing at a deleted block.
 */
export function deleteTitleblock(id: string): DeleteTitleblockResult {
  const tb = getTitleblock(id);
  if (!tb) return { ok: false, error: "Titleblock not found." };
  const users = sheets.filter((s) => s.titleblockId === id);
  if (users.length) {
    return {
      ok: false,
      error: `"${tb.name}" is used by ${users.length} sheet(s) (${users.map((s) => s.number).join(", ")}). Assign another titleblock first.`,
    };
  }
  if (titleblocks.length <= 1) {
    return { ok: false, error: "Cannot delete the last titleblock type." };
  }
  titleblocks = titleblocks.filter((t) => t.id !== id);
  notify();
  return { ok: true };
}

/** Assign a titleblock type to one sheet (null clears the assignment). */
export function assignTitleblock(
  sheetId: string,
  titleblockId: string | null,
): { ok: boolean; error?: string } {
  const r = updateSheetChecked(sheetId, { titleblockId: titleblockId ?? undefined });
  return { ok: r.ok, error: r.error };
}

// ── Viewport types (Batch 6 Wave 2, audit 56) ─────────────────────────────

/**
 * Seed Standard / No Title / Presentation when the library is empty (a
 * project saved before types existed). Seeding only into an empty library
 * means a type the user deleted stays deleted; the last type cannot be
 * deleted, so the library never empties under existing viewports.
 */
export function ensureViewportTypeLibrary(): ViewportTypeDef[] {
  if (!viewportTypes.length) {
    viewportTypes = VIEWPORT_TYPE_SEEDS.map((t) => ({ ...t }));
    notify();
  }
  return viewportTypes.slice();
}

export function listViewportTypes(): ViewportTypeDef[] {
  ensureViewportTypeLibrary();
  return viewportTypes.slice();
}

export function getViewportType(id: string | undefined): ViewportTypeDef | undefined {
  return viewportTypes.find((t) => t.id === id);
}

/** The type new viewports take: Standard when present, else the first. */
export function defaultViewportType(): ViewportTypeDef | undefined {
  ensureViewportTypeLibrary();
  return viewportTypes.find((t) => t.id === VIEWPORT_TYPE_SEEDS[0].id) ?? viewportTypes[0];
}

export interface CreateViewportTypeOptions {
  name?: string;
  titleStyle?: ViewportTypeDef["titleStyle"];
  showScaleBar?: boolean;
  borderStyle?: ViewportTypeDef["borderStyle"];
  fitMode?: ViewportTypeDef["fitMode"];
  /** Clone style fields from this type, then apply opts. */
  cloneFromId?: string;
}

export function createViewportType(opts: CreateViewportTypeOptions = {}): ViewportTypeDef {
  ensureViewportTypeLibrary();
  const src = opts.cloneFromId ? getViewportType(opts.cloneFromId) : undefined;
  const type: ViewportTypeDef = {
    id: uid(),
    name: opts.name?.trim() || (src ? `${src.name} (copy)` : "New Viewport Type"),
    titleStyle: isViewportTitleStyle(opts.titleStyle)
      ? opts.titleStyle : src?.titleStyle ?? "standard",
    showScaleBar: typeof opts.showScaleBar === "boolean"
      ? opts.showScaleBar : src?.showScaleBar ?? true,
    borderStyle: isViewportBorderStyle(opts.borderStyle)
      ? opts.borderStyle : src?.borderStyle ?? "solid",
    fitMode: opts.fitMode ?? src?.fitMode,
  };
  viewportTypes.push(type);
  notify();
  return type;
}

export function duplicateViewportType(id: string, name?: string): ViewportTypeDef | null {
  if (!getViewportType(id)) return null;
  return createViewportType({ cloneFromId: id, name });
}

export interface UpdateViewportTypeResult { ok: boolean; error?: string; type?: ViewportTypeDef }

/** Rename/edit a type; every viewport on it restyles (overrides retained). */
export function updateViewportType(
  id: string, patch: Partial<Omit<ViewportTypeDef, "id">>,
): UpdateViewportTypeResult {
  const type = getViewportType(id);
  if (!type) return { ok: false, error: "Viewport type not found." };
  const next: Partial<Omit<ViewportTypeDef, "id">> = { ...patch };
  if (next.name !== undefined) {
    if (!next.name.trim()) return { ok: false, error: "Viewport type name cannot be blank." };
    next.name = next.name.trim();
  }
  if (next.titleStyle !== undefined && !isViewportTitleStyle(next.titleStyle)) {
    return { ok: false, error: "Unknown title style." };
  }
  if (next.borderStyle !== undefined && !isViewportBorderStyle(next.borderStyle)) {
    return { ok: false, error: "Unknown border style." };
  }
  Object.assign(type, next);
  for (const s of sheets) {
    if (s.viewports.some((v) => v.viewportTypeId === id)) s.updatedAt = Date.now();
  }
  notify();
  return { ok: true, type };
}

export interface DeleteViewportTypeResult { ok: boolean; error?: string }

/**
 * Delete a viewport type. Refuses while any viewport uses it (naming the
 * sheets) or when it is the last type — viewports are never left pointing
 * at a deleted type.
 */
export function deleteViewportType(id: string): DeleteViewportTypeResult {
  const type = getViewportType(id);
  if (!type) return { ok: false, error: "Viewport type not found." };
  const users = sheets.filter((s) => s.viewports.some((v) => v.viewportTypeId === id));
  if (users.length) {
    return {
      ok: false,
      error: `"${type.name}" is used by viewport(s) on ${users.map((s) => s.number).join(", ")}. `
        + "Assign another type first.",
    };
  }
  if (viewportTypes.length <= 1) {
    return { ok: false, error: "Cannot delete the last viewport type." };
  }
  viewportTypes = viewportTypes.filter((t) => t.id !== id);
  notify();
  return { ok: true };
}

/**
 * Assign a type to one viewport. The type's fitMode (when set) applies to
 * the viewport; per-viewport title/bar/border overrides are retained and
 * keep winning over the type (resolveViewportStyle).
 */
export function assignViewportType(
  sheetId: string, viewportId: string, typeId: string | null,
): { ok: boolean; error?: string } {
  const type = typeId ? getViewportType(typeId) : undefined;
  if (typeId && !type) return { ok: false, error: "That viewport type no longer exists." };
  const patch: Partial<SheetViewport> = { viewportTypeId: typeId ?? undefined };
  if (type?.fitMode) patch.fitMode = type.fitMode;
  return updateViewportChecked(sheetId, viewportId, patch);
}

// ── Sheet Lists (Batch 6 Wave 3, audit 59) ────────────────────────────────
//
// Saved list definitions live beside viewport types: session mirror +
// ProjectDoc.sheetLists. The Default Sheet List seeds an empty library
// (a project saved before lists existed); the last list cannot be
// deleted, and a list placed on a sheet cannot be deleted under its
// table — placed tables render the definition live by id.

export function ensureSheetListLibrary(): SheetListDef[] {
  if (!sheetLists.length) {
    sheetLists = [defaultSheetListDef()];
    notify();
  }
  return sheetLists.map((d) => cloneSheetListDef(d));
}

export function listSheetLists(): SheetListDef[] {
  ensureSheetListLibrary();
  return sheetLists.map((d) => cloneSheetListDef(d));
}

export function getSheetList(id: string | undefined): SheetListDef | undefined {
  const def = sheetLists.find((d) => d.id === id);
  return def ? cloneSheetListDef(def) : undefined;
}

/** The list the sheet index / Place button uses by default. */
export function defaultSheetList(): SheetListDef {
  ensureSheetListLibrary();
  const def = sheetLists.find((d) => d.id === DEFAULT_SHEET_LIST_ID)
    ?? sheetLists[0];
  return cloneSheetListDef(def);
}

export interface CreateSheetListOptions {
  name?: string;
  /** Clone fields/filter/sort/grouping from this list, then apply opts. */
  cloneFromId?: string;
  fields?: SheetListDef["fields"];
  filter?: SheetListDef["filter"];
  sort?: SheetListDef["sort"];
  groupBy?: SheetListDef["groupBy"];
}

export function createSheetList(opts: CreateSheetListOptions = {}): SheetListDef {
  ensureSheetListLibrary();
  const src = opts.cloneFromId
    ? sheetLists.find((d) => d.id === opts.cloneFromId) : undefined;
  const base = src ? cloneSheetListDef(src) : defaultSheetListDef();
  const def = normalizeSheetListDef({
    ...base,
    id: uid(),
    name: opts.name?.trim()
      || (src ? `${base.name} (copy)` : "New Sheet List"),
    fields: opts.fields ?? base.fields,
    filter: opts.filter ?? base.filter,
    sort: opts.sort ?? base.sort,
    groupBy: opts.groupBy ?? base.groupBy,
  }) ?? { ...base, id: uid() };
  sheetLists.push(def);
  notify();
  return cloneSheetListDef(def);
}

export function duplicateSheetList(id: string, name?: string): SheetListDef | null {
  if (!sheetLists.some((d) => d.id === id)) return null;
  return createSheetList({ cloneFromId: id, name });
}

export interface UpdateSheetListResult {
  ok: boolean; error?: string; def?: SheetListDef;
}

/** Checked list patch: blank name / empty field set refused whole. */
export function updateSheetListChecked(
  id: string, patch: Partial<Omit<SheetListDef, "id">>,
): UpdateSheetListResult {
  const def = sheetLists.find((d) => d.id === id);
  if (!def) return { ok: false, error: "Sheet list not found." };
  if (patch.name !== undefined && !patch.name.trim()) {
    return { ok: false, error: "Sheet list name cannot be blank." };
  }
  if (patch.fields !== undefined && !patch.fields.length) {
    return { ok: false, error: "A sheet list needs at least one field." };
  }
  const next = normalizeSheetListDef({ ...cloneSheetListDef(def), ...patch, id });
  if (!next) return { ok: false, error: "That sheet list definition is invalid." };
  Object.assign(def, next);
  notify();
  return { ok: true, def: cloneSheetListDef(def) };
}

export function deleteSheetList(
  id: string,
): { ok: boolean; error?: string } {
  const def = sheetLists.find((d) => d.id === id);
  if (!def) return { ok: false, error: "Sheet list not found." };
  const placed = sheets.filter((s) =>
    (s.annotations ?? []).some(
      (a) => a.kind === "sheet-list" && a.listId === id,
    ));
  if (placed.length) {
    return {
      ok: false,
      error: `"${def.name}" is placed on ${placed.map((s) => s.number).join(", ")}. `
        + "Remove the placed table first.",
    };
  }
  if (sheetLists.length <= 1) {
    return { ok: false, error: "Cannot delete the last sheet list." };
  }
  sheetLists = sheetLists.filter((d) => d.id !== id);
  notify();
  return { ok: true };
}

// ── Print sets + print setup (Batch 8 Wave 1, audit 70/72) ───────────────
//
// Named print sets (sheet selection + output settings) and the
// last-used print setup live beside sheet lists: session mirror +
// ProjectDoc.printSets / printSettings, so a selection is never
// ephemeral and travels with the project file. Names are unique
// case-insensitively; checked writes refuse blank/duplicate names
// whole rather than silently renaming.

export function listPrintSets(): PrintSetDef[] {
  return printSets.map((d) => clonePrintSet(d));
}

export function getPrintSet(id: string | undefined): PrintSetDef | undefined {
  const def = printSets.find((d) => d.id === id);
  return def ? clonePrintSet(def) : undefined;
}

export interface PrintSetResult {
  ok: boolean; error?: string; def?: PrintSetDef;
}

export function createPrintSet(
  name: string, sheetIds: string[], settings: PrintSettingsDef,
): PrintSetResult {
  const clean = name.trim();
  if (!clean) return { ok: false, error: "Print set name cannot be blank." };
  if (printSetNameTaken(printSets, clean)) {
    return { ok: false, error: `A print set named "${clean}" already exists.` };
  }
  const now = Date.now();
  const def = normalizePrintSet({
    id: uid(), name: clean, sheetIds, settings,
    createdAt: now, updatedAt: now,
  });
  if (!def) return { ok: false, error: "That print set definition is invalid." };
  printSets.push(def);
  notify();
  return { ok: true, def: clonePrintSet(def) };
}

/** Checked patch: rename and/or overwrite selection/settings. */
export function updatePrintSetChecked(
  id: string,
  patch: { name?: string; sheetIds?: string[]; settings?: PrintSettingsDef },
): PrintSetResult {
  const def = printSets.find((d) => d.id === id);
  if (!def) return { ok: false, error: "Print set not found." };
  if (patch.name !== undefined) {
    const clean = patch.name.trim();
    if (!clean) return { ok: false, error: "Print set name cannot be blank." };
    if (printSetNameTaken(printSets, clean, id)) {
      return { ok: false, error: `A print set named "${clean}" already exists.` };
    }
  }
  const next = normalizePrintSet({
    ...clonePrintSet(def), ...patch, id, updatedAt: Date.now(),
  });
  if (!next) return { ok: false, error: "That print set definition is invalid." };
  Object.assign(def, next);
  notify();
  return { ok: true, def: clonePrintSet(def) };
}

export function deletePrintSet(id: string): { ok: boolean; error?: string } {
  const def = printSets.find((d) => d.id === id);
  if (!def) return { ok: false, error: "Print set not found." };
  printSets = printSets.filter((d) => d.id !== id);
  notify();
  return { ok: true };
}

/** Last-used print setup (persisted with the project). */
export function getPrintSettings(): PrintSettingsDef {
  return clonePrintSettings(printSettings);
}

export function setPrintSettings(settings: PrintSettingsDef): PrintSettingsDef {
  printSettings = normalizePrintSettings(settings);
  notify();
  return clonePrintSettings(printSettings);
}

// ── CAD layer mapping (Batch 8 Wave 2, audit 71) ─────────────────────────
//
// The category → CAD layer table for DXF/DWG sheet and view export
// lives beside the print setup: session mirror +
// ProjectDoc.cadLayerMapping, so the mapping travels with the project
// file and a consultant's layer standard is never re-typed per export.

/** Current CAD layer mapping (persisted with the project). */
export function getCadLayerMapping(): CadLayerMappingDef {
  return cloneCadLayerMapping(cadLayerMapping);
}

export function setCadLayerMapping(
  mapping: CadLayerMappingDef,
): CadLayerMappingDef {
  cadLayerMapping = normalizeCadLayerMapping(mapping);
  notify();
  return cloneCadLayerMapping(cadLayerMapping);
}

// ── Sheet-level annotations (SheetDef.annotations: text placed on the sheet,
//    outside any viewport — general notes, key plan labels, drawing keys) ──

export interface SheetAnnotation {
  id: string;
  kind: string;
  text: string;
  x: number;
  y: number;
  /** kind "sheet-list": the SheetListDef rendered live (Wave 3). */
  listId?: string;
  /** kind "sheet-list": table width in sheet mm. */
  width?: number;
}

export interface SheetAnnotationInput {
  kind?: string;
  text: string;
  x: number;
  y: number;
  listId?: string;
  width?: number;
}

export function addSheetAnnotation(sheetId: string, input: SheetAnnotationInput): SheetAnnotation | null {
  const s = sheets.find((x) => x.id === sheetId);
  if (!s) return null;
  const ann: SheetAnnotation = {
    id: uid(),
    kind: input.kind ?? "text",
    text: input.text,
    x: input.x,
    y: input.y,
    ...(input.listId ? { listId: input.listId } : {}),
    ...(input.width ? { width: input.width } : {}),
  };
  s.annotations = [...(s.annotations ?? []), ann];
  s.updatedAt = Date.now();
  notify();
  return ann;
}

/** Detail numbers are unique on a sheet (callouts read "N / SHEETNO"). */
export function validateDetailNumber(
  sheetId: string, detailNumber: number, excludeViewportId?: string,
): { ok: boolean; error?: string } {
  if (!Number.isInteger(detailNumber) || detailNumber <= 0) {
    return { ok: false, error: "Detail number must be a positive whole number." };
  }
  const s = sheets.find((x) => x.id === sheetId);
  const clash = s?.viewports.find(
    (v) => v.id !== excludeViewportId && v.detailNumber === detailNumber,
  );
  if (clash) {
    return {
      ok: false,
      error: `Detail ${detailNumber} is already used on ${s!.number} by `
        + `"${clash.title || clash.viewType}".`,
    };
  }
  return { ok: true };
}

export interface UpdateViewportResult { ok: boolean; error?: string }

/**
 * Checked viewport patch: refuses a duplicate detail number or an unknown
 * viewport type instead of applying it; rotation is normalised. UIs
 * surface `error` and keep editing.
 */
export function updateViewportChecked(
  sheetId: string,
  viewportId: string,
  patch: Partial<SheetViewport>,
): UpdateViewportResult {
  const s = sheets.find((x) => x.id === sheetId);
  const vp = s?.viewports.find((v) => v.id === viewportId);
  if (!s || !vp) return { ok: false, error: "Viewport not found." };
  const next: Partial<SheetViewport> = { ...patch };
  if (next.detailNumber !== undefined) {
    const v = validateDetailNumber(sheetId, next.detailNumber, viewportId);
    if (!v.ok) return { ok: false, error: v.error };
  }
  if (next.viewportTypeId !== undefined && next.viewportTypeId
      && !getViewportType(next.viewportTypeId)) {
    return { ok: false, error: "That viewport type no longer exists." };
  }
  if (next.rotation !== undefined) {
    next.rotation = normalizeViewportRotation(next.rotation) || undefined;
  }
  Object.assign(vp, next);
  s.updatedAt = Date.now();
  notify();
  return { ok: true };
}

/** Patch one viewport on a sheet (position, size, scale, fit mode). Returns false when either is missing or the patch is refused. */
export function updateViewport(
  sheetId: string,
  viewportId: string,
  patch: Partial<SheetViewport>,
): boolean {
  return updateViewportChecked(sheetId, viewportId, patch).ok;
}

export function updateSheetAnnotation(
  sheetId: string,
  annId: string,
  patch: Partial<{
    text: string; x: number; y: number; listId: string; width: number;
  }>,
): boolean {
  const s = sheets.find((x) => x.id === sheetId);
  const ann = s?.annotations?.find((a) => a.id === annId);
  if (!s || !ann) return false;
  Object.assign(ann, patch);
  s.updatedAt = Date.now();
  notify();
  return true;
}

export function removeSheetAnnotation(sheetId: string, annId: string): boolean {
  const s = sheets.find((x) => x.id === sheetId);
  if (!s || !s.annotations?.some((a) => a.id === annId)) return false;
  s.annotations = s.annotations.filter((a) => a.id !== annId);
  s.updatedAt = Date.now();
  notify();
  return true;
}

/** Seeded titleblock fields, bound to Project Info / per-sheet parameters. */
export function standardTitleblockFields(): TitleblockDef["fields"] {
  return [
    { key: "project", label: "Project", value: "", source: "project.name" },
    { key: "project_number", label: "Project No.", value: "", source: "project.number" },
    { key: "client", label: "Client", value: "", source: "project.client" },
    { key: "sheet_name", label: "Sheet Name", value: "" },
    { key: "sheet_no", label: "Sheet No.", value: "" },
    { key: "drawn_by", label: "Drawn", value: "", source: "sheet.parameter.drawnBy" },
    { key: "checked_by", label: "Checked", value: "", source: "sheet.parameter.checkedBy" },
    { key: "approved_by", label: "Approved", value: "", source: "sheet.parameter.approvedBy" },
    { key: "discipline", label: "Discipline", value: "", source: "sheet.parameter.discipline" },
    { key: "date", label: "Date", value: "", source: "sheet.parameter.date" },
    { key: "scale", label: "Scale", value: "As noted", source: "scale" },
    { key: "status", label: "Status", value: "", source: "sheet.parameter.status" },
    { key: "rev", label: "Rev", value: "0", source: "revision.current" },
  ];
}

const TITLEBLOCK_LIBRARY_SEEDS: Array<{
  name: string; layout: NonNullable<TitleblockDef["layout"]>;
}> = [
  { name: "Standard A1 Titleblock", layout: "bottom-band" },
  { name: "Right Strip Titleblock", layout: "right-strip" },
  { name: "Compact Titleblock", layout: "compact" },
  { name: "Studio Strip Titleblock", layout: "studio-strip" },
];

/**
 * Seed the titleblock library (Batch 6 Wave 1): Standard bottom-band,
 * Right Strip and Compact types. Missing variants are added unassigned —
 * existing sheets keep whatever block they already use, so opening an old
 * project never restyles its sheets. A variant counts as present when a
 * type with its name, or a Standard-family type with its layout, exists.
 */
export function ensureTitleblockLibrary(): TitleblockDef[] {
  let added = false;
  for (const seed of TITLEBLOCK_LIBRARY_SEEDS) {
    const present = titleblocks.some(
      (t) => t.name === seed.name
        || ((t.family ?? "Standard") === "Standard" && (t.layout ?? "bottom-band") === seed.layout),
    );
    if (present) continue;
    titleblocks.push({
      id: uid(),
      name: seed.name,
      family: "Standard",
      layout: seed.layout,
      size: "A1",
      fields: standardTitleblockFields(),
    });
    added = true;
  }
  if (added) notify();
  return titleblocks.slice();
}

export function ensureDefaultTitleblock(): TitleblockDef {
  ensureTitleblockLibrary();
  return titleblocks[0];
}

export function getSheetSizeMm(size: SheetDef["size"], orientation: SheetDef["orientation"]) {
  return paperSizeMm(size, orientation, "A1");
}

/** New sheets follow the region profile's paper (US → Arch D, UK/EU → A1, …); A1 when the profile has none. */
export function defaultSheetSize(): SheetDef["size"] {
  try { return normalizePaperId(region.getResolved().paper, "A1"); } catch { return "A1"; }
}

/** Change a sheet's paper size and/or orientation (undo-friendly: returns the previous values). */
export function setSheetPaper(id: string, size: SheetDef["size"], orientation?: SheetDef["orientation"]): { size: SheetDef["size"]; orientation: SheetDef["orientation"] } | null {
  const sh = sheets.find((x) => x.id === id);
  if (!sh) return null;
  const prev = { size: sh.size, orientation: sh.orientation };
  sh.size = normalizePaperId(size, sh.size);
  if (orientation) sh.orientation = orientation;
  sh.updatedAt = Date.now();
  notify();
  return prev;
}

// Sheet SVG composition & SVG export live in `./sheet-composer` (WYSIWYG:
// real viewport scenes + titleblock fields + furniture). sheets.ts stays the
// pure store — importing the composer here would create a module cycle.

export function loadSheetsFromProject(
  list: SheetDef[] | undefined, tbs?: TitleblockDef[],
  vpts?: ViewportTypeDef[], lists?: SheetListDef[],
  sets?: PrintSetDef[], settings?: PrintSettingsDef,
  layerMapping?: CadLayerMappingDef,
) {
  sheets = list ? list.map((s) => cloneSheet(s)) : [];
  titleblocks = tbs ? tbs.map((t) => cloneTitleblock(t)) : [];
  // Absent on projects saved before Batch 6 Wave 2: seeded below, and
  // viewports without a type resolve to Standard behaviour.
  viewportTypes = vpts ? vpts.map((t) => cloneViewportType(t)) : [];
  // Absent on projects saved before Wave 3: the Default Sheet List
  // seeds below; a placed table naming a missing list renders an
  // honest placeholder, never stale rows.
  sheetLists = lists
    ? lists.map((d) => normalizeSheetListDef(d))
      .filter((d): d is SheetListDef => !!d)
    : [];
  // Absent on projects saved before Batch 8 Wave 1: no saved print
  // sets, default print setup. The project's copy is authoritative —
  // a set saved in another project never leaks into this one.
  printSets = sets
    ? sets.map((d) => normalizePrintSet(d))
      .filter((d): d is PrintSetDef => !!d)
    : [];
  printSettings = normalizePrintSettings(settings);
  // Absent on projects saved before Batch 8 Wave 2: the Default
  // standard. The project's copy is authoritative — a mapping edited
  // in another project never leaks into this one.
  cadLayerMapping = normalizeCadLayerMapping(layerMapping);
  dedupeSheetNumbersInPlace();
  ensureTitleblockLibrary();
  ensureViewportTypeLibrary();
  ensureSheetListLibrary();
  notify();
}

/** Replace one sheet in place after an undo/redo snapshot swap. */
export function replaceSheet(id: string, snapshot: SheetDef): boolean {
  const i = sheets.findIndex((s) => s.id === id);
  if (i < 0) return false;
  const copy = cloneSheet(snapshot);
  // Undo must never resurrect a duplicate number another sheet now holds.
  copy.number = uniqueSheetNumber(copy.number, id);
  sheets[i] = copy;
  notify();
  return true;
}

/** Replace a titleblock in place after an undo/redo snapshot swap. */
export function replaceTitleblockSnapshot(id: string, snapshot: TitleblockDef): boolean {
  const i = titleblocks.findIndex((t) => t.id === id);
  if (i < 0) return false;
  titleblocks[i] = cloneTitleblock(snapshot);
  notify();
  return true;
}

/** Insert a previously deleted sheet snapshot (undo of deleteSheet). */
export function insertSheet(snapshot: SheetDef): void {
  const copy = cloneSheet(snapshot);
  copy.number = uniqueSheetNumber(copy.number, copy.id);
  sheets.push(copy);
  notify();
}

export function getSheetsForSave(): {
  sheets: SheetDef[]; titleblocks: TitleblockDef[];
  viewportTypes: ViewportTypeDef[]; sheetLists: SheetListDef[];
  printSets: PrintSetDef[]; printSettings: PrintSettingsDef;
  cadLayerMapping: CadLayerMappingDef;
} {
  ensureViewportTypeLibrary();
  ensureSheetListLibrary();
  return {
    sheets: sheets.map((s) => cloneSheet(s)),
    titleblocks: titleblocks.map((t) => cloneTitleblock(t)),
    viewportTypes: viewportTypes.map((t) => cloneViewportType(t)),
    sheetLists: sheetLists.map((d) => cloneSheetListDef(d)),
    printSets: printSets.map((d) => clonePrintSet(d)),
    printSettings: clonePrintSettings(printSettings),
    cadLayerMapping: cloneCadLayerMapping(cadLayerMapping),
  };
}

export function createDefaultSheetSet() {
  ensureDefaultTitleblock();
  if (sheets.length) return;
  createSheet({ number: "A-001", name: "Cover / General Notes", size: "A1" });
  createSheet({ number: "A-101", name: "Floor Plan — Level 1", size: "A1" });
  createSheet({ number: "A-201", name: "Elevations", size: "A1" });
  createSheet({ number: "A-301", name: "Sections", size: "A1" });
  createSheet({ number: "S-101", name: "Structural Plan", size: "A1" });
  createSheet({ number: "M-101", name: "MEP Plan", size: "A1" });
}
