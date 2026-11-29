/**
 * Undo/redo commands for sheet operations.
 *
 * Snapshot-based: every sheet/titleblock mutation captures a deep before/after
 * copy and pushes one history command whose apply/revert swap the snapshot
 * back through the sheet store. Works for any change shape (viewports,
 * annotations, sheet fields, titleblock fields) without per-field logic, and
 * never leaves the undo stack pointing at live objects the next edit would
 * mutate in place.
 */
import { history, type Command } from "../../features/history";
import { markDirty } from "../projects/projects";
import {
  cloneSheet,
  cloneTitleblock,
  replaceSheet,
  replaceTitleblockSnapshot,
  insertSheet,
  deleteSheet,
} from "./sheets";
import type { SheetDef, TitleblockDef } from "../projects/types";

/**
 * P0-06: the single push point for sheet undo. history.push() returns
 * false only while another undo/redo is mid-flight or during a
 * project/document transition. The sheet mutation has usually already
 * been applied by the caller, so throwing would leave the sheet store
 * and the UI out of step — instead warn loudly and keep the project
 * dirty, so the un-undoable change is at least saved and never silently
 * lost. Returns true when the command was recorded.
 */
function pushSheetHistory(label: string, cmd: Command): boolean {
  const recorded = history.push(cmd);
  if (!recorded) {
    console.warn(`[history] push refused in sheet-undo — change is NOT undoable: ${label}`);
    markDirty();
  }
  return recorded;
}

/**
 * Push the undoable command for a sheet-level change.
 *  - before && after → update (apply/revert swap the whole sheet snapshot)
 *  - before == null  → create (revert deletes it again)
 *  - after  == null  → delete (revert re-inserts it)
 * Returns false when the command was refused (see pushSheetHistory).
 */
export function pushSheetChange(label: string, before: SheetDef | null, after: SheetDef | null): boolean {
  if (before && after) {
    const b = cloneSheet(before);
    const a = cloneSheet(after);
    return pushSheetHistory(label, {
      label,
      apply: () => { replaceSheet(a.id, a); },
      revert: () => { replaceSheet(b.id, b); },
    });
  } else if (!before && after) {
    const a = cloneSheet(after);
    return pushSheetHistory(label, {
      label,
      apply: () => { insertSheet(a); },
      revert: () => { deleteSheet(a.id); },
    });
  } else if (before && !after) {
    const b = cloneSheet(before);
    return pushSheetHistory(label, {
      label,
      apply: () => { deleteSheet(b.id); },
      revert: () => { insertSheet(b); },
    });
  }
  return true;
}

/**
 * Push the undoable command for a titleblock field change.
 * Returns false when the command was refused (see pushSheetHistory).
 */
export function pushTitleblockChange(label: string, before: TitleblockDef, after: TitleblockDef): boolean {
  const b = cloneTitleblock(before);
  const a = cloneTitleblock(after);
  return pushSheetHistory(label, {
    label,
    apply: () => { replaceTitleblockSnapshot(a.id, a); },
    revert: () => { replaceTitleblockSnapshot(b.id, b); },
  });
}
