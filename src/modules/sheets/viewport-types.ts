/**
 * Viewport types — resolution and rotation arithmetic (Batch 6 Wave 2,
 * audit 56-58 + the true-north viewport deferral).
 *
 * A viewport's printed caption style, graphic scale bar and frame come
 * from three layers, most specific first:
 *   1. the per-viewport override (SheetViewport.titleStyle / …)
 *   2. the assigned ViewportTypeDef
 *   3. the historic Standard behaviour (standard caption, bar, solid frame)
 * so a viewport saved before types existed prints exactly as it always
 * did, and editing a type restyles every viewport on it that has not
 * overridden that property.
 *
 * Pure by design (types only): the store, the furniture caption builder,
 * the sheet-layout transform and every drawer share these numbers, and
 * tests/batch6-wave2-viewports.test.cjs compiles the module standalone.
 */
import type {
  SheetViewport, ViewportBorderStyle, ViewportTitleStyle, ViewportTypeDef,
} from "../projects/types";

export type { ViewportBorderStyle, ViewportTitleStyle, ViewportTypeDef };

export interface ResolvedViewportStyle {
  titleStyle: ViewportTitleStyle;
  showScaleBar: boolean;
  borderStyle: ViewportBorderStyle;
}

export const STANDARD_VIEWPORT_STYLE: ResolvedViewportStyle = {
  titleStyle: "standard",
  showScaleBar: true,
  borderStyle: "solid",
};

const TITLE_STYLES: readonly string[] = ["standard", "none", "name", "number-name", "name-scale"];
const BORDER_STYLES: readonly string[] = ["solid", "none", "dashed"];

export function isViewportTitleStyle(v: unknown): v is ViewportTitleStyle {
  return typeof v === "string" && TITLE_STYLES.includes(v);
}

export function isViewportBorderStyle(v: unknown): v is ViewportBorderStyle {
  return typeof v === "string" && BORDER_STYLES.includes(v);
}

/** Override → type → Standard. Unknown stored values fall through a layer. */
export function resolveViewportStyle(
  vp: Pick<SheetViewport, "titleStyle" | "showScaleBar" | "borderStyle">,
  type?: ViewportTypeDef | null,
): ResolvedViewportStyle {
  return {
    titleStyle: isViewportTitleStyle(vp.titleStyle)
      ? vp.titleStyle
      : isViewportTitleStyle(type?.titleStyle)
        ? type.titleStyle
        : STANDARD_VIEWPORT_STYLE.titleStyle,
    showScaleBar: typeof vp.showScaleBar === "boolean"
      ? vp.showScaleBar
      : typeof type?.showScaleBar === "boolean"
        ? type.showScaleBar
        : STANDARD_VIEWPORT_STYLE.showScaleBar,
    borderStyle: isViewportBorderStyle(vp.borderStyle)
      ? vp.borderStyle
      : isViewportBorderStyle(type?.borderStyle)
        ? type.borderStyle
        : STANDARD_VIEWPORT_STYLE.borderStyle,
  };
}

/**
 * Seeded library. Stable ids so a viewport assigned before a save/load
 * round-trip still names the same type, and so the store can default new
 * viewports to Standard without a lookup race.
 */
export const VIEWPORT_TYPE_SEEDS: ViewportTypeDef[] = [
  {
    id: "vp-type-standard", name: "Standard",
    titleStyle: "standard", showScaleBar: true, borderStyle: "solid",
  },
  {
    id: "vp-type-no-title", name: "No Title",
    titleStyle: "none", showScaleBar: false, borderStyle: "none",
  },
  {
    id: "vp-type-presentation", name: "Presentation",
    titleStyle: "name-scale", showScaleBar: true, borderStyle: "none",
  },
];

export const STANDARD_VIEWPORT_TYPE_ID = VIEWPORT_TYPE_SEEDS[0].id;

/**
 * Normalise a viewport rotation to (-180, 180] degrees clockwise.
 * Non-finite input is 0 (unrotated), never NaN geometry downstream.
 */
export function normalizeViewportRotation(deg: number | undefined | null): number {
  if (typeof deg !== "number" || !Number.isFinite(deg)) return 0;
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return Math.abs(a) < 1e-9 ? 0 : Math.round(a * 1e6) / 1e6;
}

/**
 * The viewport rotation that puts TRUE north up on the sheet.
 *
 * Sheet plan scenes are drawn project-north-up and true north lies
 * `trueNorthAngle` degrees CLOCKWISE from project north (modules/north),
 * so rotating the drawing counter-clockwise by that angle — rotation
 * `-trueNorthAngle` in clockwise-positive terms — brings true north to
 * sheet-up. This is the same sign planRotationDeg uses for the plan
 * workspace's true-north orientation.
 */
export function trueNorthViewportRotation(trueNorthAngle: number): number {
  return normalizeViewportRotation(-(Number.isFinite(trueNorthAngle) ? trueNorthAngle : 0));
}

/**
 * View kinds that may sit on more than one sheet (Revit rule): legends
 * and schedules repeat; every model view (plan/RCP, section, elevation,
 * detail, drafting, 3D) exists on exactly one sheet.
 */
export function viewportViewCanRepeat(viewType: SheetViewport["viewType"]): boolean {
  return viewType === "legend" || viewType === "schedule";
}
