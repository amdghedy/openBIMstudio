/**
 * Material library — professional material definitions for QTO,
 * appearance & thermal, plus 2D graphics (Batch 4 Wave 3: surface /
 * cut foreground+background pattern and colour, Revit's Graphics
 * tab; see MaterialGraphics in projects/types).
 *
 * Persistence: registered as a module-state provider
 * (projects/module-state-providers.ts, key "materials"), so the
 * library — graphics included — travels in the project document and
 * a document without the key reseeds the defaults instead of leaking
 * the previous project's materials. Before Wave 3 the library was
 * never saved at all: ProjectData.materials existed but nothing
 * wrote or read it, so a material created in the browser vanished
 * on reopen.
 */
import type { MaterialDef, MaterialGraphics, MaterialPatternLayer } from "../projects/types";
import { notifyModuleStateChanged } from "../projects/module-state";

const uid = () =>
  (crypto as any).randomUUID?.() ?? `mat-${Date.now()}-${Math.random().toString(16).slice(2)}`;

const DEFAULTS: Omit<MaterialDef, "id">[] = [
  { name: "Concrete C25/30", category: "concrete", color: "#9ca3af", density: 2400, costPerUnit: 120, unit: "m³" },
  { name: "Concrete C30/37", category: "concrete", color: "#6b7280", density: 2400, costPerUnit: 135, unit: "m³" },
  { name: "Structural Steel S355", category: "steel", color: "#64748b", density: 7850, costPerUnit: 1.8, unit: "kg" },
  { name: "Rebar B500B", category: "steel", color: "#475569", density: 7850, costPerUnit: 1.2, unit: "kg" },
  { name: "Softwood Timber", category: "timber", color: "#d97706", density: 500, costPerUnit: 450, unit: "m³" },
  { name: "CLT Panel", category: "timber", color: "#b45309", density: 500, costPerUnit: 650, unit: "m³" },
  { name: "Float Glass 6mm", category: "glass", color: "#7dd3fc", density: 2500, costPerUnit: 45, unit: "m²" },
  { name: "Double Glazing", category: "glass", color: "#38bdf8", density: 20, costPerUnit: 180, unit: "m²" },
  { name: "Mineral Wool", category: "insulation", color: "#fef3c7", density: 40, thermalConductivity: 0.035, costPerUnit: 25, unit: "m²" },
  { name: "Gypsum Board 12.5", category: "finish", color: "#f8fafc", density: 700, costPerUnit: 8, unit: "m²" },
  { name: "Ceramic Tile", category: "finish", color: "#e2e8f0", density: 2000, costPerUnit: 35, unit: "m²" },
  { name: "Copper Pipe", category: "mep", color: "#f59e0b", density: 8960, costPerUnit: 12, unit: "m" },
  { name: "PVC Pipe", category: "mep", color: "#94a3b8", density: 1400, costPerUnit: 4, unit: "m" },
  { name: "Galvanised Duct", category: "mep", color: "#cbd5e1", density: 7850, costPerUnit: 28, unit: "m²" },
];

let materials: MaterialDef[] = [];
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) {
    try { fn(); } catch { /* swallow listener errors */ }
  }
}

/** A user edit: mark the project dirty and repaint open views. */
function commit() {
  notifyModuleStateChanged();
  notify();
  try {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent("obs:vg-changed", {
        detail: { viewId: null, viewIds: [], materials: true },
      }));
    }
  } catch { /* */ }
}

export function onMaterialsChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function listMaterials(): MaterialDef[] {
  return materials.slice().sort((a, b) => a.name.localeCompare(b.name));
}

export function ensureDefaultMaterials() {
  if (materials.length) return;
  materials = DEFAULTS.map((m) => ({ ...m, id: uid() }));
  notify();
}

/* ── Graphics validation (project files are untrusted input) ─────── */

const CATEGORIES: MaterialDef["category"][] = [
  "concrete", "steel", "timber", "glass", "insulation", "finish", "mep", "other",
];

function cleanLayer(raw: unknown): MaterialPatternLayer | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: MaterialPatternLayer = {};
  if (r.pattern === null) out.pattern = null;
  else if (typeof r.pattern === "string" && r.pattern && r.pattern.length < 80) {
    out.pattern = r.pattern;
  }
  if (r.color === null) out.color = null;
  else if (typeof r.color === "string" && r.color && r.color.length < 40) {
    out.color = r.color;
  }
  return out.pattern !== undefined || out.color !== undefined ? out : undefined;
}

