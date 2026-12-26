/**
 * Tag engine.
 *
 * A tag is a reference + a tag type (Batch 5 Wave 3). This module
 * reads the type's label parameter from the referenced element —
 * live, so a rename/retype/material change relabels the tag — and
 * produces Scene2D bubble/text + optional leader entities in the
 * type's shape, size and orientation. Pre-type tags keep their box
 * bubble and kind label (category = element name, as placed), except
 * material, which now reads the assigned material's actual name
 * instead of only properties.material.
 *
 * A tag whose element is gone orphans honestly: "?" in orphan ink
 * with a dashed bubble at the reference's cached position when one
 * exists, no leader, valid=false so the layer counts it invalid —
 * never the frozen label of an element that no longer exists.
 */

import type { AuthoredElement } from "../projects/types";
import { resolveReference, type ReferenceContext } from "./references";
import type { Tag } from "./annotations";
import type { SceneEntity } from "./scene";
import { paperToWorld } from "./scene";
import {
  getTagType, tagTypeLabel, resolveTagStyle, tagEntities,
  elementMaterialName, ORPHAN_TAG_TEXT,
} from "./tag-types";

export interface ResolvedTag {
  entities: SceneEntity[];
  text: string;
  valid: boolean;
  /** Element gone: entities (when a cached position exists) draw the
   *  orphan mark; the tag stays selectable so it can be deleted. */
  orphaned?: boolean;
}

export function tagText(
  tag: Tag,
  el: AuthoredElement | null,
  ctx: ReferenceContext = {},
): string {
  if (tag.override) return tag.override;
  if (!el) return ORPHAN_TAG_TEXT;
  if (tag.typeId) {
    return tagTypeLabel(getTagType(tag.typeId), el, {
      levels: ctx.levels, viewId: tag.viewId,
    });
  }
  switch (tag.kind) {
    case "category": return el.name;
    case "material": return elementMaterialName(el) || "\u2014";
    case "room": {
      const n = el.properties?.roomNumber;
      const nm = el.properties?.roomName;
      if (n && nm) return `${n} \u00B7 ${nm}`;
      if (n) return String(n);
      if (nm) return String(nm);
      return "\u2014";
    }
    case "custom": {
      const k = tag.field;
      if (!k) return "\u2014";
      return String(el.properties?.[k] ?? el.params[k as keyof typeof el.params] ?? "\u2014");
    }
  }
}

/** A datum's own label: the grid letter or the level name the tag names. */
function datumTagText(tag: Tag, ctx: ReferenceContext): string {
  const id = tag.ref.elementId;
  const grid = ctx.grids?.find((g) => g.id === id);
  if (grid) return grid.label;
  const level = ctx.levels?.find((l) => l.id === id);
  if (level) return level.name;
  return ORPHAN_TAG_TEXT;
}

export function resolveTag(
  tag: Tag,
  elements: readonly AuthoredElement[],
  viewScale: number,
  ctx: ReferenceContext = {},
): ResolvedTag {
  const el = elements.find((e) => e.id === tag.ref.elementId) ?? null;
  const style = resolveTagStyle(tag, true);
  const anchor = resolveReference(tag.ref, elements, ctx);
  // A tag can point at a datum rather than an element: a grid or level label
  // resolves from the reference context, and there is no element to name. It is
  // valid when its anchor resolves; demanding an element here orphaned every
  // grid tag in a drawing that had one.
  const datumRef = tag.ref.kind === "grid" || tag.ref.kind === "level";
  if (!anchor || (!el && !datumRef)) {
    // Orphan: draw the mark where the element was last known, when
    // the reference cached a position; without one there is nowhere
    // honest to draw, so no entities (the layer counts it invalid).
    const cached = tag.ref.cachedPosition;
    if (!cached) return { entities: [], text: ORPHAN_TAG_TEXT, valid: false, orphaned: true };
    const tx = cached[0] + paperToWorld(tag.offsetMm[0], viewScale);
    const tz = cached[2] + paperToWorld(tag.offsetMm[1], viewScale);
    return {
      entities: tagEntities(tx, tz, ORPHAN_TAG_TEXT, style, viewScale, { orphan: true }),
      text: ORPHAN_TAG_TEXT, valid: false, orphaned: true,
    };
  }

  const text = el ? tagText(tag, el, ctx) : datumTagText(tag, ctx);
  const [ax, , az] = anchor;
  const tx = ax + paperToWorld(tag.offsetMm[0], viewScale);
  const tz = az + paperToWorld(tag.offsetMm[1], viewScale);

  const entities: SceneEntity[] = [];
  if (tag.leader && tag.leaderShape !== "none") {
    entities.push({
      kind: "line",
      x1: ax, z1: az, x2: tx, z2: tz,
      stroke: { color: style.color, widthPt: 0.18, dash: null },
      subcategory: "Leader",
    });
  }
  entities.push(...tagEntities(tx, tz, text, style, viewScale));
  return { entities, text, valid: true };
}
