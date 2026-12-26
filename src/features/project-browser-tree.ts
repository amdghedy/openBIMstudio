/**
 * Project Browser tree model — Revit 2D environment audit gap G11.
 *
 * Pure, DOM-free model for the Project Browser hierarchy, so node tests can
 * execute it directly (compiled with tsc) instead of asserting on DOM.
 *
 * Revit order (audit §2 G11; stable facts: Views first, Sheets before
 * Schedules, Groups before Links):
 *   Views, Sheets, Schedules/Quantities, Families, Groups, Models & Links,
 *   4D Phases.
 *
 * The Views node is subgrouped by view kind (Floor Plans / Ceiling Plans /
 * Elevations / Sections / 3D Views / Detail Views / Drafting Views /
 * Legends), mirroring Revit's browser. A kind subgroup is rendered only
 * when it has something in it: a stored view of that kind, or — for
 * Floor Plans and 3D Views — the app's built-in quick entry (the plan-view
 * panel / the default 3D view). No empty groups are created for view kinds
 * the engine cannot produce: a kind with no stored views and no built-in
 * entry simply has no subgroup. Saved views get their own subgroup.
 *
 * Families lists family definitions with their types as children, plus a
 * Materials subgroup (materials are still listed, as before).
 *
 * Batch 8 Wave 3 (audit 73): organisation schemes. The Views node groups
 * by the active scheme's fields (discipline / view type / level / sheet
 * placement, in order) and sorts by name / sheet / level. The default
 * scheme (group by view type, sort by name) reproduces the tree above
 * exactly, quick entries included. A view with no discipline groups
 * under "Unassigned" — discipline is read, never invented. Every stored
 * view node carries its sheet placement in meta (onSheet + sheetLabel)
 * so the panel can badge it, and the sheet filter ("on-sheet" /
 * "not-on-sheet") prunes stored views before grouping; the text filter
 * still applies on top of whatever the scheme built.
 */

export type ProjectBrowserNodeKind =
  | "root"
  | "views"
  | "view-group"
  | "view-3d"
  | "view-plan"
  | "view-def"
  | "view-saved"
  | "schedules"
  | "schedule"
  | "sheets"
  | "sheet"
  | "families"
  | "family"
  | "family-type"
  | "materials"
  | "material"
  | "links"
  | "link"
  | "groups"
  | "group"
  | "phases"
  | "phase";

export interface ProjectBrowserNode {
  id: string;
  kind: ProjectBrowserNodeKind;
  label: string;
  icon: string;
  count?: number;
  children?: ProjectBrowserNode[];
  meta?: Record<string, unknown>;
}

/** Everything buildTree() needs, gathered by the DOM layer. */
export interface ProjectBrowserTreeInput {
  links: { id: string; label: string }[];
  savedViews: { id: string; name: string }[];
  sheets: { id: string; number: string; name: string }[];
  materials: { id: string; name: string }[];
  families: { id: string; name: string; builtIn?: boolean; types: { id: string; name: string }[] }[];
  groups: { id: string; name: string }[];
  phases: { id: string; name: string; elementCount: number }[];
  /** Stored views from the views module (ViewDef kind + name).
   *  `primaryViewId` marks a dependent view: it nests under its primary
   *  in the tree (Batch 2 Wave 3) instead of listing as a peer.
   *  Batch 8 Wave 3 fields: `discipline` ("" / absent = unassigned),
   *  `levelName` (associated level for plan/RCP, else null) and
   *  `sheetLabel` ("A-101 — Ground Floor" when placed, else null). */
  views: {
    id: string; kind: string; name: string; primaryViewId?: string | null;
    discipline?: string | null; levelName?: string | null; sheetLabel?: string | null;
  }[];
}

/** Fields a browser organisation scheme can group views by. */
export type BrowserGroupField = "discipline" | "viewType" | "level" | "sheetPlacement";
export type BrowserSortField = "store" | "name" | "sheet" | "level";
export type BrowserSheetFilter = "all" | "on-sheet" | "not-on-sheet";

