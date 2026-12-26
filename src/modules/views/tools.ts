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
import {
  getElements,
  getSelectedIds,
  setSelectedAuthored,
  rebuildAuthored,
  markAuthoringDirty,
  getLevels,
  getGrids,
} from "../../features/authoring";
import { history } from "../../features/history";
import { promptLine } from "../../features/form-modal";
import { isViewOnly } from "../collaboration/share-session";
import { pickReference } from "./hit-test";
import { assignKeynote } from "../keynotes/types";
import { getToolKeynote } from "../keynotes/tool-state";
import {
  addDimension, addTag, addCallout, addDetailCallout, addNote,
  getTags, removeTag,
  nextCalloutLabel, DEFAULT_DIM_STYLES,
} from "./annotations";
import {
  tagTypeForPlacement, tagTypeLabel, getTagType,
} from "./tag-types";
import { buildTagAll, elementAnchor, type TagLike } from "./plan-tags";
import { makeReference } from "./references";
import { getDimensionType } from "./dimension-types";
import {
  getTextType, DEFAULT_CANONICAL_TEXT_TYPE_ID,
} from "./text-types";
import { markAnnotationsChanged, notifyAnnotationChange } from "./annotation-store";
import {
  addDetailItem, newDetailItemId, DEFAULT_DETAIL_LINE_STYLE,
  repeatingDetailCount, draftingDimensionText,
} from "./detail-items";
import { addRegion } from "../filled-regions/types";
import { createView, createDetailView, uniqueViewName, updateView, getView } from "./store";
import {
  defaultElevationOrigin, snapElevationDirection,
} from "./elevation-marker";
import { planAnnotationSet } from "./plan-annotation-source";
import type { Dimension, Tag } from "./annotations";
import type { Reference } from "./references";
import {
  createPlanModifySession,
  applyPlanModifyOutcome,
  verbForTool,
  PLAN_MODIFY_VERBS,
  type PlanModifySession,
  type PlanModifyVerb,
  type PlanModifyApplyDeps,
} from "../plan/plan-modify";

export type ActiveTool =
  | "select"
  | "dim-aligned"
  | "dim-linear"
  | "tag-category"
  | "keynote"
  | "section-line"
  | "elevation-marker"
  | "detail-callout"
  | "detail-line"
  | "detail-text"
  | "detail-component"
  | "repeating-detail"
  | "break-line"
  | "north-arrow"
  | "view-reference"
  | "drafting-dimension"
  | "filled-region"
  | "copy"
  | "mirror"
  | "rotate"
  | "align"
  | "trim"
  | "extend"
  | "split"
  | "offset"
  | "array"
  | "array-radial";

export interface ToolClickResult {
  newSectionViewId?: string;
  /** Set when the elevation-marker tool created an elevation view. */
  newElevationViewId?: string;
  /** Set when the detail-callout tool created a detail view. */
  newDetailViewId?: string;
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
  /** The model changed — the caller must re-render its surface. */
  modelChanged?: boolean;
  /** The tool selection changed — the caller must re-render highlights. */
  selectionChanged?: boolean;
}

export interface ToolClickMods {
  ctrl?: boolean;
  shift?: boolean;
  /**
   * Who records a section marker. "caller" = the surface that forwarded
   * the picks keeps its own record (the plan workspace's callout, the
   * richer surface), so tools.ts must NOT also write a canonical callout
   * for the same cut — two records drew the marker twice on sheets.
   * Default (Views panel): the canonical callout is the only record.
   */
  sectionMarkerOwner?: "caller" | "canonical";
}

/** R5: the modify tools are edit tools, so they share the view-only /
 *  review guards in setTool with dimensions and tags. */
const MODIFY_TOOLS = new Set<string>(PLAN_MODIFY_VERBS.map((v) => v.tool));

class ToolStateImpl {
  active: ActiveTool = "select";
  pendingRef: Reference | null = null;
  pendingPoint: [number, number] | null = null;
  /** R5: the modify working set — seeded from the authored selection when
   *  a modify tool arms, and kept in sync with it by select-mode clicks. */
  selectedIds = new Set<string>();
  /** R5: the live modify session for the armed verb (null otherwise). */
  modifySession: PlanModifySession | null = null;
  /** Filled-region polygon being captured (detail/drafting authoring). */
  pendingPolygon: Array<[number, number]> = [];
  /** Catalogue component the detail-component tool will place. */
  pendingComponentId: string | null = null;
  /** BIM line style the detail-line tool will draw with (Wave 2). */
  pendingLineStyleId: string | null = null;
  /** Text the detail-text tool will place (prompted before arming). */
  pendingNoteText: string | null = null;
  /** Text type the detail-text tool stamps (Batch 5 Wave 2). */
  pendingNoteTypeId: string | null = null;
  /** Leader placement: first click is the target, second the text. */
  pendingNoteLeader = false;
  pendingNoteLeaderTarget: [number, number] | null = null;
  /** Tag type the tag tool stamps ("auto"/null = by category). */
  pendingTagTypeId: string | null = null;
  /** Leader override for placed tags; null = the type's default. */
  pendingTagLeader: boolean | null = null;
  /** Repeating detail spacing (frame mm) + exact count (null = fill). */
  pendingRepeatingSpacingMm = 225;
  pendingRepeatingCount: number | null = null;
  /** Break-line style the break-line tool will place. */
  pendingBreakStyle: "zigzag" | "s" = "zigzag";
  /** View the view-reference tool will point at. */
  pendingViewReferenceId: string | null = null;

