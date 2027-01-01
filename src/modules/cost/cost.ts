/** Cost state: items, assignments, computations. Persisted via projects module. */
import { ctx } from "../../core/context";
import { emptyCostData, type CostAssignment, type CostData, type CostItem, type CostUnit, type TakeoffRow } from "./types";
import { DEFAULT_INSULATION_THICKNESS_M, MAX_INSULATION_THICKNESS_M } from "./insulation-quantity";

let data: CostData = emptyCostData();
const listeners = new Set<() => void>();

export function onCostChanged(cb: () => void) { listeners.add(cb); }
function notify() { for (const cb of listeners) { try { cb(); } catch { /* */ } } }
function touch() { data.updatedAt = Date.now(); notify(); }

export function getCostData(): CostData { return data; }
export function setCostData(d: CostData | undefined | null) { data = d && typeof d === "object" ? d : emptyCostData(); data.assignments ??= {}; data.items ??= []; notify(); }

// ── Cost items CRUD ──
export function getItems(): CostItem[] { return data.items; }

export function addCostItem(patch: Partial<CostItem> = {}): CostItem {
  const item: CostItem = {
    id: (crypto as any).randomUUID?.() ?? `ci-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    code: patch.code ?? `C-${String(data.items.length + 1).padStart(3, "0")}`,
    name: patch.name ?? "New cost item",
    unit: (patch.unit ?? "m3") as CostUnit,
    rate: patch.rate ?? 0,
    category: patch.category ?? "General",
  };
  data.items.push(item);
  touch();
  return item;
}

export function updateCostItem(id: string, patch: Partial<CostItem>) {
  const it = data.items.find((i) => i.id === id);
  if (!it) return;
  Object.assign(it, patch);
  touch();
}

export function deleteCostItem(id: string) {
  data.items = data.items.filter((i) => i.id !== id);
  for (const [k, a] of Object.entries(data.assignments)) {
    if (a.costItemId === id) data.assignments[k].costItemId = null;
  }
  touch();
}

// ── Assignments ──
export function getAssignment(rowKey: string): CostAssignment {
  return data.assignments[rowKey] ?? { rowKey, costItemId: null, qtyOverride: null };
}
export function setAssignment(rowKey: string, costItemId: string | null) {
  const a = getAssignment(rowKey);
  a.costItemId = costItemId;
  data.assignments[rowKey] = a;
  touch();
}
export function setQtyOverride(rowKey: string, qty: number | null) {
  const a = getAssignment(rowKey);
  a.qtyOverride = qty;
  data.assignments[rowKey] = a;
  touch();
}

// ── Insulation thickness ──
export function getInsulationThicknessM(): number {
  const v = data.insulationThicknessM;
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : DEFAULT_INSULATION_THICKNESS_M;
}
export function setInsulationThicknessM(m: number) {
  const v = Number(m);
  data.insulationThicknessM = Number.isFinite(v) ? Math.min(MAX_INSULATION_THICKNESS_M, Math.max(0, v)) : DEFAULT_INSULATION_THICKNESS_M;
  touch();
}

// ── Computation ──
/**
 * The quantity a cost item's unit asks for, or null when the row has no such
 * measure at all. A fitting, a door or a piece of equipment is billed by the
 * piece: it has no length, area or volume of its own, so a per-metre item
 * assigned to one of them cannot book anything. Returning null lets the panel
 * say the unit does not apply instead of printing $0.00, which reads as "this
 * work is free" and quietly understates the estimate.
 */
export function qtyForUnit(row: TakeoffRow, unit: CostUnit): number | null {
  if (unit !== "pcs" && row.pieceOnly) return null;
  switch (unit) {
    case "pcs": return row.count;
    case "m": return row.length;
    case "m2": return row.area;
    case "m3": return row.volume;
  }
  return 0;
}

export interface LineCost {
  qty: number;
  rate: number;
  lineCost: number;
  item: CostItem | null;
  /** Set when the item's unit does not apply to this row (a per-metre item on a fitting). */
  unitMissing: boolean;
}

export function computeLine(row: TakeoffRow): LineCost {
  const a = getAssignment(row.key);
  const item = a.costItemId ? data.items.find((i) => i.id === a.costItemId) ?? null : null;
  if (!item) return { qty: 0, rate: 0, lineCost: 0, item: null, unitMissing: false };
  const measured = qtyForUnit(row, item.unit);
  const qty = a.qtyOverride != null && Number.isFinite(a.qtyOverride) ? a.qtyOverride : measured ?? 0;
  const unitMissing = measured === null && a.qtyOverride == null;
  const lineCost = qty * (item.rate || 0);
  return { qty, rate: item.rate || 0, lineCost, item, unitMissing };
}

/**
 * The LineCost cell for the CSV export. The panel prints "unit n/a" when the
 * item's unit cannot be measured on the row, but the export wrote the raw
 * 0.00 - so a spreadsheet reader saw the exact silent zero the panel refuses
 * to show, and the same estimate read two different ways in two places.
 */
export function formatLineCostCell(line: LineCost): string {
  // No item assigned: the panel shows "—" and the cell stays blank. Writing
  // 0.00 there reads as "this work costs nothing" for a row nobody has priced.
  if (!line.item) return "";
  return line.unitMissing ? "n/a" : line.lineCost.toFixed(2);
}

/** The Qty cell for the CSV export: "n/a" when the unit does not apply, blank with no item. */
export function formatQtyCell(line: LineCost): string {
  if (!line.item) return "";
  return line.unitMissing ? "n/a" : line.qty.toFixed(3);
}

export interface Totals {
  grand: number;
  byCategory: { name: string; total: number }[];
  byItem: { item: CostItem; total: number }[];
  assignedRows: number;
  totalRows: number;
}

export function computeTotals(rows: TakeoffRow[]): Totals {
  const grand = { v: 0 };
  const byCat = new Map<string, number>();
  const byItem = new Map<string, number>();
  let assignedRows = 0;
  for (const row of rows) {
    const { lineCost, item } = computeLine(row);
    if (!item) continue;
    assignedRows++;
    grand.v += lineCost;
    byCat.set(item.category || "General", (byCat.get(item.category || "General") ?? 0) + lineCost);
    byItem.set(item.id, (byItem.get(item.id) ?? 0) + lineCost);
  }
  return {
    grand: grand.v,
    byCategory: [...byCat.entries()].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total),
    byItem: [...byItem.entries()].map(([id, total]) => ({ item: data.items.find((i) => i.id === id)!, total })).filter((x) => x.item).sort((a, b) => b.total - a.total),
    assignedRows,
    totalRows: rows.length,
  };
}

// ── Setup ──
export function setupCost() {
  ctx.features.cost = {
    getCostData, setCostData, getItems, addCostItem, updateCostItem, deleteCostItem,
    getAssignment, setAssignment, setQtyOverride, computeLine, computeTotals, onCostChanged,
    formatLineCostCell, formatQtyCell,
    getInsulationThicknessM, setInsulationThicknessM,
  };
}