/** One saved Project Browser organisation scheme (audit 73). */
export interface BrowserOrganisationScheme {
  id: string;
  name: string;
  /** Grouping fields, outermost first; empty = flat list. */
  groupBy: BrowserGroupField[];
  sortBy: BrowserSortField;
  sortDir: "asc" | "desc";
  /** Built-in schemes cannot be edited or deleted (duplicate to change). */
  builtIn?: boolean;
}

export const BROWSER_GROUP_FIELDS: readonly { id: BrowserGroupField; label: string }[] = [
  { id: "discipline", label: "Discipline" },
  { id: "viewType", label: "View type" },
  { id: "level", label: "Level" },
  { id: "sheetPlacement", label: "Sheet placement" },
];

export const DEFAULT_BROWSER_SCHEME: BrowserOrganisationScheme = {
  id: "default", name: "Default (by view type)",
  groupBy: ["viewType"], sortBy: "store", sortDir: "asc", builtIn: true,
};

export const BUILT_IN_BROWSER_SCHEMES: readonly BrowserOrganisationScheme[] = [
  DEFAULT_BROWSER_SCHEME,
  {
    id: "by-discipline", name: "By discipline",
    groupBy: ["discipline", "viewType"], sortBy: "name", sortDir: "asc", builtIn: true,
  },
  {
    id: "by-sheet", name: "By sheet placement",
    groupBy: ["sheetPlacement", "viewType"], sortBy: "sheet", sortDir: "asc", builtIn: true,
  },
  {
    id: "by-level", name: "By level",
    groupBy: ["level", "viewType"], sortBy: "name", sortDir: "asc", builtIn: true,
  },
];

/** Discipline group labels in browser order; unset reads "Unassigned". */
export const DISCIPLINE_LABELS: Record<string, string> = {
  ARC: "Architecture (ARC)",
  STR: "Structure (STR)",
  MEP: "MEP",
  COORD: "Coordination (COORD)",
};
const DISCIPLINE_ORDER = ["ARC", "STR", "MEP", "COORD"];

export function disciplineGroupLabel(discipline: string | null | undefined): string {
  const d = (discipline ?? "").trim();
  if (!d) return "Unassigned";
  return DISCIPLINE_LABELS[d] ?? d;
}

/** Root node ids in Revit order. */
export const PROJECT_BROWSER_ROOT_ORDER: readonly string[] = [
  "views",
  "sheets",
  "schedules",
  "families",
  "groups",
  "links",
  "phases",
];

/**
 * View-kind subgroups in Revit browser order. `quickEntry` is the built-in
 * leaf that keeps the subgroup non-empty even with no stored views of that
 * kind (the plan-view panel for Floor Plans, the default 3D view for
 * 3D Views); kinds without one render only when a stored view exists.
 */
export const VIEW_KIND_GROUPS: readonly {
  kind: string;
  label: string;
  icon: string;
  quickEntry?: { id: string; kind: ProjectBrowserNodeKind; label: string; icon: string };
}[] = [
  {
    kind: "plan",
    label: "Floor Plans",
    icon: "📐",
    quickEntry: { id: "view-plan", kind: "view-plan", label: "Floor Plan", icon: "📐" },
  },
  { kind: "rcp", label: "Ceiling Plans", icon: "🔲" },
  { kind: "elevation", label: "Elevations", icon: "🏔" },
  { kind: "section", label: "Sections", icon: "✂️" },
  {
    kind: "3d",
    label: "3D Views",
    icon: "🧊",
    quickEntry: { id: "view-3d", kind: "view-3d", label: "3D View", icon: "🔲" },
  },
  { kind: "detail", label: "Detail Views", icon: "🔍" },
  { kind: "drafting", label: "Drafting Views", icon: "✏️" },
  { kind: "legend", label: "Legends", icon: "📜" },
];

