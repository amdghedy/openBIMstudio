/**
 * Project Browser organisation schemes — registry (Batch 8 Wave 3, audit 73).
 *
 * Built-in schemes (Default / By discipline / By sheet placement /
 * By level) plus user schemes, persisted in the project document via
 * the module-state registry ("browserSchemes"), so a scheme travels
 * with the project file like scope boxes and worksets do. The active
 * scheme id persists too. Built-ins cannot be edited or deleted —
 * duplicate one to change it, the same rule view templates follow.
 */
import {
  BUILT_IN_BROWSER_SCHEMES,
  DEFAULT_BROWSER_SCHEME,
  type BrowserGroupField,
  type BrowserOrganisationScheme,
  type BrowserSortField,
} from "./project-browser-tree";
import { notifyModuleStateChanged } from "../modules/projects/module-state";

let customSchemes: BrowserOrganisationScheme[] = [];
let activeSchemeId = DEFAULT_BROWSER_SCHEME.id;
let counter = 0;
let restoring = false;

const changed = (): void => { if (!restoring) notifyModuleStateChanged(); };

export function listBrowserSchemes(): BrowserOrganisationScheme[] {
  return [...BUILT_IN_BROWSER_SCHEMES, ...customSchemes];
}

export function getBrowserScheme(id: string): BrowserOrganisationScheme | null {
  return listBrowserSchemes().find((s) => s.id === id) ?? null;
}

export function activeBrowserScheme(): BrowserOrganisationScheme {
  return getBrowserScheme(activeSchemeId) ?? DEFAULT_BROWSER_SCHEME;
}

export function setActiveBrowserScheme(id: string): boolean {
  if (!getBrowserScheme(id)) return false;
  activeSchemeId = id;
  changed();
  return true;
}

const GROUP_FIELDS: readonly string[] = ["discipline", "viewType", "level", "sheetPlacement"];
const SORT_FIELDS: readonly string[] = ["store", "name", "sheet", "level"];

/** Validate/normalise scheme fields; null when unusable. */
export function normalizeBrowserScheme(raw: unknown): BrowserOrganisationScheme | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  if (typeof r.name !== "string" || !r.name.trim()) return null;
  const groupBy = (Array.isArray(r.groupBy) ? r.groupBy : [])
    .filter((f): f is BrowserGroupField =>
      typeof f === "string" && GROUP_FIELDS.includes(f))
    .filter((f, i, all) => all.indexOf(f) === i)
    .slice(0, 3);
  return {
    id: r.id,
    name: r.name.trim(),
    groupBy,
    sortBy: (typeof r.sortBy === "string" && SORT_FIELDS.includes(r.sortBy)
      ? r.sortBy : "name") as BrowserSortField,
    sortDir: r.sortDir === "desc" ? "desc" : "asc",
    ...(r.builtIn === true ? { builtIn: true } : {}),
  };
}

export function createBrowserScheme(
  input: Omit<BrowserOrganisationScheme, "id" | "builtIn">,
): BrowserOrganisationScheme | null {
  const scheme = normalizeBrowserScheme({ ...input, id: `scheme-${++counter}` });
  if (!scheme) return null;
  customSchemes.push(scheme);
  changed();
  return scheme;
}

export function duplicateBrowserScheme(id: string): BrowserOrganisationScheme | null {
  const src = getBrowserScheme(id);
  if (!src) return null;
  return createBrowserScheme({
    name: `${src.name} (copy)`,
    groupBy: [...src.groupBy],
    sortBy: src.sortBy,
    sortDir: src.sortDir,
  });
}

/** Edit a custom scheme. Built-ins refuse (duplicate first). */
export function updateBrowserScheme(
  id: string,
  patch: Partial<Omit<BrowserOrganisationScheme, "id" | "builtIn">>,
): BrowserOrganisationScheme | null {
  const idx = customSchemes.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  const next = normalizeBrowserScheme({ ...customSchemes[idx], ...patch, id });
  if (!next) return null;
  customSchemes[idx] = next;
  changed();
  return next;
}

export function deleteBrowserScheme(id: string): boolean {
  const before = customSchemes.length;
  customSchemes = customSchemes.filter((s) => s.id !== id);
  if (customSchemes.length === before) return false;
  if (activeSchemeId === id) activeSchemeId = DEFAULT_BROWSER_SCHEME.id;
  changed();
  return true;
}

interface BrowserSchemesState {
  schemes: BrowserOrganisationScheme[];
  activeSchemeId: string;
  counter: number;
}

/** Snapshot for the project document; undefined when all-default. */
export function exportBrowserSchemesState(): BrowserSchemesState | undefined {
  if (!customSchemes.length && activeSchemeId === DEFAULT_BROWSER_SCHEME.id) {
    return undefined;
  }
  return {
    schemes: customSchemes.map((s) => ({ ...s, groupBy: [...s.groupBy] })),
    activeSchemeId,
    counter,
  };
}

/** Restore a project snapshot; null/invalid resets to built-ins only. */
export function importBrowserSchemesState(data: unknown): void {
  restoring = true;
  try {
    customSchemes = [];
    activeSchemeId = DEFAULT_BROWSER_SCHEME.id;
    counter = 0;
    const d = data as Partial<BrowserSchemesState> | null | undefined;
    if (!d || typeof d !== "object") return;
    if (Array.isArray(d.schemes)) {
      for (const raw of d.schemes) {
        const scheme = normalizeBrowserScheme(raw);
        // A stored scheme may not shadow a built-in id.
        if (!scheme || scheme.builtIn) continue;
        if (BUILT_IN_BROWSER_SCHEMES.some((b) => b.id === scheme.id)) continue;
        if (customSchemes.some((s) => s.id === scheme.id)) continue;
        customSchemes.push(scheme);
        const n = Number(/(\d+)$/.exec(scheme.id)?.[1] ?? 0);
        if (n > counter) counter = n;
      }
    }
    if (typeof d.counter === "number" && d.counter > counter) counter = d.counter;
    if (typeof d.activeSchemeId === "string" && getBrowserScheme(d.activeSchemeId)) {
      activeSchemeId = d.activeSchemeId;
    }
  } finally {
    restoring = false;
  }
}
