/**
 * Schedule view generator — renders a saved schedule as a paper-space table.
 *
 * Thin store shell over the pure layout module (schedule-sheet-layout.ts):
 * resolves the saved definition, runs the schedule engine, then assembles
 * the paper-true table scene. Kept separate so the layout math stays
 * DOM-free and unit-testable (house test pattern).
 *
 * Split parts (Batch 7 Wave 4): a view carrying schedule.part slices
 * the CURRENT run at render time, so definition/model edits reflow
 * every part; grand totals print on the last part only, and a part
 * past the end of a shrunken run states so instead of printing stale
 * rows. The run is never cached here — a placed schedule always
 * reflects the stored definition and the model as they are now.
 */

import type { ViewDef } from "../types";
import type { Scene2D } from "../scene";
import { runSchedule } from "../../schedules/schedule-generator";
import { getSavedSchedule } from "../../schedules/schedule-store";
import {
  emptyScheduleScene,
  buildScheduleSceneFromRun,
} from "../../schedules/schedule-sheet-layout";
import {
  countDataRows,
  schedulePartTitle,
  sliceSchedulePart,
} from "../../schedules/schedule-split";
import { scheduleUnitsFromConfig } from "../../schedules/schedule-display";
import { units } from "../../../core/units";

/** Full generator: resolve the saved schedule, run it, emit the table scene. */
export async function generateScheduleScene(viewDef: ViewDef): Promise<Scene2D> {
  const id = viewDef.schedule?.scheduleId;
  if (!id) return emptyScheduleScene("Schedule view not configured");
  const stored = getSavedSchedule(id);
  if (!stored) return emptyScheduleScene(`Saved schedule not found (${id})`);
  const run = await runSchedule(stored);
  // Spatial columns print in the project's display units (ft-in / ft² / ft³ for US projects); data stays SI.
  const displayUnits = scheduleUnitsFromConfig(units.getConfig());
  const part = viewDef.schedule?.part;
  if (!part) return buildScheduleSceneFromRun(stored, run, displayUnits);

  const rows = sliceSchedulePart(stored, run.rows, part);
  const isLast = part.index >= part.count;
  const totalData = countDataRows(run.rows);
  return buildScheduleSceneFromRun(
    // Grand totals on the last part only — a continuation must not
    // print a total that reads as the whole schedule's.
    isLast ? stored : { ...stored, showTotals: false },
    { ...run, rows },
    displayUnits,
    {
      title: schedulePartTitle(stored.name, part),
      emptyMessage:
        `Part ${part.index} of ${part.count} has no rows — the schedule now ` +
        `has ${totalData} data row(s). Re-split it from the Schedules panel.`,
    },
  );
}
