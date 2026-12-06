/**
 * KB CSD rule profile store.
 *
 * kb-csd-rules.ts validates a profile and compiles its approved, in-force rules
 * into solver constraints. What was missing is the profile itself: the thing an
 * engineer edits, approves with provenance, and saves with the project. This
 * module owns that — creating a profile, adding and removing rules, approving a
 * rule only when a document/clause stands behind it, importing and exporting it
 * as JSON — and it never invents a rule value. A profile with no rules is the
 * honest default: the app ships no jurisdiction's clearances.
 *
 * Deterministic, no DOM, no network, no IFC.
 */
import {
  KB_BIM_RULE_SCHEMA_VERSION,
  validateKbCsdRuleProfile,
  type KbCsdRule,
  type KbCsdRuleProfile,
  type KbRuleDiagnostic,
} from "./kb-csd-rules";

export interface KbCsdProfileResult {
  profile: KbCsdRuleProfile;
  diagnostics: KbRuleDiagnostic[];
  /** True when the change was applied; false when a validation error refused it. */
  applied: boolean;
}

const clone = (profile: KbCsdRuleProfile): KbCsdRuleProfile => ({
  ...profile,
  rules: profile.rules.map((rule) => ({ ...rule, source: { ...rule.source } })) as KbCsdRule[],
});

const errors = (diagnostics: KbRuleDiagnostic[]) => diagnostics.filter((d) => d.severity === "error");

const hasText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const validDate = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(v + "T00:00:00Z").getTime());

/**
 * A new, empty profile. `jurisdiction` must say where the rules come from —
 * "project-defined" when they are the project's own, never a guessed code name.
 */
export function createKbCsdProfile(input: {
  id: string;
  name: string;
  jurisdiction: string;
  revision?: string;
  projectId?: string;
}): KbCsdRuleProfile {
  return {
    schemaVersion: KB_BIM_RULE_SCHEMA_VERSION,
    id: input.id,
    name: input.name,
    revision: input.revision ?? "01",
    jurisdiction: input.jurisdiction,
    ...(input.projectId ? { projectId: input.projectId } : {}),
    rules: [],
  };
}

/** Bump the profile revision — every edit that changes a clearance should. */
export function bumpKbCsdProfileRevision(profile: KbCsdRuleProfile, revision: string): KbCsdProfileResult {
  if (!hasText(revision)) {
    return {
      profile,
      applied: false,
      diagnostics: [{ code: "PROFILE_REVISION_INVALID", message: "A profile revision cannot be empty.", ruleIds: [], itemIds: [], severity: "error" }],
    };
  }
  const next = { ...clone(profile), revision: revision.trim() };
  return { profile: next, diagnostics: validateKbCsdRuleProfile(next), applied: true };
}

/**
 * Add a rule. The candidate profile is validated first: a rule with no
 * provenance, an unknown kind or a bad value is refused rather than stored, so
 * a broken rule never reaches the solver.
 */
export function addKbCsdRule(profile: KbCsdRuleProfile, rule: KbCsdRule): KbCsdProfileResult {
  const next = clone(profile);
  next.rules.push({ ...rule, source: { ...rule.source } } as KbCsdRule);
  const diagnostics = validateKbCsdRuleProfile(next);
  if (errors(diagnostics).length) return { profile, diagnostics, applied: false };
  return { profile: next, diagnostics, applied: true };
}

/** Replace a rule by id, keeping its position in the profile. */
export function updateKbCsdRule(profile: KbCsdRuleProfile, ruleId: string, patch: Partial<KbCsdRule>): KbCsdProfileResult {
  const index = profile.rules.findIndex((r) => r.id === ruleId);
  if (index === -1) {
    return {
      profile,
      applied: false,
      diagnostics: [{ code: "RULE_NOT_FOUND", message: "No rule with id " + ruleId + ".", ruleIds: [ruleId], itemIds: [], severity: "error" }],
    };
  }
  const next = clone(profile);
  const merged = { ...next.rules[index], ...patch, id: ruleId } as KbCsdRule;
  merged.source = { ...next.rules[index].source, ...(patch as Partial<KbCsdRule>).source };
  next.rules[index] = merged;
  const diagnostics = validateKbCsdRuleProfile(next);
  if (errors(diagnostics).length) return { profile, diagnostics, applied: false };
  return { profile: next, diagnostics, applied: true };
}

export function removeKbCsdRule(profile: KbCsdRuleProfile, ruleId: string): KbCsdProfileResult {
  const next = clone(profile);
  next.rules = next.rules.filter((r) => r.id !== ruleId);
  return { profile: next, diagnostics: validateKbCsdRuleProfile(next), applied: true };
}

/**
 * Approve a rule. Approval is the moment a clearance becomes load-bearing, so
 * it needs three things the engineer must supply: a named approver, the date,
 * and the provenance already on the rule (document id and clause). Anything
 * missing is refused — a rule cannot be approved on the strength of its value.
 */
