/**
 * Per-category cuttability for V/G.
 *
 * A view's V/G row can say a category is drawn as a projection instead of being
 * cut. Revit has this per category ("Cut" / "Projection" line styles), and it is
 * what makes casework, furniture and site elements read correctly on a plan: the
 * cut plane passes through them, but the drawing shows them in projection rather
 * than slicing them.
 *
 * The decision is one pure function so the plan generator and the section
 * generator cannot drift, and so it is unit-testable without a model, a store or
 * a DOM (see tests/vg-category-cut.test.cjs).
 */

/** What the view asks for this category where the cut plane meets it. */
export type CategoryCutMode = "cut" | "projection";

/**
 * The category's cut mode. Anything but an explicit "projection" cuts, which is
 * the behaviour every view had before the setting existed.
 */
export function resolveCategoryCut(
  ov: { cut?: CategoryCutMode | null } | null | undefined,
): CategoryCutMode {
  return ov?.cut === "projection" ? "projection" : "cut";
}

/**
 * Demote a cut classification to the below-cut band when the category is not
 * cut. Every other classification is returned unchanged: the setting says what
 * to do where the cut plane meets the element, not where it draws otherwise.
 */
export function demoteCut<K extends string>(elevKind: K, mode: CategoryCutMode): K | "below" {
  return elevKind === "cut" && mode === "projection" ? "below" : elevKind;
}