  setPendingComponent(id: string | null): void { this.pendingComponentId = id; }
  setPendingLineStyle(id: string | null): void { this.pendingLineStyleId = id; }
  setPendingNoteText(text: string | null): void { this.pendingNoteText = text; }
  setPendingNoteType(id: string | null): void { this.pendingNoteTypeId = id; }
  setPendingNoteLeader(on: boolean): void {
    this.pendingNoteLeader = on;
    this.pendingNoteLeaderTarget = null;
  }
  setPendingTagType(id: string | null): void { this.pendingTagTypeId = id; }
  setPendingTagLeader(on: boolean | null): void { this.pendingTagLeader = on; }
  setPendingRepeating(spacingMm: number, count: number | null): void {
    if (Number.isFinite(spacingMm) && spacingMm > 0) {
      this.pendingRepeatingSpacingMm = spacingMm;
    }
    this.pendingRepeatingCount =
      count !== null && Number.isFinite(count) && count >= 1
        ? Math.floor(count) : null;
  }
  setPendingBreakStyle(style: "zigzag" | "s"): void {
    this.pendingBreakStyle = style;
  }
  setPendingViewReference(id: string | null): void {
    this.pendingViewReferenceId = id;
  }

  /** The plan canvas seeds the modify working set from its own selection
   *  before arming a verb (call before setTool). */
  setSelection(ids: string[]): void {
    this.selectedIds = new Set(ids);
  }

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
    // R5: arming a modify verb starts its session. A selection verb with
    // nothing selected refuses to arm — Revit likewise needs a selection
    // before Copy / Mirror / Rotate / Array. Pick-driven verbs (align /
    // trim / extend / split / offset) take their element from the click.
    const verb = verbForTool(t);
    if (verb) {
      const meta = PLAN_MODIFY_VERBS.find((v) => v.verb === verb)!;
      if (this.selectedIds.size === 0) {
        this.selectedIds = new Set(getSelectedIds());
      }
      if (meta.needsSelection && this.selectedIds.size === 0) {
        try {
          window.dispatchEvent(new CustomEvent("obs-toast", {
            detail: { message: `Select elements first, then ${meta.label}.`, kind: "info" },
          }));
        } catch { /* */ }
        return;
      }
      this.modifySession = createPlanModifySession(verb, {
        elements: getElements(),
        selectionIds: [...this.selectedIds],
        levels: getLevels(),
        grids: getGrids(),
      });
    } else {
      this.modifySession = null;
    }
    this.active = t;
    this.pendingRef = null;
    this.pendingPoint = null;
    this.pendingPolygon = [];
  }

  cancel(): void {
    this.pendingRef = null;
    this.pendingPoint = null;
    this.pendingPolygon = [];
    this.modifySession = null;
  }

  getHint(): string {
    if (this.modifySession) return this.modifySession.nextPrompt();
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
      case "keynote":
        return getToolKeynote()
          ? "Click an element to attach the selected keynote."
          : "Pick a keynote in the Keynotes panel first.";
      case "section-line":
        return this.pendingPoint
          ? "Click second point of section cut line."
          : "Click first point of section cut line.";
      case "elevation-marker":
        return this.pendingPoint
          ? "Click the way the elevation looks (snaps to N/S/E/W)."
          : "Click where the elevation marker stands.";
      case "detail-callout":
        return this.pendingPoint
          ? "Click the opposite corner of the detail region."
          : "Click the first corner of the detail region.";
      case "detail-line":
        return this.pendingPoint
          ? "Click the next point of the detail line (Select tool to finish)."
          : "Click the first point of the detail line.";
      case "detail-text":
        return this.pendingNoteLeader && !this.pendingNoteLeaderTarget
          ? "Click the point the leader arrow should end at."
          : "Click where the text note goes.";
      case "detail-component":
        return this.pendingComponentId
          ? "Click where the detail component goes."
          : "Pick a detail component in the toolbar first.";
      case "repeating-detail":
        return this.pendingPoint
          ? "Click the end of the repeating run."
          : this.pendingComponentId
            ? `Click the start of the repeating run (${this.pendingRepeatingSpacingMm} mm spacing${this.pendingRepeatingCount ? `, ${this.pendingRepeatingCount} copies` : ", filling to the end"}).`
            : "Pick a detail component in the toolbar first.";
      case "break-line":
        return this.pendingPoint
          ? "Click the other end of the break line."
          : `Click the first end of the ${this.pendingBreakStyle === "s" ? "S" : "zigzag"} break line.`;
      case "north-arrow":
        return "Click where the north arrow goes (it follows True North).";
      case "view-reference":
        return this.pendingViewReferenceId
          ? "Click where the view reference goes."
          : "Pick the referenced view in the toolbar first.";
      case "drafting-dimension":
        return this.pendingPoint
          ? "Click the second point to measure."
          : "Click the first point to measure (frame distance, true size).";
      case "filled-region":
        return this.pendingPolygon.length
          ? `Click the next region corner (${this.pendingPolygon.length} placed; click the first corner to close).`
          : "Click the first corner of the filled region.";
      default:
        return "Ready.";
    }
  }

  async click(
    worldX: number,
    worldZ: number,
    viewId: string,
    _viewScale: number,
    toleranceWorld: number,
    viewKind: string,
    mods?: ToolClickMods,
  ): Promise<ToolClickResult> {
    // R5: modify verbs run their session here — one implementation for
    // both plan surfaces (the Views panel calls click() directly, the main
    // plan canvas forwards its picks here). Async: array/offset options
    // prompt mid-tool via promptLine.
    const verb = verbForTool(this.active);
    if (verb) {
      if (viewKind !== "plan" && viewKind !== "rcp") {
        return { feedback: "Modify tools work in plan views only." };
      }
      return this.clickModify(verb, worldX, worldZ, toleranceWorld);
    }
    // Per-tool kind gate (Batch 3 Wave 1, extended Batch 5 Wave 4):
    // dimensions / tags / keynotes / section lines / detail callouts
    // are plan-frame tools (their references resolve in plan
    // coordinates). Detail line / text / component / repeating
    // detail / break line / view reference author whichever frame
    // is on screen — plan, detail, drafting, section or elevation —
    // bound to that view. Filled regions stay detail/drafting (the
    // plan workspace owns plan regions); north arrows need a plan
    // frame to mean anything; drafting dimensions are the
    // free-point dimension for frames canonical dimensions cannot
    // enter. Each refusal says which views the tool works in and
    // places nothing.
    const planLike = viewKind === "plan" || viewKind === "rcp";
    const detailLike = viewKind === "detail" || viewKind === "drafting";
    const sectionLike = viewKind === "section" || viewKind === "elevation";
    const frameLike = planLike || detailLike || sectionLike;
    if (this.active === "select") {
      if (!planLike) {
        // Drafting/detail selection is the annotation-interactions
        // layer's (notes + detail items); element select is plan-only.
        return {
          feedback: detailLike
            ? "Select mode — click a note or detail item; Delete removes it."
            : "Selection is enabled in plan views only.",
        };
      }
      return this.clickSelect(worldX, worldZ, toleranceWorld, mods);
    }
    const frameAuthoring =
      this.active === "detail-line" || this.active === "detail-text"
      || this.active === "detail-component" || this.active === "repeating-detail"
      || this.active === "break-line" || this.active === "view-reference";
    if (frameAuthoring && !frameLike) {
      return { feedback: "Detail line, text, components, repeating detail, break lines and view references author plan, detail, drafting, section and elevation views — open one first; nothing was placed." };
    }
    if (this.active === "filled-region" && !detailLike) {
      return { feedback: "Filled regions author drafting and detail views here (plan regions live in the Plan Workspace) — nothing was placed." };
    }
    if (this.active === "north-arrow" && !planLike && viewKind !== "detail") {
      return { feedback: "North arrows belong on a plan, ceiling plan or detail view — this frame has no north; nothing was placed." };
    }
    if (this.active === "drafting-dimension" && !detailLike && !sectionLike) {
      return { feedback: planLike
        ? "Plans measure with the Dim Aligned / Dim Linear tools (element-referenced) — the drafting dimension is for drafting, detail, section and elevation frames; nothing was placed."
        : "Drafting dimensions author drafting, detail, section and elevation views — open one first; nothing was placed." };
    }
    const planAuthoring = !frameAuthoring
      && this.active !== "filled-region"
      && this.active !== "north-arrow"
      && this.active !== "drafting-dimension";
    if (planAuthoring && !planLike) {
      return {
        feedback: this.active === "detail-callout"
          ? "Switch to a plan or ceiling plan first, then draw the detail callout."
          : this.active === "elevation-marker"
            ? "Switch to a plan or ceiling plan first, then place the elevation marker — nothing was placed."
            : this.active === "section-line"
              ? "Switch to a plan or ceiling plan first, then draw the section line — nothing was placed."
              : sectionLike
                ? "Element-referenced dimensions and tags resolve in plan coordinates and cannot be placed in a section/elevation yet — use Draft Dim (free-point) and Text here; nothing was placed."
                : "Dimensions and tags are enabled in plan views only.",
      };
    }
    // Section stored frame (Batch 5 Wave 4): annotation x is stored
    // as distance along the cut direction; the scene reverses X
    // when the section looks left, so a click converts back before
    // anything is stored (the annotation layer mirrors on render,
    // keeping ink attached to the model across a flip).
    const sectionSign = viewKind === "section"
      && getView(viewId)?.section?.lookDir === "left" ? -1 : 1;
    const frameX = sectionSign * worldX;
    const frameZ = worldZ;
    // Annotation writers bind to the view on screen, which the caller
    // names. An empty id used to be stored verbatim (dims/tags under
    // viewId "") or silently rebound to the first plan in the store
    // (keynotes, section markers) — either way the annotation drew on
    // the wrong plan or on none. Refuse honestly instead.
    if (!viewId) {
      return { feedback: "No active view — open a view first; nothing was placed." };
    }

    // Detail callout: two opposite corners on a parent plan create
    // the detail view and its canonical callout in one step. The
    // callout is canonical-only (no plan-workspace copy), so every
    // surface draws the same record.
    if (this.active === "detail-callout") {
      if (!this.pendingPoint) {
        this.pendingPoint = [worldX, worldZ];
        return { feedback: "Click the opposite corner of the detail region." };
      }
      const [ax, az] = this.pendingPoint;
      const region = {
        x: Math.min(ax, worldX),
        y: Math.min(az, worldZ),
        w: Math.abs(worldX - ax),
        h: Math.abs(worldZ - az),
      };
      if (region.w < 0.1 || region.h < 0.1) {
        return { feedback: "Detail region is too small — click further away." };
      }
      const detail = createDetailView(viewId, region, 20);
      if (!detail) {
        this.pendingPoint = null;
        return { feedback: "Could not create the detail — callouts crop a plan or ceiling plan view." };
      }
      addDetailCallout({
        id: `detail-callout-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        viewId,
        region,
        linkedViewId: detail.id,
        color: "#7c3aed",
        createdAt: Date.now(),
      });
      this.pendingPoint = null;
      notifyAnnotationChange();
      return {
        newDetailViewId: detail.id,
        feedback: `${detail.name} created at 1:20 — its callout is drawn on this plan; place it on a sheet for the cross-reference.`,
      };
    }

    // Frame authoring: free points in the view's own frame (stored
    // frame — frameX/frameZ already converted for a flipped
    // section), no model reference needed.
    if (this.active === "detail-line") {
      if (!this.pendingPoint) {
        this.pendingPoint = [frameX, frameZ];
        return { feedback: "Click the next point of the detail line." };
      }
      const from = this.pendingPoint;
      if (Math.hypot(frameX - from[0], frameZ - from[1]) < 1e-6) {
        return { feedback: "Detail line segment has no length — click further away." };
      }
      addDetailItem({
        id: newDetailItemId(),
        viewId,
        kind: "line",
        points: [from, [frameX, frameZ]],
        style: { ...DEFAULT_DETAIL_LINE_STYLE },
        ...(this.pendingLineStyleId ? { lineStyleId: this.pendingLineStyleId } : {}),
        createdAt: Date.now(),
      });
      // Chain: the next click continues from here.
      this.pendingPoint = [frameX, frameZ];
      notifyAnnotationChange();
      return { feedback: "Detail line placed — click to continue, Select tool to finish.", modelChanged: true };
    }

    if (this.active === "detail-text") {
      // Leader placement (Batch 5 Wave 2): first click is the point
      // being annotated, second click is where the text goes.
      if (this.pendingNoteLeader && !this.pendingNoteLeaderTarget) {
        this.pendingNoteLeaderTarget = [frameX, frameZ];
        return { feedback: "Leader target set — click where the text note goes." };
      }
      let text = this.pendingNoteText;
      if (!text) {
        text = await promptLine("Text note", "Note text", "");
        if (!text || !text.trim()) {
          this.pendingNoteLeaderTarget = null;
          return { feedback: "Text note cancelled — nothing was placed." };
        }
      }
      const type = getTextType(this.pendingNoteTypeId ?? DEFAULT_CANONICAL_TEXT_TYPE_ID);
      const leaderTarget = this.pendingNoteLeaderTarget ?? undefined;
      addNote({
        id: `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        viewId,
        x: frameX,
        z: frameZ,
        text: text.trim(),
        // Legacy snapshot fields mirror the type at placement; the
        // type governs rendering from here on.
        sizePt: type.sizeMm,
        color: type.color,
        rotation: 0,
        anchor: type.align === "centre" ? "middle" : type.align === "right" ? "end" : "start",
        typeId: type.id,
        ...(leaderTarget ? { leader: true, leaderTarget } : {}),
      });
      this.pendingNoteText = null;
      this.pendingNoteLeaderTarget = null;
      notifyAnnotationChange();
      return {
        feedback: leaderTarget
          ? `Text note placed with leader (${type.name}).`
          : `Text note placed (${type.name}).`,
        modelChanged: true,
      };
    }

    if (this.active === "detail-component") {
      if (!this.pendingComponentId) {
        return { feedback: "Pick a detail component in the toolbar first — nothing was placed." };
      }
      addDetailItem({
        id: newDetailItemId(),
        viewId,
        kind: "component",
        componentId: this.pendingComponentId,
        at: [frameX, frameZ],
        rotation: 0,
        scale: 1,
        createdAt: Date.now(),
      });
      notifyAnnotationChange();
      return { feedback: "Detail component placed — click to place another; right-click it (Select tool) to rotate or scale.", modelChanged: true };
    }

    if (this.active === "filled-region") {
      const first = this.pendingPolygon[0];
      if (first && this.pendingPolygon.length >= 3
        && Math.hypot(frameX - first[0], frameZ - first[1]) <= Math.max(toleranceWorld, 0.02)) {
        const boundary = this.pendingPolygon.slice();
        this.pendingPolygon = [];
        addRegion({
          viewId,
          type: "filled",
          boundary,
          pattern: "ANSI31",
          color: "#1f2937",
          background: "rgba(148,163,184,0.16)",
          lineWeightMm: 0.35,
          lineColor: "#1f2937",
        });
        // Regions persist with the project; the store itself is silent.
        markAnnotationsChanged();
        notifyAnnotationChange();
      return { feedback: "Filled region placed.", modelChanged: true };
      }
      this.pendingPolygon.push([frameX, frameZ]);
      return { feedback: this.getHint() };
    }

    // Repeating detail (Batch 5 Wave 4): two clicks run the line;
    // the catalogue component repeats along it at the toolbar
    // spacing, filling to the end or an exact count.
    if (this.active === "repeating-detail") {
      if (!this.pendingComponentId) {
        return { feedback: "Pick a detail component in the toolbar first — nothing was placed." };
      }
      if (!this.pendingPoint) {
        this.pendingPoint = [frameX, frameZ];
        return { feedback: "Click the end of the repeating run." };
      }
      const start = this.pendingPoint;
      const len = Math.hypot(frameX - start[0], frameZ - start[1]);
      if (len < 0.01) {
        return { feedback: "Repeating run is too short — click further away." };
      }
      const item = addDetailItem({
        id: newDetailItemId(),
        viewId,
        kind: "repeating",
        componentId: this.pendingComponentId,
        start,
        end: [frameX, frameZ],
        spacingMm: this.pendingRepeatingSpacingMm,
        ...(this.pendingRepeatingCount
          ? { count: this.pendingRepeatingCount } : {}),
        rotation: 0,
        scale: 1,
        createdAt: Date.now(),
      });
      this.pendingPoint = null;
      notifyAnnotationChange();
      const n = item.kind === "repeating" ? repeatingDetailCount(item) : 0;
      return {
        feedback: `Repeating detail placed: ${n} copies at ${this.pendingRepeatingSpacingMm} mm spacing — right-click it (Select tool) to edit spacing, count or component.`,
        modelChanged: true,
      };
    }

    // Break line (Batch 5 Wave 4): two clicks, zigzag or S jog in
    // the middle, paper-sized so it reads at any view scale.
    if (this.active === "break-line") {
      if (!this.pendingPoint) {
        this.pendingPoint = [frameX, frameZ];
        return { feedback: "Click the other end of the break line." };
      }
      const start = this.pendingPoint;
      if (Math.hypot(frameX - start[0], frameZ - start[1]) < 0.01) {
        return { feedback: "Break line is too short — click further away." };
      }
      addDetailItem({
        id: newDetailItemId(),
        viewId,
        kind: "break-line",
        start,
        end: [frameX, frameZ],
        style: this.pendingBreakStyle,
        createdAt: Date.now(),
      });
      this.pendingPoint = null;
      notifyAnnotationChange();
      return {
        feedback: `${this.pendingBreakStyle === "s" ? "S" : "Zigzag"} break line placed — click to place another.`,
        modelChanged: true,
      };
    }

    // North arrow (Batch 5 Wave 4): placeable and movable in the
    // view; the needle resolves true north at render, so it
    // exports on sheets/PDF and rotates when True North changes.
    if (this.active === "north-arrow") {
      addDetailItem({
        id: newDetailItemId(),
        viewId,
        kind: "north-arrow",
        at: [frameX, frameZ],
        createdAt: Date.now(),
      });
      notifyAnnotationChange();
      return {
        feedback: "North arrow placed — it follows True North and prints on the sheet; drag it with the Select tool.",
        modelChanged: true,
      };
    }

    // View reference (Batch 5 Wave 4): bubble pointing at another
    // view; the label (name + sheet/detail number) derives live.
    if (this.active === "view-reference") {
      const targetId = this.pendingViewReferenceId;
      if (!targetId) {
        return { feedback: "Pick the referenced view in the toolbar first — nothing was placed." };
      }
      if (targetId === viewId) {
        return { feedback: "A view reference cannot point at the view it sits in — pick another view; nothing was placed." };
      }
      const target = getView(targetId);
      if (!target) {
        return { feedback: "The referenced view no longer exists — pick another view; nothing was placed." };
      }
      addDetailItem({
        id: newDetailItemId(),
        viewId,
        kind: "view-reference",
        at: [frameX, frameZ],
        targetViewId: targetId,
        createdAt: Date.now(),
      });
      notifyAnnotationChange();
      return {
        feedback: `View reference to "${target.name}" placed — its sheet/detail number updates live.`,
        modelChanged: true,
      };
    }

    // Drafting dimension (Batch 5 Wave 4): free-point dimension
    // for drafting/detail/section/elevation frames. The value is
    // the frame distance at true size, never the paper distance.
    if (this.active === "drafting-dimension") {
      if (!this.pendingPoint) {
        this.pendingPoint = [frameX, frameZ];
        return { feedback: "Click the second point to measure." };
      }
      const start = this.pendingPoint;
      const len = Math.hypot(frameX - start[0], frameZ - start[1]);
      if (len < 1e-6) {
        return { feedback: "Dimension has no length — click further away." };
      }
      addDetailItem({
        id: newDetailItemId(),
        viewId,
        kind: "drafting-dimension",
        start,
        end: [frameX, frameZ],
        offsetMm: 8,
        createdAt: Date.now(),
      });
      this.pendingPoint = null;
      notifyAnnotationChange();
      return {
        feedback: `Dimension placed: ${draftingDimensionText(len)} (frame distance at true size, not paper).`,
        modelChanged: true,
      };
    }

    // Elevation marker (Batch 3 Wave 2): click 1 stands the marker
    // (the view origin), click 2 aims it — the look direction snaps
    // to the nearest cardinal, because elevation configs are
    // cardinal-only. The marker itself is derived from the created
    // ViewDef at render, so there is no marker record to write; the
    // view IS the marker. Free points, like the section tool.
    if (this.active === "elevation-marker") {
      if (!this.pendingPoint) {
        this.pendingPoint = [worldX, worldZ];
        return { feedback: "Click the way the elevation looks (snaps to N/S/E/W)." };
      }
      const [ox, oz] = this.pendingPoint;
      const direction = snapElevationDirection(worldX - ox, worldZ - oz);
      if (!direction) {
        return { feedback: "Click away from the marker to aim the elevation — nothing was placed yet." };
      }
      const label = direction.charAt(0).toUpperCase() + direction.slice(1);
      const ev = createView("elevation", uniqueViewName(`${label} Elevation`));
      const origin: [number, number, number] = [ox, defaultElevationOrigin(direction)[1], oz];
      updateView(ev.id, {
        elevation: { direction, origin, farClip: ev.elevation?.farClip ?? 60 },
      });
      this.pendingPoint = null;
      notifyAnnotationChange();
      return {
        newElevationViewId: ev.id,
        feedback: `${ev.name} created looking ${direction} — its marker is drawn on every plan; double-click the marker to open it.`,
      };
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
      // The marker belongs to the plan on screen — the caller names it
      // (Views panel: its view; plan workspace: annoViewId()).
      const markerViewId = viewId;
      // The label comes first: the section view is named after its marker
      // (Revit does the same), and the marker carries the same letter.
      // Count the plan workspace's own markers too: they are the record
      // for cuts drawn there, so the next letter must skip past them.
      const planMarkers = planAnnotationSet()?.callouts
        .filter((c) => c.viewId === markerViewId).length ?? 0;
      const label = nextCalloutLabel(markerViewId, planMarkers);
      const sv = createView("section", `Section ${label}`);
      if (sv.section) {
        sv.section.cutLine = { x1: sx1, z1: sz1, x2: sx2, z2: sz2 };
      }
      updateView(sv.id, { section: sv.section });
      // Draw the marker in the plan. Until now the cut line lived only on the
      // section view, so a drawn section left no trace where it was cut
      // (documented limitation: plan-annotations).
      if (mods?.sectionMarkerOwner !== "caller") addCallout({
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

    if (this.active === "keynote") {
      // The tag is attached to the element the click picked, scoped to the view
      // on screen: a keynote put on this plan belongs to this plan, and the
      // sheet legend that lists it is the legend of the sheet this plan is on.
      const code = getToolKeynote();
      if (!code) return { feedback: "Pick a keynote in the Keynotes panel first." };
      // Bind to the plan on screen (the caller's view), never the first
      // plan in the store: the tag must draw where it was placed.
      assignKeynote({
        elementId: ref.elementId,
        viewId,
        code,
        // 1.5 m up and to the right of the element: clear of the geometry at
        // any plan scale, and close enough that the leader reads as attached.
        offsetMm: [1500, 1500],
        leader: true,
        number: 0,
      });
      return { feedback: `Keynote ${code} attached.`, modelChanged: true };
    }

    if (this.active === "tag-category") {
      // Typed tag (Batch 5 Wave 3): the chosen type when it can tag
      // this category, else the category's type; leader from the
      // toolbar override or the type's default. The label reads the
      // type's parameter live — the feedback names what it shows.
      const el = elements.find((e) => e.id === ref.elementId);
      const type = tagTypeForPlacement(el?.type ?? "generic", this.pendingTagTypeId);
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
        leader: this.pendingTagLeader ?? type.leader,
        leaderShape: "straight",
        rotation: 0,
        createdAt: Date.now(),
        typeId: type.id,
      };
      addTag(tag);
      const label = el ? tagTypeLabel(type, el, { levels: getLevels(), viewId }) : "";
      return { created: tag, feedback: `Tag created: ${label} (${type.name}).` };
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
        offsetMm: getDimensionType(DEFAULT_DIM_STYLES[0].id).offsetMm,
        createdAt: Date.now(),
      };
      addDimension(dim);
      this.pendingRef = null;
      return { created: dim, feedback: "Dimension created." };
    }

    return { feedback: "Unsupported tool." };
  }

  /**
   * R5: select mode is no longer a no-op — a click picks the element
   * under the cursor (plain = replace, Ctrl/Cmd = toggle, Shift = remove)
   * and syncs the authored selection, so the 3D view and the plan agree.
   * A plain click on empty space clears the selection.
   */
  private clickSelect(
    worldX: number,
    worldZ: number,
    toleranceWorld: number,
    mods?: ToolClickMods,
  ): ToolClickResult {
    const ref = pickReference(getElements(), worldX, worldZ, { tolerance: toleranceWorld });
    if (!ref) {
      if (!mods?.ctrl && !mods?.shift && this.selectedIds.size) {
        this.selectedIds.clear();
        try { setSelectedAuthored([], "replace"); } catch { /* */ }
        return { selectionChanged: true, feedback: "Selection cleared." };
      }
      return { feedback: "No element under the cursor." };
    }
    const id = ref.elementId;
    if (mods?.ctrl) {
      if (this.selectedIds.has(id)) this.selectedIds.delete(id);
      else this.selectedIds.add(id);
    } else if (mods?.shift) {
      this.selectedIds.delete(id);
    } else {
      this.selectedIds = new Set([id]);
    }
    try { setSelectedAuthored([...this.selectedIds], "replace"); } catch { /* */ }
    return { selectionChanged: true, feedback: `${this.selectedIds.size} element(s) selected.` };
  }

  /**
   * R5: drive the armed modify session with one click. Options (offset
   * distance, array count/spacing/angle) prompt the moment the session
   * asks for them; a cancelled prompt cancels the tool. A failed commit
   * ends the tool with the command's diagnostic — nothing half-applied.
   * Copy stays armed for repeat placement; every other verb returns to
   * select after one commit.
   */
  private async clickModify(
    verb: PlanModifyVerb,
    worldX: number,
    worldZ: number,
    toleranceWorld: number,
  ): Promise<ToolClickResult> {
    if (!this.modifySession || this.modifySession.verb !== verb) {
      this.modifySession = createPlanModifySession(verb, {
        elements: getElements(),
        selectionIds: [...this.selectedIds],
        levels: getLevels(),
        grids: getGrids(),
      });
    }
    const session = this.modifySession;
    const ref = pickReference(getElements(), worldX, worldZ, { tolerance: toleranceWorld });
    const fed = session.feedPick({ point: [worldX, worldZ], elementId: ref?.elementId });
    if (!fed.accepted) return { feedback: fed.feedback };
    let guard = 0;
    while (session.needsOptions() && guard++ < 3) {
      const need = session.needsOptions()!;
      const ok = await this.promptModifyOptions(session, need);
      if (!ok) {
        this.modifySession = null;
        this.active = "select";
        return { feedback: "Cancelled." };
      }
    }
    if (!session.isReady()) return { feedback: session.nextPrompt() };
    const outcome = session.commit();
    if (!outcome.ok) {
      this.modifySession = null;
      this.active = "select";
      return { feedback: outcome.diagnostics.map((d) => d.message).join(" ") };
    }
    applyPlanModifyOutcome(outcome, this.modifyApplyDeps());
    const stayArmed = this.active === "copy";
    const n = outcome.changed.length + outcome.created.length;
    const feedback = stayArmed
      ? `${outcome.label}: copy placed — click another target, Esc to finish.`
      : `${outcome.label}: ${n} element(s) changed.`;
    if (!stayArmed) {
      this.modifySession = null;
      this.active = "select";
    }
    return { modelChanged: true, feedback };
  }

  private async promptModifyOptions(
    session: PlanModifySession,
    need: "offset-distance" | "array-linear" | "array-radial",
  ): Promise<boolean> {
    const num = async (title: string, label: string, def: string): Promise<number | null> => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const raw = await promptLine(title, label, def);
        if (raw === null) return null;
        const v = Number(raw);
        if (Number.isFinite(v)) return v;
      }
      return null;
    };
    if (need === "offset-distance") {
      const d = await num("Offset", "Offset distance (m)", "0.5");
      if (d === null || d === 0) return false;
      session.setOptions({ distance: Math.abs(d) });
      return true;
    }
    if (need === "array-linear") {
      const count = await num("Array", "Total in the array, including the original (min 2)", "3");
      if (count === null || !Number.isInteger(count) || count < 2) return false;
      const spacing = await num("Array", "Spacing between copies (m)", "2");
      if (spacing === null || spacing <= 0) return false;
      session.setOptions({ count, spacing });
      return true;
    }
    const count = await num("Array", "Total in the array, including the original (min 2)", "3");
    if (count === null || !Number.isInteger(count) || count < 2) return false;
    const angle = await num("Array", "Total angle (degrees)", "90");
    if (angle === null || angle === 0) return false;
    session.setOptions({ count, totalAngleDeg: angle });
    return true;
  }

  private modifyApplyDeps(): PlanModifyApplyDeps {
    return {
      getElementById: (id) => getElements().find((e) => e.id === id),
      insertElement: (el) => {
        const els = getElements();
        if (!els.some((e) => e.id === el.id)) els.push(el);
      },
      removeElementById: (id) => {
        const els = getElements();
        const i = els.findIndex((e) => e.id === id);
        if (i >= 0) els.splice(i, 1);
      },
      pushHistory: (label, apply, revert) => {
        history.push({ label, apply, revert });
      },
      rebuild: () => {
        rebuildAuthored();
        markAuthoringDirty?.();
      },
    };
  }
}

