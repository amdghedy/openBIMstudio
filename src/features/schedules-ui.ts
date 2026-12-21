/**
 * Schedules UI — delegating facade (Batch 7 Wave 4 consolidation).
 *
 * There used to be two schedule UIs: this module's "Element
 * Schedule" modal (a per-type count/area/volume table with its own
 * geometry maths) and the canonical Schedules panel
 * (schedules-panel.ts — definitions, fields, filters, write-back,
 * keys, embedded, takeoff, placement, export). The modal duplicated
 * a shallow slice of the panel and could disagree with it, so it is
 * gone: the entry points that pointed here (ribbon "Element
 * Schedule", palette command "schedules-ui", ctx.features.openSchedules)
 * now open the one canonical panel. Entry-point names are preserved
 * so ribbon/palette/catalogue references keep working.
 */
import { isSchedulesVisible, toggleSchedules } from "./schedules-panel";

export function setupSchedulesUI() {
  return openSchedulesModal;
}

/** Open the canonical Schedules panel (never toggles it shut). */
export function openSchedulesModal() {
  if (!isSchedulesVisible()) toggleSchedules();
}