/**
 * View kinds no creation menu may offer bare. Drafting and legend
 * left this list in Batch 3 Wave 1 (both have generators and
 * authoring). "3d" left in Batch 1b: a stored 3D view is created
 * from the current camera (its ViewDef carries the camera and
 * opening it restores that camera), so "New 3D View" produces a
 * real view — it still has no 2D generator, so on a sheet it is
 * the honest empty-viewport placeholder, never a faked raster.
 * Detail stays: a detail view is created by drawing a callout on
 * its parent plan, so a bare "New Detail View" would produce a
 * view with nothing to crop. (The built-in "3D View" quick entry
 * is the app's real 3D viewport, not a stored kind-"3d" ViewDef,
 * and stays.)
 */
export const NON_CREATABLE_VIEW_KINDS: readonly string[] = [
  "detail",
];

const MAX_MATERIALS = 40;

type TreeView = ProjectBrowserTreeInput["views"][number];

function viewDefNode(v: TreeView, hasDependents = false): ProjectBrowserNode {
  return {
    id: `viewdef-${v.id}`,
    kind: "view-def",
    label: v.name,
    icon: v.primaryViewId ? "⧉" : "👁",
    meta: {
      viewId: v.id,
      // The menu layer needs the kind: a 3D view gets Update Camera
      // and no detailing/dependent duplicates (Batch 1b); plan/RCP
      // views get "Open in Plan Workspace" (Batch 2b).
      viewKind: v.kind,
      // Sheet placement badge (audit 73): the panel renders
      // "▦ <sheetLabel>" or a muted "not on sheet" from this meta;
      // the label itself stays the view name so rename/filter agree.
      onSheet: !!v.sheetLabel,
      sheetLabel: v.sheetLabel ?? null,
      discipline: (v.discipline ?? "").trim() || null,
      ...(v.primaryViewId ? { primaryViewId: v.primaryViewId, dependent: true } : {}),
      ...(hasDependents ? { hasDependents: true } : {}),
    },
  };
}

/**
 * Stored views of one kind as tree nodes: independent views at the top
 * level, each dependent nested under its primary. A dependent whose
 * primary is not in this list (deleted primary in a restored file, or a
 * different kind) still lists at the top level with its dependent
 * marker — never hidden.
 */
function viewDefNodes(stored: TreeView[]): ProjectBrowserNode[] {
  const dependentsByPrimary = new Map<string, TreeView[]>();
  for (const v of stored) {
    if (!v.primaryViewId) continue;
    const list = dependentsByPrimary.get(v.primaryViewId) ?? [];
    list.push(v);
    dependentsByPrimary.set(v.primaryViewId, list);
  }
  const ids = new Set(stored.map((v) => v.id));
  const nodes: ProjectBrowserNode[] = [];
  for (const v of stored) {
    if (v.primaryViewId && ids.has(v.primaryViewId)) continue; // nested below
    const dependents = dependentsByPrimary.get(v.id) ?? [];
    const node = viewDefNode(v, dependents.length > 0);
    if (dependents.length) {
      node.children = dependents.map((d) => viewDefNode(d));
      node.count = dependents.length;
    }
    nodes.push(node);
  }
  return nodes;
}

/** Group key + label + sort rank for one view under one field. */
function groupKeyFor(
  v: TreeView, field: BrowserGroupField,
): { key: string; label: string; rank: number } {
  switch (field) {
    case "discipline": {
      const d = (v.discipline ?? "").trim();
      const rank = d ? DISCIPLINE_ORDER.indexOf(d) : 99;
      return { key: `disc:${d || "unassigned"}`, label: disciplineGroupLabel(d), rank: rank < 0 ? 50 : rank };
    }
    case "viewType": {
      const idx = VIEW_KIND_GROUPS.findIndex((g) => g.kind === v.kind);
      return {
        key: `kind:${v.kind}`,
        label: idx >= 0 ? VIEW_KIND_GROUPS[idx].label : v.kind,
        rank: idx >= 0 ? idx : 90,
      };
    }
    case "level": {
      const level = (v.levelName ?? "").trim();
      return level
        ? { key: `level:${level}`, label: level, rank: 0 }
        : { key: "level:none", label: "(No level)", rank: 99 };
    }
    case "sheetPlacement": {
      const sheet = (v.sheetLabel ?? "").trim();
      return sheet
        ? { key: `sheet:${sheet}`, label: sheet, rank: 0 }
        : { key: "sheet:none", label: "Not on sheet", rank: 99 };
    }
  }
}

