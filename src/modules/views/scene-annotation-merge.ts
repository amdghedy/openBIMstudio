/**
 * The scene a sheet viewport draws: the generator's own layers with the
 * annotation layer's entities ADDED to what the generator already put there.
 *
 * The plan generator places grid bubbles and matchlines on the annotation
 * layer (generators/plan.ts); buildAnnotationLayer places dimensions, tags,
 * notes, callouts and revision clouds on it. Assigning one over the other
 * silently dropped the first set, so every published sheet lost its bubbles and
 * its matchlines while the plan showed them.
 *
 * ORDER: the generator's entities come first and the annotation layer's are
 * appended, so a dimension, tag or note draws over a bubble ring or a matchline
 * dash rather than under it. The user's own annotations are the last thing on
 * the sheet; bubbles and the matchline are structure. All call sites
 * (sheet-composer, sheet-pdf, batch-plotter, views/sheets panels) use this
 * order, so the on-screen sheet and the published PDF stack identically.
 *
 * DETAIL: filled / masking / plan regions ride the scene's `detail` layer,
 * between symbols and annotation. A masking region must cover model
 * linework (so it cannot sit under the cut layer) and must not cover a
 * dimension, tag or bubble (so it cannot sit in the annotation layer
 * either, appended after them).
 *
 * NO OVERLAP, so a plain concatenation is enough and no identity merge is
 * needed: the generator emits only grid bubble circles, bubble labels, and
 * matchline polylines with their A/B labels, while buildAnnotationLayer emits
 * only dimensions, tags, notes, callouts and revision clouds. Neither side can
 * produce an entity the other produces. If that ever stops being true, merge by
 * identity here rather than concatenating.
 *
 * This lives in its own module, with type-only imports, so it can be tested
 * without the DOM-bound stores the annotation layer itself pulls in.
 */
import type { Scene2D, SceneEntity } from "./scene";

export function withAnnotationLayer(
  base: Scene2D,
  entities: readonly SceneEntity[],
  detailEntities: readonly SceneEntity[] = [],
): Scene2D {
  return {
    ...base,
    layers: {
      ...base.layers,
      detail: [...(base.layers.detail ?? []), ...detailEntities],
      annotation: [...base.layers.annotation, ...entities],
    },
  };
}
