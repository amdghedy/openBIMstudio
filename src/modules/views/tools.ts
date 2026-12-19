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
import { addDimension, addTag, addCallout, nextCalloutLabel, DEFAULT_DIM_STYLES } from "./annotations";
import { createView, updateView } from "./store";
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
  }

  cancel(): void {
    this.pendingRef = null;
    this.pendingPoint = null;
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
    if (viewKind !== "plan" && viewKind !== "rcp") {
      return { feedback: "Dimensions and tags are enabled in plan views only." };
    }
    if (this.active === "select") {
      return this.clickSelect(worldX, worldZ, toleranceWorld, mods);
    }
    // Annotation writers bind to the view on screen, which the caller
    // names. An empty id used to be stored verbatim (dims/tags under
    // viewId "") or silently rebound to the first plan in the store
    // (keynotes, section markers) — either way the annotation drew on
    // the wrong plan or on none. Refuse honestly instead.
    if (!viewId) {
      return { feedback: "No active plan view — open a plan view first; nothing was placed." };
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