function sortViews(views: TreeView[], scheme: BrowserOrganisationScheme): TreeView[] {
  // "store" = creation order, the historic tree order (default scheme).
  if (scheme.sortBy === "store") {
    return scheme.sortDir === "desc" ? [...views].reverse() : [...views];
  }
  const dir = scheme.sortDir === "desc" ? -1 : 1;
  const byName = (a: TreeView, b: TreeView) => a.name.localeCompare(b.name);
  return [...views].sort((a, b) => {
    let c = 0;
    if (scheme.sortBy === "sheet") {
      // Placed views first (by sheet), unplaced last, either direction.
      const sa = (a.sheetLabel ?? "").trim(), sb = (b.sheetLabel ?? "").trim();
      if (!!sa !== !!sb) return sa ? -1 : 1;
      c = sa.localeCompare(sb) || byName(a, b);
    } else if (scheme.sortBy === "level") {
      const la = (a.levelName ?? "").trim(), lb = (b.levelName ?? "").trim();
      if (!!la !== !!lb) return la ? -1 : 1;
      c = la.localeCompare(lb) || byName(a, b);
    } else {
      c = byName(a, b);
    }
    return c * dir;
  });
}

/**
 * Group stored views by the scheme's fields (outermost first).
 * Dependents group with their primary (they nest under it), so the
 * grouping key is read from the primary when one exists in the list.
 * The default scheme (viewType only) keeps the historic node ids
 * (`views-plan`, …) and quick entries, so expansion state and the
 * right-click "New … View" action keep working unchanged.
 */
function groupedViewNodes(
  views: TreeView[], scheme: BrowserOrganisationScheme,
): ProjectBrowserNode[] {
  const byId = new Map(views.map((v) => [v.id, v]));
  const keySource = (v: TreeView): TreeView =>
    (v.primaryViewId && byId.get(v.primaryViewId)) || v;

  const build = (list: TreeView[], depth: number, path: string): ProjectBrowserNode[] => {
    if (depth >= scheme.groupBy.length) {
      return viewDefNodes(sortViews(list, scheme));
    }
    const field = scheme.groupBy[depth];
    const groups = new Map<string, { label: string; rank: number; views: TreeView[] }>();
    for (const v of list) {
      const g = groupKeyFor(keySource(v), field);
      const entry = groups.get(g.key) ?? { label: g.label, rank: g.rank, views: [] };
      entry.views.push(v);
      groups.set(g.key, entry);
    }
    // Quick entries belong to the default view-type grouping only:
    // Floor Plans / 3D Views stay non-empty even with no stored views.
    const isDefaultKindGroup = scheme.groupBy.length === 1 && field === "viewType";
    if (isDefaultKindGroup) {
      for (const g of VIEW_KIND_GROUPS) {
        if (!g.quickEntry) continue;
        const key = `kind:${g.kind}`;
        if (!groups.has(key)) {
          groups.set(key, {
            label: g.label,
            rank: VIEW_KIND_GROUPS.indexOf(g),
            views: [],
          });
        }
      }
    }
    const ordered = [...groups.entries()].sort((a, b) =>
      a[1].rank - b[1].rank || a[1].label.localeCompare(b[1].label));
    const nodes: ProjectBrowserNode[] = [];
    for (const [key, group] of ordered) {
      const kindGroup = field === "viewType"
        ? VIEW_KIND_GROUPS.find((g) => `kind:${g.kind}` === key)
        : undefined;
      const children: ProjectBrowserNode[] = [];
      if (isDefaultKindGroup && kindGroup?.quickEntry) {
        children.push({ ...kindGroup.quickEntry });
      }
      children.push(...build(group.views, depth + 1, `${path}/${key}`));
      if (!children.length) continue;
      nodes.push({
        id: isDefaultKindGroup && kindGroup
          ? `views-${kindGroup.kind}`
          : `views-g${path}/${key}`,
        kind: "view-group",
        label: group.label,
        icon: kindGroup?.icon ?? "🗂",
        count: group.views.length + (isDefaultKindGroup && kindGroup?.quickEntry ? 1 : 0),
        meta: { groupField: field, groupKey: key },
        children,
      });
    }
    return nodes;
  };
  return build(views, 0, "");
}

