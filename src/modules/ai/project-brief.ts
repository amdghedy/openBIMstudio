/**
 * Collect the project brief from the live app.
 *
 * Every part is optional: a feature module that is not installed yet (or a
 * project with no sheets) must not break the brief, so each source is read in
 * its own try/catch and the brief reports what it actually found. Nothing here
 * writes, and nothing here calls a model.
 */
import {
  countElementTypes,
  formatProjectBrief,
  type ProjectBriefFacts,
} from "./project-brief-format";

export { countElementTypes, formatProjectBrief, briefFactsForTool, briefFileName } from "./project-brief-format";
export type { ProjectBriefFacts } from "./project-brief-format";

function empty(): ProjectBriefFacts {
  return {
    project: { name: "Untitled project", units: "metric", status: "active" },
    model: { elements: 0, byType: [] },
    levels: { count: 0, names: [] },
    sheets: { count: 0, items: [] },
    revisions: { count: 0, latest: null },
    issues: { total: 0, open: 0, overdue: 0 },
    team: { count: 0, members: [] },
    transmittals: { count: 0, latest: null },
  };
}

/** Read the live project and return the facts behind the brief. */
export async function collectProjectBrief(): Promise<ProjectBriefFacts> {
  const facts = empty();

  try {
    const projects = await import("../projects/projects");
    const doc = projects.getCurrentProject() as any;
    if (doc) {
      facts.project = {
        name: String(doc.name ?? "Untitled project"),
        units: String(doc.units ?? "metric"),
        status: String(doc.status ?? "active"),
      };
    }
  } catch { /* projects not installed */ }

  try {
    const authoring = await import("../../features/authoring");
    const elements = authoring.getElements() as Array<{ type?: string }>;
    facts.model = { elements: elements.length, byType: countElementTypes(elements) };
  } catch { /* authoring not installed */ }

  try {
    const levelsMod = await import("../levels/levels");
    const list = levelsMod.levels.list() as Array<{ name?: string }>;
    facts.levels = {
      count: list.length,
      names: list.map((l) => String(l.name ?? "").trim()).filter(Boolean),
    };
  } catch { /* levels not installed */ }

  try {
    const sheetsMod = await import("../sheets/sheets");
    const sheets = sheetsMod.listSheets() as Array<{ number?: string; name?: string; titleblockId?: string }>;
    facts.sheets = {
      count: sheets.length,
      items: sheets.map((s) => {
        let titleblock: string | undefined;
        try {
          titleblock = sheetsMod.getTitleblock(s.titleblockId)?.name;
        } catch { /* titleblock optional */ }
        return {
          number: String(s.number ?? ""),
          name: String(s.name ?? ""),
          ...(titleblock ? { titleblock } : {}),
        };
      }),
    };
  } catch { /* sheets not installed */ }

  try {
    const rev = await import("../revisions/model");
    const { revisions } = rev.serializeRevisions();
    const list = Array.isArray(revisions) ? revisions : [];
    const latest = list.length ? list[list.length - 1] : null;
    facts.revisions = {
      count: list.length,
      latest: latest ? String((latest as any).sequenceLabel ?? (latest as any).description ?? "") || null : null,
    };
  } catch { /* revisions not installed */ }

  try {
    const issuesMod = await import("../issues/issues");
    const issues = issuesMod.getIssues() as Array<{ status?: string; dueDate?: number }>;
    const deadlines = await import("../issues/deadlines");
    facts.issues = {
      total: issues.length,
      open: issues.filter((i) => String(i.status ?? "open").toLowerCase() !== "closed").length,
      overdue: issues.filter((i) => deadlines.isOverdue(i as any)).length,
    };
  } catch { /* issues not installed */ }

  // Collaboration facts: the roster the project carries, and what was actually
  // issued. Both live in their own stores; a project without them reads "none".
  try {
    const teamMod = await import("../projects/team");
    const team = teamMod.listTeam() as Array<{ name?: string; role?: string }>;
    facts.team = {
      count: team.length,
      members: team.map((m) => ({ name: String(m.name ?? ""), role: String(m.role ?? "") })),
    };
  } catch { /* team roster not installed */ }

  try {
    const log = await import("../sheets/transmittal-log");
    const records = log.listTransmittals() as Array<{ issuedTo?: string; issuedAt?: string }>;
    const latest = records[0] ?? null;
    facts.transmittals = {
      count: records.length,
      latest: latest
        ? {
            to: String(latest.issuedTo ?? ""),
            at: latest.issuedAt ? String(latest.issuedAt).slice(0, 10) : "",
          }
        : null,
    };
  } catch { /* transmittal log not installed */ }

  return facts;
}

/** Collect and format in one step. */
export async function projectBriefText(): Promise<string> {
  return formatProjectBrief(await collectProjectBrief());
}
