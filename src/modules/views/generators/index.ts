/**
 * Shared scene dispatch (Batch 3 Wave 1).
 *
 * Five surfaces used to copy-paste the same kind -> generator chain
 * (Views panel, Sheets panel, sheet SVG composer, sheet PDF, batch
 * plotter), each ending in emptyScene() for the kinds it did not
 * know. That is how detail / drafting views rendered blank
 * everywhere while their ViewDefs existed: adding a generator meant
 * finding every chain. This is the one chain; surfaces call it and
 * keep their own caching / annotation merge / effective-scale work.
 *
 * Kinds with no 2D generator (stored "3d") still return an empty
 * scene — the surfaces that place them say so in their own chrome.
 */

import type { ViewDef } from "../types";
import type { Scene2D } from "../scene";
import { emptyScene } from "../scene";
import { generatePlanScene } from "./plan";
import { generateSectionScene } from "./section";
import { generateElevationScene } from "./elevation";
import { generateScheduleScene } from "./schedule";
import { generateLegendScene } from "./legend";
import { generateDetailScene } from "./detail";
import { generateDraftingScene } from "./drafting";

export interface GenerateSceneOptions {
  /**
   * Reserved for surface-specific generation hints. No generator
   * reads options yet; the parameter exists so call sites that will
   * need one do not fork the dispatch again.
   */
  [key: string]: unknown;
}

export async function generateSceneForView(
  view: ViewDef,
  _opts: GenerateSceneOptions = {},
): Promise<Scene2D> {
  switch (view.kind) {
    case "plan":
    case "rcp":
      return generatePlanScene(view);
    case "section":
      return generateSectionScene(view);
    case "elevation":
      return generateElevationScene(view);
    case "schedule":
      return generateScheduleScene(view);
    case "legend":
      return generateLegendScene(view);
    case "detail":
      return generateDetailScene(view);
    case "drafting":
      return generateDraftingScene(view);
    default:
      return emptyScene();
  }
}