export interface ProjectBrowserTreeOptions {
  scheme?: BrowserOrganisationScheme;
  sheetFilter?: BrowserSheetFilter;
}

export function buildProjectBrowserTree(
  input: ProjectBrowserTreeInput,
  options: ProjectBrowserTreeOptions = {},
): ProjectBrowserNode[] {
  const scheme = options.scheme ?? DEFAULT_BROWSER_SCHEME;
  const sheetFilter = options.sheetFilter ?? "all";
  const passesSheetFilter = (v: TreeView): boolean =>
    sheetFilter === "all"
    || (sheetFilter === "on-sheet" ? !!v.sheetLabel : !v.sheetLabel);
  const byKind = new Map<string, TreeView[]>();
  for (const v of input.views) {
    const list = byKind.get(v.kind) ?? [];
    list.push(v);
    byKind.set(v.kind, list);
  }

  // ── Views: grouped by the active organisation scheme ──────────────────
  // Schedule-kind views stay under Schedules/Quantities (Revit), whatever
  // the scheme; everything else groups here. The sheet filter prunes
  // stored views before grouping (quick entries are not views and stay).
  const viewGroups: ProjectBrowserNode[] = groupedViewNodes(
    input.views.filter((v) => v.kind !== "schedule" && passesSheetFilter(v)),
    scheme,
  );
  // Saved views live under their own subgroup, after the kind groups.
  if (input.savedViews.length) {
    viewGroups.push({
      id: "views-saved",
      kind: "view-group",
      label: "Saved Views",
      icon: "📷",
      count: input.savedViews.length,
      children: input.savedViews.map((v) => ({
        id: `view-${v.id}`,
        kind: "view-saved" as const,
        label: v.name,
        icon: "📷",
        meta: { viewId: v.id },
      })),
    });
  }

  // ── Sheets ──────────────────────────────────────────────────────────────
  const sheetNodes: ProjectBrowserNode[] = input.sheets.map((s) => ({
    id: `sheet-${s.id}`,
    kind: "sheet" as const,
    label: `${s.number} — ${s.name}`,
    icon: "📄",
    meta: { sheetId: s.id },
  }));

  // ── Schedules/Quantities (schedule-kind stored views belong here, Revit-style) ──
  const scheduleNodes: ProjectBrowserNode[] = [
    { id: "sch-open", kind: "schedule", label: "Open Schedules panel", icon: "📋" },
    { id: "sch-cost", kind: "schedule", label: "Cost / QTO", icon: "💰" },
    ...viewDefNodes(sortViews(
      (byKind.get("schedule") ?? []).filter(passesSheetFilter), scheme,
    )).map((n) => ({
      ...n,
      icon: "📊",
    })),
  ];

  // ── Families: family types + materials ──────────────────────────────────
  const familyNodes: ProjectBrowserNode[] = input.families.map((f) => ({
    id: `fam-${f.id}`,
    kind: "family" as const,
    label: f.name,
    icon: "🏠",
    count: f.types.length,
    // The right-click menu needs this: the family store refuses to remove
    // built-ins, so Delete is shown disabled for them (G11 menu model).
    meta: { builtIn: f.builtIn === true },
    children: f.types.map((t) => ({
      id: `famtype-${f.id}-${t.id}`,
      kind: "family-type" as const,
      label: t.name,
      icon: "🔹",
      meta: { familyId: f.id, typeId: t.id },
    })),
  }));
  const materialNodes: ProjectBrowserNode[] = input.materials.slice(0, MAX_MATERIALS).map((m) => ({
    id: `mat-${m.id}`,
    kind: "material" as const,
    label: m.name,
    icon: "🧱",
    meta: { materialId: m.id },
  }));
  const familyChildren: ProjectBrowserNode[] = [
    ...familyNodes,
    {
      id: "families-materials",
      kind: "materials",
      label: "Materials",
      icon: "🧱",
      count: materialNodes.length,
      children: materialNodes,
    },
  ];

  // ── Groups / Models & Links / 4D Phases ─────────────────────────────────
  const groupNodes: ProjectBrowserNode[] = input.groups.map((s) => ({
    id: `grp-${s.id}`,
    kind: "group" as const,
    label: s.name,
    icon: "🧩",
    meta: { setId: s.id },
  }));
  const linkNodes: ProjectBrowserNode[] = input.links.map((l) => ({
    id: `link-${l.id}`,
    kind: "link" as const,
    label: l.label,
    icon: "📦",
    meta: { modelId: l.id },
  }));
  const phaseNodes: ProjectBrowserNode[] = input.phases.map((p) => ({
    id: `phase-${p.id}`,
    kind: "phase" as const,
    label: p.name,
    icon: "⏱",
    count: p.elementCount,
    meta: { phaseId: p.id },
  }));

  return [
    {
      id: "views",
      kind: "views",
      label: "Views (all)",
      icon: "🗂",
      children: viewGroups,
    },
    {
      id: "sheets",
      kind: "sheets",
      label: "Sheets (all)",
      icon: "📑",
      count: sheetNodes.length,
      children: sheetNodes.length
        ? sheetNodes
        : [{ id: "sheet-empty", kind: "sheet", label: "(no sheets — create default set)", icon: "＋" }],
    },
    {
      id: "schedules",
      kind: "schedules",
      label: "Schedules/Quantities (all)",
      icon: "📊",
      children: scheduleNodes,
    },
    {
      id: "families",
      kind: "families",
      label: "Families",
      icon: "🏗",
      count: input.families.length + input.materials.length,
      children: familyChildren,
    },
    {
      id: "groups",
      kind: "groups",
      label: "Groups",
      icon: "📁",
      count: groupNodes.length,
      children: groupNodes.length
        ? groupNodes
        : [{ id: "grp-empty", kind: "group", label: "(save a selection set first)", icon: "＋" }],
    },
    {
      id: "links",
      kind: "links",
      label: "Models & Links",
      icon: "🔗",
      count: linkNodes.length,
      children: linkNodes.length
        ? linkNodes
        : [{ id: "link-empty", kind: "link", label: "(no models — Insert → Link IFC)", icon: "＋" }],
    },
    {
      id: "phases",
      kind: "phases",
      label: "4D Phases",
      icon: "📅",
      count: phaseNodes.length,
      children: phaseNodes.length
        ? phaseNodes
        : [{ id: "phase-empty", kind: "phase", label: "(create default phases)", icon: "＋" }],
    },
  ];
}

/**
 * Filter the tree by node name, as-you-type. Case-insensitive substring.
 * A node is kept when its own label matches (with its whole subtree) or
 * when any descendant matches (ancestors kept, children pruned to matches).
 * An empty query returns the tree unchanged.
 */
export function filterProjectBrowserTree(
  nodes: ProjectBrowserNode[],
  query: string,
): ProjectBrowserNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: ProjectBrowserNode[] = [];
  for (const n of nodes) {
    if (n.label.toLowerCase().includes(q)) {
      out.push(n);
      continue;
    }
    if (n.children?.length) {
      const kids = filterProjectBrowserTree(n.children, q);
      if (kids.length) out.push({ ...n, children: kids });
    }
  }
  return out;
}
