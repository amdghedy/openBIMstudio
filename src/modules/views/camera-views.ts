/**
 * Saved 3D camera views (Batch 1b) — the pure half.
 *
 * A saved camera view is a kind-"3d" ViewDef carrying its camera
 * (ViewDef.camera), so it travels in the project document with
 * every other view instead of living only in this browser's
 * localStorage (`obs.saved-views.<projectId>`, the pre-1b store).
 * Opening one restores the camera in the 3D viewport; it has no 2D
 * generator, so on a sheet it stays the honest empty-viewport
 * placeholder — no faked raster.
 *
 * This module is pure (types only, no store/DOM imports) so node
 * tests can execute creation and the one-time legacy migration
 * planning directly. features/saved-views.ts owns the camera
 * capture/restore and applies the migration plan to the view store.
 */
import type { CameraViewConfig, ViewDef } from "./types";

/** The pre-1b localStorage saved-view shape (features/saved-views). */
export interface LegacySavedView {
  id: string;
  name: string;
  pos: [number, number, number];
  target: [number, number, number];
  projection: "perspective" | "orthographic";
  orthoZoom?: number;
  createdAt: number;
}

function isVec3(v: unknown): v is [number, number, number] {
  return Array.isArray(v) && v.length === 3
    && v.every((n) => typeof n === "number" && Number.isFinite(n));
}

/**
 * Validate an untrusted camera config; normalized copy or null.
 * Mirrors the restoreViews camera check in store.ts, plus the
 * optional fields: a present-but-malformed up/orthoZoom/fov is
 * dropped, never guessed, and the rest of the camera still stands.
 */
export function validateCameraConfig(raw: unknown): CameraViewConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  if (!isVec3(c.pos) || !isVec3(c.target)) return null;
  if (c.projection !== "perspective" && c.projection !== "orthographic") return null;
  const out: CameraViewConfig = {
    pos: [...c.pos] as [number, number, number],
    target: [...c.target] as [number, number, number],
    projection: c.projection,
  };
  if (isVec3(c.up)) out.up = [...c.up] as [number, number, number];
  if (typeof c.orthoZoom === "number" && Number.isFinite(c.orthoZoom) && c.orthoZoom > 0) {
    out.orthoZoom = c.orthoZoom;
  }
  if (typeof c.fov === "number" && Number.isFinite(c.fov) && c.fov > 0 && c.fov < 180) {
    out.fov = c.fov;
  }
  return out;
}

/** A name no view in `existing` carries: `base`, else `base 2`, … */
export function uniqueCameraViewName(base: string, existing: readonly ViewDef[]): string {
  const taken = new Set(existing.map((v) => v.name));
  const clean = base.trim() || "3D View";
  if (!taken.has(clean)) return clean;
  for (let n = 2; ; n++) {
    const candidate = `${clean} ${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * A new kind-"3d" ViewDef for `camera`. Discipline is "" (unassigned)
 * unless the caller says otherwise: a camera saved from the viewport
 * was never assigned one, and inventing ARC/COORD would misgroup it
 * under a discipline scheme. Scale is the store's 100 default; it
 * only labels the (empty) sheet placeholder.
 */
export function cameraViewDef(
  name: string,
  camera: CameraViewConfig,
  opts: { id?: string; now?: number; discipline?: ViewDef["discipline"] } = {},
): ViewDef {
  const now = opts.now ?? Date.now();
  return {
    id: opts.id
      ?? `view-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    kind: "3d",
    name: name.trim() || "3D View",
    scale: 100,
    discipline: opts.discipline ?? "",
    crop: null,
    camera: validateCameraConfig(camera) ?? {
      pos: [...camera.pos] as [number, number, number],
      target: [...camera.target] as [number, number, number],
      projection: camera.projection,
    },
    createdAt: now,
    updatedAt: now,
  };
}

/** The camera a legacy saved view carries, or null when malformed. */
export function legacySavedViewCamera(legacy: LegacySavedView): CameraViewConfig | null {
  return validateCameraConfig({
    pos: legacy?.pos,
    target: legacy?.target,
    projection: legacy?.projection,
    orthoZoom: legacy?.orthoZoom,
  });
}

