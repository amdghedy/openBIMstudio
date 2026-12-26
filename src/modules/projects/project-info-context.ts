/**
 * Project Info context registry (Batch 6 Wave 1, audit 54).
 *
 * Titleblock fields bind to Project Info (project name / number / client /
 * phase / owner), but the sheet composers cannot import `projects.ts`:
 * projects.ts dynamically imports the sheets store, and a static edge back
 * would cycle. This leaf module holds a plain snapshot of the current
 * project's identity instead. `projects.ts` republishes it whenever the
 * current project is set or its metadata is edited, and the Project Info
 * dialog republishes on save; sheet surfaces read it when resolving
 * titleblock rows and re-render on `onProjectInfoContextChange`.
 *
 * Pure data: no imports, safe from Node tests and every drawer.
 */

export interface ProjectInfoContext {
  name?: string;
  projectNumber?: string;
  client?: string;
  phase?: string;
  owner?: string;
  description?: string;
}

let current: ProjectInfoContext = {};
const listeners = new Set<(ctx: ProjectInfoContext) => void>();

/** Publish the current project's identity (null clears it). */
export function setProjectInfoContext(
  project: ProjectInfoContext | null | undefined,
): void {
  current = project
    ? {
        name: project.name,
        projectNumber: project.projectNumber,
        client: project.client,
        phase: project.phase,
        owner: project.owner,
        description: project.description,
      }
    : {};
  for (const fn of listeners) {
    try { fn({ ...current }); } catch { /* a broken listener must not block the save */ }
  }
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("obs:project-info-changed"));
    }
  } catch { /* non-DOM host (tests) — listeners above still ran */ }
}

/** Snapshot of the current project's identity ({} before any project opens). */
export function getProjectInfoContext(): ProjectInfoContext {
  return { ...current };
}

export function onProjectInfoContextChange(
  fn: (ctx: ProjectInfoContext) => void,
): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
