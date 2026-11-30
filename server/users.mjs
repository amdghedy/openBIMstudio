/** Per-user credentials for the collaboration server (P0-03 G1/G8).
 *
 * The server used to know exactly one credential: the shared
 * `OBS_SERVER_TOKEN`. Any holder could read/write every project and room,
 * claim any central-sync role, drive the agent relay and trigger
 * conversions — possession of the token was the whole authorization model.
 *
 * This module is the operator-managed alternative: each user holds their
 * own long-lived Bearer token, issued by the operator (or by the admin
 * endpoint) and stored on disk as a SHA-256 hash only. The raw token is
 * shown once, at creation, and is never written to disk, never logged,
 * and never returned by any read endpoint.
 *
 * Design choices, stated so a later reader can tell deliberate from
 * accidental:
 *
 *   - No identity provider, no passwords, no self-registration. The
 *     deployment model is a local-first server run by an operator for a
 *     known team; the operator creates the accounts. Adding OIDC later
 *     means adding another `verify` path beside `verifyUserToken`, not
 *     reworking the enforcement points — every route resolves a Bearer
 *     token to an identity (`{ kind, userId, name }`) and enforces
 *     membership/role on that identity.
 *   - The master `OBS_SERVER_TOKEN` still exists and still authenticates
 *     as the operator (`__operator__`, admin). Existing single-token
 *     deployments keep working unchanged; per-user tokens are additive.
 *   - Verification is a hash + timing-safe compare. There is no expiry
 *     on a user token: rotation is `disable` + create-a-new-one (the
 *     admin endpoint), and a leaked token is revoked by disabling the
 *     user. That is the same rotation story as the master token, per
 *     user instead of per server.
 *   - The store is a plain JSON file (`<dataDir>/users.json`, or
 *     `OBS_USERS_FILE`), written with the same backup machinery as
 *     projects/rooms/shares. It is loaded once at startup and kept in
 *     memory; admin writes go through `saveUsersFile` immediately.
 *     A second process sharing the data dir would hold a stale copy —
 *     the same single-instance limitation the rate limiters already
 *     have (see SERVER-ROUTE-AUDIT.md, G3/G4).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeJsonWithBackup } from "./backup.mjs";

export const USER_TOKEN_PREFIX = "usr_";

/** SHA-256 hex of a presented token. Only hashes are stored or compared. */
export function hashUserToken(token) {
  return crypto.createHash("sha256").update(String(token ?? ""), "utf8").digest("hex");
}

/** A fresh per-user token. Returned to the caller once; never stored raw. */
export function newUserToken() {
  return USER_TOKEN_PREFIX + crypto.randomBytes(32).toString("hex");
}

/** A fresh user id. `u-` + 16 hex chars; safe as an object key and as the
 *  suffix of a central member key (`user:<id>`). */
export function newUserId() {
  return `u-${crypto.randomBytes(8).toString("hex")}`;
}

/** Timing-safe equality for two hex digests. Lengths are fixed (64 hex)
 *  by construction, so a length mismatch is a plain mismatch, not a
 *  timing signal worth protecting. */
export function hashesEqual(a, b) {
  const x = Buffer.from(String(a ?? ""), "utf8");
  const y = Buffer.from(String(b ?? ""), "utf8");
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

/** A user record as stored. `tokenHash` is the only credential material. */
export function sanitizeUser(u) {
  if (!u || typeof u !== "object") return null;
  if (typeof u.id !== "string" || !/^u-[0-9a-f]{16}$/.test(u.id)) return null;
  if (typeof u.tokenHash !== "string" || !/^[0-9a-f]{64}$/.test(u.tokenHash)) return null;
  return {
    id: u.id,
    name: typeof u.name === "string" && u.name.trim() ? u.name.trim().slice(0, 100) : u.id,
    tokenHash: u.tokenHash,
    admin: u.admin === true,
    disabled: u.disabled === true,
    createdAt: typeof u.createdAt === "number" ? u.createdAt : Date.now(),
  };
}

/** Load the user file. A missing file is an empty user list (a server
 *  that never created users); a corrupt file is also an empty list, but
 *  flagged, so startup can log loudly instead of silently dropping
 *  accounts. Never throws. */
export function loadUsersFile(file) {
  try {
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : parsed.users;
    if (!Array.isArray(list)) return { users: [], corrupt: true };
    const users = list.map(sanitizeUser).filter(Boolean);
    return { users, corrupt: users.length !== list.length };
  } catch (e) {
    if (e && e.code === "ENOENT") return { users: [], corrupt: false };
    return { users: [], corrupt: true };
  }
}

/** Persist the user list (atomic write with backup, like projects.json).
 *  Returns { ok: true } or { ok: false, error }. */
export function saveUsersFile(file, users) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeJsonWithBackup(file, { users });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/** Create a user record + its one-time token. Pure: the caller appends
 *  `user` to its list and persists. A generated hash that already exists
 *  (astronomically unlikely) is regenerated instead of colliding. */
export function createUser(users, { name, admin = false, now = Date.now() } = {}) {
  const cleanName = typeof name === "string" && name.trim() ? name.trim().slice(0, 100) : "";
  if (!cleanName) return { error: "name is required" };
  const existing = new Set((users || []).map((u) => u.tokenHash));
  let token = newUserToken();
  let guard = 0;
  while (existing.has(hashUserToken(token)) && guard++ < 8) token = newUserToken();
  const user = {
    id: newUserId(),
    name: cleanName,
    tokenHash: hashUserToken(token),
    admin: admin === true,
    disabled: false,
    createdAt: now,
  };
  return { user, token };
}

/** Resolve a presented Bearer token to its user, or null. Disabled users
 *  never authenticate, even with the right token. */
export function verifyUserToken(users, presented) {
  if (!presented || typeof presented !== "string") return null;
  const hash = hashUserToken(presented);
  for (const u of users || []) {
    if (!u || u.disabled) continue;
    if (hashesEqual(u.tokenHash, hash)) return u;
  }
  return null;
}

/** Public view of a user: everything except the credential hash. */
export function publicUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, admin: u.admin === true, disabled: u.disabled === true, createdAt: u.createdAt };
}