/** Validate stored graphics; undefined when nothing valid is defined. */
export function normalizeMaterialGraphics(raw: unknown): MaterialGraphics | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: MaterialGraphics = {
    surfaceForeground: cleanLayer(r.surfaceForeground),
    surfaceBackground: cleanLayer(r.surfaceBackground),
    cutForeground: cleanLayer(r.cutForeground),
    cutBackground: cleanLayer(r.cutBackground),
  };
  return Object.values(out).some(Boolean) ? out : undefined;
}

/** Validate one stored material; null when it is not material-shaped. */
export function normalizeMaterial(raw: unknown): MaterialDef | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  if (typeof r.name !== "string" || !r.name.trim()) return null;
  const num = (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) ? v : undefined;
  const graphics = normalizeMaterialGraphics(r.graphics);
  return {
    id: r.id,
    name: r.name,
    category: CATEGORIES.includes(r.category as MaterialDef["category"])
      ? (r.category as MaterialDef["category"]) : "other",
    color: typeof r.color === "string" && r.color ? r.color : "#94a3b8",
    density: num(r.density),
    thermalConductivity: num(r.thermalConductivity),
    costPerUnit: num(r.costPerUnit),
    unit: typeof r.unit === "string" && r.unit ? r.unit : undefined,
    ...(graphics ? { graphics } : {}),
  };
}

export function addMaterial(partial: Partial<MaterialDef> & { name: string }): MaterialDef {
  const graphics = normalizeMaterialGraphics(partial.graphics);
  const mat: MaterialDef = {
    id: uid(),
    name: partial.name,
    category: partial.category ?? "other",
    color: partial.color ?? "#94a3b8",
    density: partial.density,
    thermalConductivity: partial.thermalConductivity,
    costPerUnit: partial.costPerUnit,
    unit: partial.unit,
    ...(graphics ? { graphics } : {}),
  };
  materials.push(mat);
  commit();
  return mat;
}

export function getMaterial(id: string) {
  return materials.find((m) => m.id === id);
}

/** Find by exact id, else by case-insensitive name (element
 *  properties.material stores a name, properties.materialId an id). */
export function findMaterial(idOrName: string | null | undefined): MaterialDef | null {
  if (!idOrName) return null;
  const byId = materials.find((m) => m.id === idOrName);
  if (byId) return byId;
  const want = String(idOrName).trim().toLowerCase();
  return materials.find((m) => m.name.toLowerCase() === want) ?? null;
}

/**
 * Patch one material (editor save). Returns the updated material, or
 * null when the id is unknown or the name would be empty/duplicated
 * — the editor names the failure instead of claiming success.
 */
export function updateMaterial(
  id: string,
  patch: Partial<Omit<MaterialDef, "id">>,
): MaterialDef | null {
  const i = materials.findIndex((m) => m.id === id);
  if (i < 0) return null;
  const name = patch.name !== undefined ? String(patch.name).trim() : materials[i].name;
  if (!name) return null;
  if (materials.some((m) => m.id !== id && m.name.toLowerCase() === name.toLowerCase())) {
    return null;
  }
  const next: MaterialDef = { ...materials[i], ...patch, id, name };
  if (patch.graphics !== undefined) {
    const graphics = normalizeMaterialGraphics(patch.graphics);
    if (graphics) next.graphics = graphics;
    else delete next.graphics;
  }
  materials[i] = next;
  commit();
  return next;
}

export function removeMaterial(id: string): boolean {
  const before = materials.length;
  materials = materials.filter((m) => m.id !== id);
  if (materials.length === before) return false;
  commit();
  return true;
}

/**
 * Restore from the project document. A missing/empty list reseeds
 * the defaults (a new project, or one saved before materials were
 * persisted) — the previous project's library never leaks across.
 */
export function loadMaterialsFromProject(list: unknown) {
  const clean = Array.isArray(list)
    ? list.map(normalizeMaterial).filter((m): m is MaterialDef => m !== null)
    : [];
  materials = clean;
  if (!materials.length) {
    materials = DEFAULTS.map((m) => ({ ...m, id: uid() }));
  }
  notify();
}

export function getMaterialsForSave(): MaterialDef[] {
  ensureDefaultMaterials();
  return JSON.parse(JSON.stringify(materials)) as MaterialDef[];
}
