/**
 * Transmittal log — the record of every drawing transmittal actually issued.
 *
 * The drawing register can build a transmittal (CSV / HTML) from the live
 * sheets, and it says whether each sheet still matches the revision that
 * covers it. What it could not do was remember that a set went out: once the
 * panel closed, there was no history of what was issued, to whom, with which
 * revisions, or which sheets were already stale at the time.
 *
 * This store keeps that history. Entries are snapshots taken at issue time
 * (sheet number, name and revision are copied, not referenced), so a later
 * renumber or a new revision never rewrites what was actually sent. The log
 * persists in the session mirror and travels inside the project file.
 */
import type { TransmittalRecord } from "../projects/types";

export type { TransmittalRecord };

const STORAGE_KEY = "obs.sheets.transmittals.v1";

let records: TransmittalRecord[] = [];
let loaded = false;
const listeners = new Set<() => void>();

const uid = () =>
  (crypto as any).randomUUID?.() ?? `tr-${Date.now()}-${Math.random().toString(16).slice(2)}`;

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    /* storage full / unavailable — the project file still carries the log */
  }
}

function notify(): void {
  persist();
  for (const fn of listeners) fn();
}

/** Hydrate once from the session mirror. A corrupt mirror starts empty. */
export function loadTransmittalLog(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) records = parsed.filter((r) => r && typeof r.id === "string");
  } catch {
    records = [];
  }
}

export function onTransmittalLogChange(cb: () => void): () => void {
  loadTransmittalLog();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Newest first. */
export function listTransmittals(): TransmittalRecord[] {
  loadTransmittalLog();
  return records.slice().sort((a, b) => (a.issuedAt < b.issuedAt ? 1 : a.issuedAt > b.issuedAt ? -1 : 0));
}

export interface TransmittalInput {
  issuedTo: string;
  issuedBy?: string;
  note?: string;
  format?: "csv" | "html";
  sheets: { sheetId: string; number: string; name: string; revision: string }[];
  outstanding?: number;
  issuedAt?: string;
}

/** Record one issued transmittal. The sheet rows are copied, never referenced. */
export function recordTransmittal(input: TransmittalInput): TransmittalRecord {
  loadTransmittalLog();
  const record: TransmittalRecord = {
    id: uid(),
    issuedAt: input.issuedAt ?? new Date().toISOString(),
    issuedTo: (input.issuedTo || "").trim() || "—",
    issuedBy: (input.issuedBy || "").trim() || "—",
    note: (input.note || "").trim(),
    format: input.format ?? "html",
    sheetCount: input.sheets.length,
    outstanding: input.outstanding ?? 0,
    sheets: input.sheets.map((s) => ({
      sheetId: s.sheetId,
      number: s.number,
      name: s.name,
      revision: s.revision,
    })),
  };
  records.push(record);
  notify();
  return record;
}

export function removeTransmittal(id: string): boolean {
  loadTransmittalLog();
  const before = records.length;
  records = records.filter((r) => r.id !== id);
  if (records.length === before) return false;
  notify();
  return true;
}

/** Project save: the whole log, deep-copied so the doc owns its data. */
export function serializeTransmittals(): TransmittalRecord[] {
  loadTransmittalLog();
  return records.map((r) => ({ ...r, sheets: r.sheets.map((s) => ({ ...s })) }));
}

/** Project load: replace the log with the project's copy (absent = empty). */
export function loadTransmittalsFromProject(list: TransmittalRecord[] | undefined): void {
  loaded = true;
  records = Array.isArray(list)
    ? list
        .filter((r) => r && typeof r.id === "string")
        .map((r) => ({
          ...r,
          sheets: Array.isArray(r.sheets) ? r.sheets.map((s) => ({ ...s })) : [],
          sheetCount: Number.isFinite(r.sheetCount) ? r.sheetCount : (r.sheets?.length ?? 0),
          outstanding: Number.isFinite(r.outstanding) ? r.outstanding : 0,
        }))
    : [];
  notify();
}