export function approveKbCsdRule(
  profile: KbCsdRuleProfile,
  ruleId: string,
  approval: { approvedBy: string; approvedAt: string },
): KbCsdProfileResult {
  const rule = profile.rules.find((r) => r.id === ruleId);
  if (!rule) {
    return {
      profile,
      applied: false,
      diagnostics: [{ code: "RULE_NOT_FOUND", message: "No rule with id " + ruleId + ".", ruleIds: [ruleId], itemIds: [], severity: "error" }],
    };
  }
  const problems: KbRuleDiagnostic[] = [];
  if (!hasText(approval.approvedBy)) {
    problems.push({ code: "APPROVER_MISSING", message: "Approving " + ruleId + " needs the approver's name.", ruleIds: [ruleId], itemIds: [], severity: "error" });
  }
  if (!validDate(approval.approvedAt)) {
    problems.push({ code: "APPROVAL_DATE_INVALID", message: "Approving " + ruleId + " needs an ISO approval date.", ruleIds: [ruleId], itemIds: [], severity: "error" });
  }
  if (!hasText(rule.source?.documentId) || !hasText(rule.source?.clause)) {
    problems.push({ code: "RULE_PROVENANCE_MISSING", message: ruleId + " has no document/clause provenance, so it cannot be approved.", ruleIds: [ruleId], itemIds: [], severity: "error" });
  }
  if (problems.length) return { profile, applied: false, diagnostics: problems };
  return updateKbCsdRule(profile, ruleId, { approval: "approved", approvedBy: approval.approvedBy.trim(), approvedAt: approval.approvedAt } as Partial<KbCsdRule>);
}

/** Return an approved rule to draft — it stops feeding the solver immediately. */
export function revokeKbCsdRule(profile: KbCsdRuleProfile, ruleId: string): KbCsdProfileResult {
  const rule = profile.rules.find((r) => r.id === ruleId);
  if (!rule) {
    return {
      profile,
      applied: false,
      diagnostics: [{ code: "RULE_NOT_FOUND", message: "No rule with id " + ruleId + ".", ruleIds: [ruleId], itemIds: [], severity: "error" }],
    };
  }
  return updateKbCsdRule(profile, ruleId, { approval: "draft", approvedBy: undefined, approvedAt: undefined } as Partial<KbCsdRule>);
}

/**
 * The profile a project save should store, given whatever the CSD panel holds.
 *
 * A profile with no rules is still project data: its header (name,
 * jurisdiction, revision) is what the panel's "Save header" button edits, and
 * an empty rules list is a legitimate state for a project that has not adopted
 * clearances yet. Only a non-profile is dropped.
 */
export function profileForPersistence(profile: KbCsdRuleProfile | null | undefined): KbCsdRuleProfile | undefined {
  if (!profile || !Array.isArray(profile.rules)) return undefined;
  return profile;
}

export interface KbCsdProfileStats {
  total: number;
  approved: number;
  draft: number;
  withProvenance: number;
  byKind: Record<string, number>;
}

/** Counts for the panel header — what the profile will actually contribute. */
export function kbCsdProfileStats(profile: KbCsdRuleProfile): KbCsdProfileStats {
  const stats: KbCsdProfileStats = { total: profile.rules.length, approved: 0, draft: 0, withProvenance: 0, byKind: {} };
  for (const rule of profile.rules) {
    if (rule.approval === "approved") stats.approved++;
    else stats.draft++;
    if (hasText(rule.source?.documentId) && hasText(rule.source?.clause)) stats.withProvenance++;
    stats.byKind[rule.kind] = (stats.byKind[rule.kind] ?? 0) + 1;
  }
  return stats;
}

export function serializeKbCsdProfile(profile: KbCsdRuleProfile): string {
  return JSON.stringify(profile, null, 2);
}

/**
 * Read a profile from JSON — a file the project team was given, or an export of
 * a previous revision. A profile that fails validation is returned with its
 * diagnostics and never silently repaired.
 */
/* ── the session mirror ──────────────────────────────────────────────────────
 * The profile as the browser keeps it between reloads, before (or without) a
 * project file. Sheets, views and params work the same way (obs.sheets.v1,
 * obs.project-params.v1): this app runs in a session where a project may never
 * be open, so a header edit that lived only in module memory disappeared on
 * reload. Opening a project replaces the mirror with the project's copy.
 */
export const KB_CSD_SESSION_KEY = "obs.kb-csd-profile.v1";

function sessionStore(): Storage | null {
  try {
    const ls = (globalThis as any).localStorage;
    return ls && typeof ls.getItem === "function" ? (ls as Storage) : null;
  } catch {
    return null;
  }
}

/** Write the profile to the session mirror; null clears it. */
export function saveKbCsdProfileSession(profile: KbCsdRuleProfile | null | undefined): void {
  const ls = sessionStore();
  if (!ls) return;
  try {
    if (!profile) {
      ls.removeItem(KB_CSD_SESSION_KEY);
      return;
    }
    ls.setItem(KB_CSD_SESSION_KEY, JSON.stringify(profile));
  } catch {
    /* storage full or unavailable — the project save path still covers it */
  }
}

/**
 * Read the session mirror. A stored profile that fails validation is ignored
 * rather than repaired, so a corrupt mirror can never feed the solver.
 */
export function loadKbCsdProfileSession(): KbCsdRuleProfile | null {
  const ls = sessionStore();
  if (!ls) return null;
  try {
    const raw = ls.getItem(KB_CSD_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as KbCsdRuleProfile;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.rules)) return null;
    if (errors(validateKbCsdRuleProfile(parsed)).length) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseKbCsdProfile(json: string): { profile: KbCsdRuleProfile | null; diagnostics: KbRuleDiagnostic[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (e) {
    return {
      profile: null,
      diagnostics: [{ code: "PROFILE_JSON_INVALID", message: "The profile is not valid JSON: " + (e instanceof Error ? e.message : String(e)), ruleIds: [], itemIds: [], severity: "error" }],
    };
  }
  if (!raw || typeof raw !== "object") {
    return {
      profile: null,
      diagnostics: [{ code: "PROFILE_NOT_AN_OBJECT", message: "The profile must be a JSON object.", ruleIds: [], itemIds: [], severity: "error" }],
    };
  }
  const profile = raw as KbCsdRuleProfile;
  const diagnostics = validateKbCsdRuleProfile(profile);
  return { profile: errors(diagnostics).length ? null : profile, diagnostics };
}
