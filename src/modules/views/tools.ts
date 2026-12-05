/**
 * Interactive annotation tools.
 *
 * A tiny state machine that the views panel drives with clicks:
 *
 *   select         -> no-op (used for selection in a future pass)
 *   dim-aligned    -> pick ref1, pick ref2, create aligned dimension
 *   dim-linear     -> pick ref1, pick ref2, create linear dimension
 *   tag-category   -> pick ref, create category tag
 *
 * Click coordinates arrive in the view's own 2D plane (which for plan and
 * section views is world (x, z)). The tool returns a result describing what
 * was created or what feedback the UI should show.
 */

import { notify } from "../../core/notify";
import { isReviewMode } from "../review/review-state";
import { getElements } from "../../features/authoring";
import { isViewOnly } from "../collaboration/share-session";
import { pickReference } from "./hit-test";
import { addDimension, addTag, addCallout, nextCalloutLabel, DEFAULT_DIM_STYLES } from "./annotations";
import { createView, updateView, firstPlanViewId } from "./store";
import type { Dimension, Tag } from "./annotations";
import type { Reference } from "./references";

export type ActiveTool = "select" | "dim-aligned" | "dim-linear" | "tag-category" | "section-line";

export interface ToolClickResult {
  newSectionViewId?: string;
  /** Set with newSectionViewId: the marker a plan canvas should draw. */
  sectionMarker?: {
    viewId: string;
    start: [number, number];
    end: [number, number];
    label: string;
    direction: "left" | "right";
  };
  created?: Dimension | Tag;
  feedback?: string;
}

class ToolStateImpl {
  active: ActiveTool = "select";
  pendingRef: Reference | null = null;
  pendingPoint: [number, number] | null = null;

  setTool(t: ActiveTool): void {
    // View-only share link: annotation tools write the document (dimensions,
    // tags, section views). Selection stays available.
    if (t !== "select" && isViewOnly()) {
      try {
        window.dispatchEvent(new CustomEvent("obs-toast", {
          detail: { message: "View-only share link — editing is disabled for this link.", kind: "error" },
        }));
      } catch { /* */ }
      return;
    }
    // Review mode (differentiation item 8) is view-only: dimensions, tags
    // and section lines write into the model, so only select is allowed —
    // markup goes through issues, which is what travels back as BCF.
    if (isReviewMode() && t !== "select") {
      notify("warn", "Review mode is view-only — add an issue instead of editing the model.");
      return;
    }
    this.active = t;
    this.pendingRef = null;
  }

  cancel(): void {
    this.pendingRef = null;
  }

  getHint(): string {
    switch (this.active) {
      case "select":
        return "Select mode — click a row on the left to switch view.";
      case "dim-aligned":
      case "dim-linear":
        return this.pendingRef
          ? "Pick second reference (endpoint / center / face)."
          : "Pick first reference (endpoint / center / face).";
      case "tag-category":
        return "Pick an element to tag.";
      case "section-line":
        return this.pendingPoint
          ? "Click second point of section cut line."
          : "Click first point of section cut line.";
      default:
        return "Ready.";
    }
  }

  click(
    worldX: number,
    worldZ: number,
    viewId: string,
    _viewScale: number,
    toleranceWorld: number,
    viewKind: string,
  ): ToolClickResult {
    if (viewKind !== "plan" && viewKind !== "rcp") {
      return { feedback: "Dimensions and tags are enabled in plan views only." };
    }
    if (this.active === "select") {
      return { feedback: this.getHint() };
    }

    // Section cut lines take free points — Revit lets a section run through
    // empty space and be drawn on an empty model. Only dimension and tag
    // tools need a model reference, so the reference gate below must not
    // apply here (previously an empty model could never produce a section).
    if (this.active === "section-line") {
      if (viewKind !== "plan" && viewKind !== "rcp") {
        return { feedback: "Switch to a plan view first, then draw the section line." };
      }
      if (!this.pendingPoint) {
        this.pendingPoint = [worldX, worldZ];
        return { feedback: "Click second point of section cut line." };
      }
      const [sx1, sz1] = this.pendingPoint;
      const sx2 = worldX;
      const sz2 = worldZ;
      if (Math.hypot(sx2 - sx1, sz2 - sz1) < 0.5) {
        return { feedback: "Section line is too short - click further away." };
      }
      // The main plan canvas forwards picks with an empty view id (it is not
      // the Views panel's preview, which passes its own), so resolve the plan
      // view the marker belongs to — otherwise the callout would be stored
      // under "" and never drawn.
      const markerViewId = viewId || firstPlanViewId();
      // The label comes first: the section view is named after its marker
      // (Revit does the same), and the marker carries the same letter.
      const label = nextCalloutLabel(markerViewId);
      const sv = createView("section", `Section ${label}`);
      if (sv.section) {
        sv.section.cutLine = { x1: sx1, z1: sz1, x2: sx2, z2: sz2 };
      }
      updateView(sv.id, { section: sv.section });
      // Draw the marker in the plan. Until now the cut line lived only on the
      // section view, so a drawn section left no trace where it was cut
      // (documented limitation: plan-annotations).
      if (markerViewId) addCallout({
        id: `callout-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        viewId: markerViewId,
        start: [sx1, sz1],
        end: [sx2, sz2],
        direction: sv.section?.lookDir === "left" ? "left" : "right",
        label,
        linkedViewId: sv.id,
        color: "#dc2626",
        createdAt: Date.now(),
      });
      this.pendingPoint = null;
      return {
        newSectionViewId: sv.id,
        sectionMarker: {
          viewId: markerViewId,
          start: [sx1, sz1],
          end: [sx2, sz2],
          label,
          direction: sv.section?.lookDir === "left" ? "left" : "right",
        },
        feedback: `Section ${label} created - its marker is drawn in the Views-panel plan, opening view.`,
      };
    }

    const elements = getElements();
    const ref = pickReference(elements, worldX, worldZ, { tolerance: toleranceWorld });
    if (!ref) {
      return { feedback: "No reference nearby — click closer to an element." };
    }

    if (this.active === "tag-category") {
      const tag: Tag = {
        id: `tag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        viewId,
        ref,
        kind: "category",
        // 10 mm on paper (1 m world at 1:100): a normal tag standoff. The
        // old 150 mm put the bubble 15 m from the element at 1:100, outside
        // the plan SVG viewBox (model bounds + 3 m padding) and outside
        // sheet viewports, so a tag created by this tool never rendered on
        // any documentation surface. Tags stay draggable to any offset.
        offsetMm: [10, 10],
        leader: true,
        leaderShape: "straight",
        rotation: 0,
        createdAt: Date.now(),
      };
      addTag(tag);
      return { created: tag, feedback: "Tag created." };
    }

    if (this.active === "dim-aligned" || this.active === "dim-linear") {
      if (!this.pendingRef) {
        this.pendingRef = ref;
        return { feedback: this.getHint() };
      }
      const dim: Dimension = {
        id: `dim-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        viewId,
        kind: this.active === "dim-linear" ? "linear" : "aligned",
        styleId: DEFAULT_DIM_STYLES[0].id,
        ref1: this.pendingRef,
        ref2: ref,
        offsetMm: 400,
        createdAt: Date.now(),
      };
      addDimension(dim);
      this.pendingRef = null;
      return { created: dim, feedback: "Dimension created." };
    }

    return { feedback: "Unsupported tool." };
  }
}

export const toolState = new ToolStateImpl();