export const toolState = new ToolStateImpl();

export interface TagAllResult {
  placed: number;
  /** Elements of the category already tagged in this view. */
  skipped: number;
  /** Elements of the category considered (in view, taggable). */
  considered: number;
}

/**
 * Tag All by category for the Views panel (Batch 5 Wave 3) — the
 * canonical-store twin of the Plan Workspace's Tag All, which was
 * the only surface that had it. Tags every untagged element of the
 * chosen category in the active view (level-filtered when the view
 * names a level; elements with no level count as in view, as the
 * plan generator draws them), skips elements already tagged in this
 * view on EITHER store (canonical or plan workspace — the sheet
 * draws both, so tagging again would double-print), and records
 * the whole batch as ONE undo step. Returns honest counts; placing
 * nothing is a result, not a success toast.
 */
export function tagAllCanonical(opts: {
  viewId: string;
  viewScale: number;
  /** Element category, or "all". */
  category: string;
  /** Chosen tag type ("auto"/absent = by category). */
  typeId?: string | null;
  /** Leader override; absent = each type's default. */
  leader?: boolean;
  /** Level the view is bound to, when known. */
  levelId?: string | null;
}): TagAllResult {
  const elements = getElements().filter((el: any) =>
    !opts.levelId || !el.levelId || el.levelId === opts.levelId);
  const categories = opts.category && opts.category !== "all"
    ? [opts.category] : undefined;
  const typeOf = (el: any) => tagTypeForPlacement(el.type ?? "generic", opts.typeId);
  // Existing tags in THIS view from both stores.
  const existing: TagLike[] = [
    ...getTags(opts.viewId).map((t) => ({
      // No plan x/z on a canonical tag: NaN keeps it out of the
      // collision nudging while still counting as already tagged.
      x: Number.NaN, z: Number.NaN, text: "", elementId: t.ref.elementId,
      mode: "category" as const, typeId: t.typeId,
    })),
    ...(planAnnotationSet()?.tags ?? [])
      .filter((t) => !t.viewId || t.viewId === opts.viewId)
      .map((t) => ({
        x: t.x, z: t.z, text: t.text, elementId: t.elementId,
        mode: (t.mode ?? "category") as TagLike["mode"], typeId: t.typeId,
      })),
  ];
  const considered = elements.filter((el: any) =>
    (!categories || categories.includes(el.type))
    && !["grid", "level", "fitting"].includes(el.type)
    && elementAnchor(el)).length;
  const built = buildTagAll(elements, existing, {
    mode: "category",
    categories,
    typeId: (el) => typeOf(el).id,
    label: (el) => tagTypeLabel(typeOf(el), el, { levels: getLevels(), viewId: opts.viewId }),
    leader: opts.leader ?? true,
  });
  if (!built.length) {
    return { placed: 0, skipped: considered, considered };
  }
  const scale = opts.viewScale > 0 ? opts.viewScale : 100;
  const tags: Tag[] = built.map((b) => {
    const el = elements.find((e: any) => String(e.id) === b.elementId);
    const anchor = el ? elementAnchor(el) : null;
    const type = b.typeId ? getTagType(b.typeId) : typeOf(el);
    return {
      id: `tag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      viewId: opts.viewId,
      ref: makeReference("element-center", String(b.elementId), {
        cachedPosition: anchor ? [anchor.x, 0, anchor.z] : undefined,
      }),
      kind: "category",
      // World offset from the element anchor → paper mm at this
      // view's scale (resolveTag converts back the same way).
      offsetMm: anchor
        ? [(b.x - anchor.x) * 1000 / scale, (b.z - anchor.z) * 1000 / scale]
        : [10, 10],
      leader: opts.leader ?? type.leader,
      leaderShape: "straight",
      rotation: 0,
      createdAt: Date.now(),
      typeId: type.id,
    } as Tag;
  });
  const apply = () => { for (const t of tags) addTag(t); };
  const revert = () => { for (const t of tags) removeTag(opts.viewId, t.id); };
  apply();
  history.push({ label: "Tag all", apply, revert });
  notifyAnnotationChange();
  return {
    placed: tags.length,
    skipped: Math.max(0, considered - tags.length),
    considered,
  };
}