/**
 * The deterministic ViewDef id a legacy saved view migrates to.
 * Deterministic so a second migration run (marker lost, project
 * reopened) recognizes the view it already created instead of
 * duplicating it.
 */
export function migratedCameraViewId(legacyId: string): string {
  return `view-3d-${legacyId}`;
}

export interface SavedViewMigrationPlan {
  /** ViewDefs to add to the store, in legacy order (newest first). */
  toAdd: ViewDef[];
  /** Legacy ids already migrated (marker, or the deterministic id exists). */
  alreadyMigrated: string[];
  /** Legacy ids skipped as malformed — reported, never silently dropped. */
  invalid: string[];
}

/**
 * Plan the one-time import of legacy localStorage saved views into
 * kind-"3d" ViewDefs. Idempotent by two independent guards:
 *   - `migratedIds`: the marker recorded after a successful import
 *     (so a migrated view the user later deletes stays deleted);
 *   - the deterministic migrated id already existing in the store
 *     (so losing the marker cannot duplicate the import).
 * A deterministic id taken by an unrelated view is suffixed, and
 * the marker still prevents a re-import. Names are uniquified
 * against the store and against earlier entries in the same plan.
 * The legacy list itself is never modified here; the caller keeps
 * the localStorage copy untouched as the pre-migration record.
 */
export function planSavedViewMigration(
  legacy: readonly LegacySavedView[],
  existing: readonly ViewDef[],
  migratedIds: ReadonlySet<string> | readonly string[] = [],
): SavedViewMigrationPlan {
  const migrated = new Set(migratedIds);
  const existingIds = new Set(existing.map((v) => v.id));
  const plan: SavedViewMigrationPlan = { toAdd: [], alreadyMigrated: [], invalid: [] };
  const planned: ViewDef[] = [...existing];

  for (const entry of legacy) {
    if (!entry || typeof entry.id !== "string" || !entry.id) {
      plan.invalid.push(String((entry as LegacySavedView | null)?.id ?? "(no id)"));
      continue;
    }
    if (migrated.has(entry.id)) {
      plan.alreadyMigrated.push(entry.id);
      continue;
    }
    const camera = legacySavedViewCamera(entry);
    if (!camera) {
      plan.invalid.push(entry.id);
      continue;
    }
    const baseId = migratedCameraViewId(entry.id);
    const clash = planned.find((v) => v.id === baseId);
    if (clash && clash.kind === "3d") {
      // The deterministic id is already a camera view: this legacy
      // entry was imported before (marker lost) — do not duplicate.
      plan.alreadyMigrated.push(entry.id);
      continue;
    }
    let id = baseId;
    for (let n = 2; existingIds.has(id) || plan.toAdd.some((v) => v.id === id); n++) {
      id = `${baseId}-${n}`;
    }
    const createdAt = typeof entry.createdAt === "number"
      && Number.isFinite(entry.createdAt) && entry.createdAt > 0
      ? entry.createdAt
      : Date.now();
    const def = cameraViewDef(
      uniqueCameraViewName(
        typeof entry.name === "string" && entry.name.trim() ? entry.name : "3D View",
        planned,
      ),
      camera,
      { id, now: createdAt },
    );
    plan.toAdd.push(def);
    planned.push(def);
  }
  return plan;
}

/** A kind-"3d" ViewDef in the legacy saved-view shape (panel rows). */
export function cameraViewAsSavedView(view: ViewDef): LegacySavedView | null {
  if (view.kind !== "3d") return null;
  const camera = validateCameraConfig(view.camera);
  if (!camera) return null;
  return {
    id: view.id,
    name: view.name,
    pos: camera.pos,
    target: camera.target,
    projection: camera.projection,
    ...(camera.orthoZoom !== undefined ? { orthoZoom: camera.orthoZoom } : {}),
    createdAt: view.createdAt,
  };
}
