/**
 * Sheet revision currency.
 *
 * Documentation goes wrong quietly: a sheet is issued, the model or the sheet
 * layout changes, and the next plot carries the old revision label. This
 * module answers one question per sheet — is the sheet on screen still the
 * sheet its latest revision covered? — and records a revision that stamps the
 * content it covers, so the next check can answer it again.
 */
import type { SheetDef } from "../projects/types";
import { fingerprintSheet } from "../sheets/sheet-fingerprint";
import { addRevisionRecord, getSheetRevisions, type RevisionRecord } from "./model";

export type SheetCurrency = "never-issued" | "untracked" | "current" | "stale";

export interface SheetCurrencyState {
  state: SheetCurrency;
  /** Fingerprint of the sheet as it is now. */
  fingerprint: string;
  /** Fingerprint recorded by the governing revision, when it recorded one. */
  issuedFingerprint?: string;
  /** Label of the revision that governs this sheet (latest covering it). */
  revisionLabel?: string;
  revisionId?: string;
}

/** Latest visible revision that covers the sheet (project-wide revisions cover every sheet). */
export function latestRevisionFor(sheetId: string): RevisionRecord | undefined {
  const revs = getSheetRevisions(sheetId);
  return revs.length ? revs[revs.length - 1] : undefined;
}

export function sheetCurrency(sheet: SheetDef): SheetCurrencyState {
  const fingerprint = fingerprintSheet(sheet);
  const latest = latestRevisionFor(sheet.id);
  if (!latest) return { state: "never-issued", fingerprint };
  const issued = latest.sheetFingerprints?.[sheet.id];
  if (!issued) {
    return {
      state: "untracked",
      fingerprint,
      revisionLabel: latest.sequenceLabel,
      revisionId: latest.id,
    };
  }
  return {
    state: issued === fingerprint ? "current" : "stale",
    fingerprint,
    issuedFingerprint: issued,
    revisionLabel: latest.sequenceLabel,
    revisionId: latest.id,
  };
}

export function sheetCurrencyLabel(state: SheetCurrency): string {
  switch (state) {
    case "current":
      return "Current";
    case "stale":
      return "Revision required";
    case "untracked":
      return "Not stamped";
    default:
      return "Never issued";
  }
}

/** True when the sheet cannot be issued as-is: it changed, or no revision ever stamped it. */
export function needsRevision(sheet: SheetDef): boolean {
  return sheetCurrency(sheet).state !== "current";
}

export function sheetsNeedingRevision(sheets: SheetDef[]): SheetDef[] {
  return sheets.filter(needsRevision);
}

/**
 * Record one revision that covers the given sheets and stamps their current
 * content, so they read as current afterwards. Returns null when there is
 * nothing to stamp.
 */
export function recordRevisionForSheets(
  sheets: SheetDef[],
  description?: string,
  status?: RevisionRecord["status"],
): RevisionRecord | null {
  const targets = sheets.filter((s) => s && s.id);
  if (!targets.length) return null;
  const sheetFingerprints: Record<string, string> = {};
  for (const s of targets) sheetFingerprints[s.id] = fingerprintSheet(s);
  const numbers = targets.map((s) => s.number).filter(Boolean);
  const auto =
    targets.length === 1
      ? `Sheet ${numbers[0] ?? targets[0].id} content changed`
      : `${targets.length} sheets updated (${numbers.slice(0, 4).join(", ")}${numbers.length > 4 ? ", …" : ""})`;
  const rec = addRevisionRecord({
    description: description?.trim() || auto,
    sheetIds: targets.map((s) => s.id),
    sheetFingerprints,
    status: status ?? "draft",
  });
  if (rec) {
    const label = rec.sequenceLabel;
    const n = targets.length;
    void import("../collaboration/activity-log")
      .then((m) => m.recordActivity("revision-recorded", `${label} recorded for ${n} sheet${n === 1 ? "" : "s"}: ${rec.description}`))
      .catch(() => { /* activity log is optional */ });
  }
  return rec;
}
