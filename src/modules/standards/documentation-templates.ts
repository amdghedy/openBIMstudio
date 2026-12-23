/**
 * Documentation template library (Batch 8 Wave 4, audit 76).
 *
 * User templates saved from a project ("Save as Documentation
 * Template") persist in app storage — they are the user's starting
 * points, not project data, so they live beside the app like Revit's
 * template files, not inside any one project. The built-in
 * documentation starter always exists and cannot be deleted.
 *
 * Storage is localStorage with the same honesty rules as the rest of
 * the app: a malformed stored entry is dropped and reported by name
 * in the returned issues, never silently half-loaded; a failed write
 * (quota) returns false so the caller can say the save did not happen.
 */
import {
  builtInDocumentationTemplate,
  validateTemplate,
  type DocumentationTemplate,
} from "./transfer-standards";

export const TEMPLATES_STORAGE_KEY = "obs.documentation-templates.v1";

export interface TemplateLibrary {
  templates: DocumentationTemplate[];
  /** Stored entries that were dropped as invalid, with reasons. */
  issues: string[];
}

function readRaw(): unknown[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Built-in starter first, then the user's templates in save order. */
export function listDocumentationTemplates(): TemplateLibrary {
  const issues: string[] = [];
  const user: DocumentationTemplate[] = [];
  for (const raw of readRaw()) {
    const result = validateTemplate(raw);
    if (result.ok) {
      if (!result.template.builtIn) user.push(result.template);
    } else {
      const name = (raw as { name?: unknown })?.name;
      issues.push(
        `stored template ${typeof name === "string" ? `"${name}"` : "(unnamed)"} was dropped: ${result.error}`);
    }
  }
  return { templates: [builtInDocumentationTemplate(), ...user], issues };
}

export function getDocumentationTemplate(id: string): DocumentationTemplate | null {
  return listDocumentationTemplates().templates.find((t) => t.id === id) ?? null;
}

function writeUserTemplates(templates: DocumentationTemplate[]): boolean {
  try {
    localStorage.setItem(
      TEMPLATES_STORAGE_KEY,
      JSON.stringify(templates.filter((t) => !t.builtIn)));
    return true;
  } catch {
    return false;
  }
}

export type SaveTemplateResult =
  | { ok: true; template: DocumentationTemplate; replaced: boolean }
  | { ok: false; error: string };

/**
 * Save a user template. A template of the same name (case-insensitive)
 * is replaced — that is how a template is updated — and the caller is
 * told it replaced, so the UI never implies a second copy exists.
 */
export function saveDocumentationTemplate(
  template: DocumentationTemplate,
): SaveTemplateResult {
  const validation = validateTemplate(template);
  if (!validation.ok) return { ok: false, error: validation.error };
  if (template.builtIn) {
    return { ok: false, error: "the built-in template cannot be overwritten — save under a new name" };
  }
  const { templates } = listDocumentationTemplates();
  const user = templates.filter((t) => !t.builtIn);
  const at = user.findIndex(
    (t) => t.name.trim().toLowerCase() === template.name.trim().toLowerCase());
  const replaced = at >= 0;
  if (replaced) user[at] = template;
  else user.push(template);
  if (!writeUserTemplates(user)) {
    return { ok: false, error: "browser storage refused the write (full or unavailable) — template not saved" };
  }
  return { ok: true, template, replaced };
}

export function deleteDocumentationTemplate(id: string): boolean {
  const { templates } = listDocumentationTemplates();
  const user = templates.filter((t) => !t.builtIn);
  const next = user.filter((t) => t.id !== id);
  if (next.length === user.length) return false;
  return writeUserTemplates(next);
}
