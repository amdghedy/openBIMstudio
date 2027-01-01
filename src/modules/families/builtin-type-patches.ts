// openbim-families:builtin-type-patch
// A builtin family's edited type values, kept as a patch.
//
// Builtins are re-created from code on every boot, and `persist()` deliberately
// keeps them out of localStorage (3,000+ shipped catalog families filled the
// quota and made the user's own saves fail). That is right for the shipped
// values and wrong for the user's edits: a type parameter edited on a builtin
// family was never written anywhere, so the next load - a boot, a project
// change, or the reload the store does on `onProjectChanged` - put the shipped
// value back. The instance that had already been re-synced kept the edited
// value, so the model ended up disagreeing with its own type and no override
// was recorded to explain it.
//
// The patch is the smallest thing that fixes that without dragging the shipped
// catalog back into storage: a map of `familyId::typeId` to the values the user
// changed. The seed stays the source of the shipped values; the patch is
// re-applied on top of it on every load, so a new build still ships new values
// for everything the user did not touch.
//
// Pure module: no DOM, no storage, no ctx - unit-testable in Node.

import type { FamilyDefinition } from "./types";

/** `familyId::typeId` for one patched type. */
export function builtinTypePatchKey(familyId: string, typeId: string): string {
  return `${familyId}::${typeId}`;
}

/** What one patched type remembers. Values only: types carry nothing else the engine rebuilds from. */
export interface BuiltinTypePatch {
  familyId: string;
  typeId: string;
  values: Record<string, unknown>;
}

/** The stored shape: patch key -> type values. */
export type BuiltinTypePatchMap = Record<string, Record<string, unknown>>;

/**
 * Add `values` to the patch for one builtin type. Values merge, so editing
 * height and later width keeps both. Returns a new map; the input is untouched.
 */
export function mergeBuiltinTypePatch(
  patches: BuiltinTypePatchMap | null | undefined,
  familyId: string,
  typeId: string,
  values: Record<string, unknown> | null | undefined,
): BuiltinTypePatchMap {
  const out: BuiltinTypePatchMap = { ...(patches ?? {}) };
  if (!values || typeof values !== "object") return out;
  const key = builtinTypePatchKey(familyId, typeId);
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === null || v === undefined) continue;
    if (typeof v === "number" && !Number.isFinite(v)) continue;
    clean[k] = v;
  }
  if (!Object.keys(clean).length) return out;
  out[key] = { ...(out[key] ?? {}), ...clean };
  return out;
}

/**
 * Apply the patches to the families in place. Only builtin families are
 * patched: a user family is stored whole, so it needs no overlay. A patch for a
 * family or type that no longer exists is skipped (and counted), never fatal.
 * Returns the number of types patched.
 */
export function applyBuiltinTypePatches(
  families: Iterable<FamilyDefinition>,
  patches: BuiltinTypePatchMap | null | undefined,
): number {
  if (!patches) return 0;
  const keys = Object.keys(patches);
  if (!keys.length) return 0;
  let applied = 0;
  for (const fam of families) {
    if (!fam || !fam.builtIn || !Array.isArray(fam.types)) continue;
    for (let i = 0; i < fam.types.length; i++) {
      const type = fam.types[i];
      if (!type || typeof type.id !== "string") continue;
      const patch = patches[builtinTypePatchKey(fam.id, type.id)];
      if (!patch || typeof patch !== "object") continue;
      fam.types[i] = { ...type, values: { ...(type.values ?? {}), ...patch } };
      applied++;
    }
  }
  return applied;
}

/** Read the patch map from a storage-like object, tolerating anything. */
export function readBuiltinTypePatches(storage: { getItem(k: string): string | null } | null | undefined, key: string): BuiltinTypePatchMap {
  if (!storage || !key) return {};
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: BuiltinTypePatchMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      if (!k.includes("::")) continue;
      const values: Record<string, unknown> = {};
      for (const [vk, vv] of Object.entries(v as Record<string, unknown>)) {
        if (vv === null || vv === undefined) continue;
        values[vk] = vv;
      }
      if (Object.keys(values).length) out[k] = values;
    }
    return out;
  } catch {
    return {};
  }
}

/** Write the patch map. An empty map removes the key rather than storing `{}`. */
export function writeBuiltinTypePatches(
  storage: { setItem(k: string, v: string): void; removeItem(k: string): void } | null | undefined,
  key: string,
  patches: BuiltinTypePatchMap | null | undefined,
): boolean {
  if (!storage || !key) return false;
  try {
    if (!patches || !Object.keys(patches).length) { storage.removeItem(key); return true; }
    storage.setItem(key, JSON.stringify(patches));
    return true;
  } catch {
    return false;
  }
}
