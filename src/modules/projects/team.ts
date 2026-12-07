/**
 * Project team — who works on this project and in what role.
 *
 * The app knows the person at the keyboard (the activity log and the issue
 * author) and, since the issue assignee field, that a task can be handed to
 * someone else. What it had nowhere to keep is the project's own roster: the
 * people on the job and their discipline, the list an engineer reads before
 * assigning an issue or issuing a transmittal.
 *
 * The roster is project data, not session data: it is mirrored to localStorage
 * so it survives a reload, and it travels inside the project file so a project
 * moved to another machine keeps its team. Everything is tolerant on the way
 * in — a malformed row is dropped, never allowed to take the roster down.
 */
import type { TeamMember, TeamRole } from "./types";

export const TEAM_ROLES: TeamRole[] = [
  "Architect",
  "Structural",
  "MEP engineer",
  "Contractor",
  "Reviewer",
  "Client",
];

/** A roster bigger than this is a paste accident, not a project. */
export const TEAM_MAX_MEMBERS = 50;
export const TEAM_MAX_NAME = 80;

const STORAGE_KEY = "obs.projects.team.v1";

let members: TeamMember[] = [];
let loaded = false;
const listeners = new Set<() => void>();

const makeId = (): string =>
  (globalThis.crypto as Crypto | undefined)?.randomUUID?.() ??
  `tm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** An unknown role becomes the first one rather than dropping the person. */
export function normalizeRole(role: unknown): TeamRole {
  const text = String(role ?? "").trim();
  const hit = TEAM_ROLES.find((r) => r.toLowerCase() === text.toLowerCase());
  return hit ?? "Architect";
}

/** One raw row → a member, or null when it carries no usable name. */
export function sanitizeMember(raw: unknown): TeamMember | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const name = String(row.name ?? "").trim().slice(0, TEAM_MAX_NAME);
  if (!name) return null;
  const id = String(row.id ?? "").trim().slice(0, 64) || makeId();
  return { id, name, role: normalizeRole(row.role) };
}

/** A whole stored or imported list → members, capped, duplicates removed by id. */
export function sanitizeTeam(raw: unknown): TeamMember[] {
  if (!Array.isArray(raw)) return [];
  const out: TeamMember[] = [];
  const seen = new Set<string>();
  for (const row of raw) {
    const member = sanitizeMember(row);
    if (!member || seen.has(member.id)) continue;
    seen.add(member.id);
    out.push(member);
    if (out.length >= TEAM_MAX_MEMBERS) break;
  }
  return out;
}

/**
 * The roster after adding someone, or null when the addition is refused:
 * a blank name, a name already on the roster (case-insensitive), or a full
 * roster. Refusing is a decision the caller shows; silently adding a second
 * "Amr Hassan" would make every later assignment ambiguous.
 */
export function nextTeamAfterAdd(
  current: readonly TeamMember[],
  name: string,
  role: unknown,
  id: string = makeId(),
): TeamMember[] | null {
  const clean = String(name ?? "").trim().replace(/\s+/g, " ").slice(0, TEAM_MAX_NAME);
  if (!clean) return null;
  if (current.length >= TEAM_MAX_MEMBERS) return null;
  const key = clean.toLowerCase();
  if (current.some((m) => m.name.toLowerCase() === key)) return null;
  return [...current, { id, name: clean, role: normalizeRole(role) }];
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(members));
  } catch {
    /* storage unavailable — the project file still carries the roster */
  }
}

function notify(): void {
  persist();
  for (const fn of listeners) fn();
}

/** Hydrate once from the session mirror. A corrupt mirror starts empty. */
export function loadTeam(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    members = sanitizeTeam(JSON.parse(raw));
  } catch {
    members = [];
  }
}

export function onTeamChange(cb: () => void): () => void {
  loadTeam();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The roster in the order it was built. */
export function listTeam(): TeamMember[] {
  loadTeam();
  return members.slice();
}

export function addMember(name: string, role: unknown): TeamMember | null {
  loadTeam();
  const next = nextTeamAfterAdd(members, name, role);
  if (!next) return null;
  members = next;
  notify();
  return members[members.length - 1];
}

export function removeMember(id: string): boolean {
  loadTeam();
  const next = members.filter((m) => m.id !== id);
  if (next.length === members.length) return false;
  members = next;
  notify();
  return true;
}

export function setMemberRole(id: string, role: unknown): boolean {
  loadTeam();
  const member = members.find((m) => m.id === id);
  if (!member) return false;
  const nextRole = normalizeRole(role);
  if (member.role === nextRole) return true;
  member.role = nextRole;
  notify();
  return true;
}

/** The roster as it goes into the project file. */
export function serializeTeam(): TeamMember[] {
  loadTeam();
  return members.map((m) => ({ ...m }));
}

/** Replace the roster from a project file. Returns how many members were kept. */
export function loadTeamFromProject(raw: unknown): number {
  loadTeam();
  members = sanitizeTeam(raw);
  loaded = true;
  notify();
  return members.length;
}

export function clearTeam(): void {
  loadTeam();
  members = [];
  notify();
}
