import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseAllowedOrigins, originAllowed, corsHeaders, SECURITY_HEADERS, validId, validClientId, safeDisplayName, boundedJsonValue, validateProjectBody, validateRoomActionBody, tokenOk, safeUploadName } from "./security.mjs";
import { resolveStartupConfig } from "./startup-config.mjs";
import { createRateLimiter, safeRateCheck, clientKey, correlationId, securityLog, redactFileName, parseTrustedProxies, createDailyByteQuota } from "./rate-limit.mjs";
import { issueSseToken, verifySseToken, SSE_TOKEN_DEFAULT_TTL_MS, AGENT_SSE_ROOM, AGENT_SSE_SCOPE, ROOM_SSE_SCOPE } from "./sse-tokens.mjs";
import { CentralStore } from "./central-store.mjs";
import {
  joinRoom, leaveRoom, setRole, adminSetRole, submitUpsert, submitDelete, createWorkset,
  setWorksetOwner, borrowElement, relinquishBorrow, submitBorrowRequest,
  respondBorrowRequest, resolveConflict, restoreToRevision, publicState,
  sweepExpiredBorrows,
} from "./central-model.mjs";
import {
  loadUsersFile, saveUsersFile, createUser, verifyUserToken, publicUser,
} from "./users.mjs";
import { issueShareToken, verifyShareToken, isShareRole, clampShareTtlMs, SHARE_TOKEN_DEFAULT_TTL_MS } from "./share-tokens.mjs";
import { storeUploadStream, uploadDirUsageBytes, readUpload, sweepExpired, sweepTempFiles } from "./upload-store.mjs";
import { findLastVerifiedBackup, quarantineFile, restoreBackup, snapshotOnLoad, writeJsonWithBackup } from "./backup.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ── Fail-closed startup (remediation Phase 1.2, G2) ────────────────────
 * A token is required even on loopback, unless the operator explicitly
 * opts into unauthenticated local development with
 * OBS_DEV_UNSAFE_TOKENLESS=1 (loopback only — it never bypasses the
 * non-loopback requirements). See server/startup-config.mjs.
 */
const CFG = resolveStartupConfig({
  host: process.env.HOST,
  token: process.env.OBS_SERVER_TOKEN,
  allowedOrigins: process.env.OBS_ALLOWED_ORIGINS,
  devUnsafeTokenless: process.env.OBS_DEV_UNSAFE_TOKENLESS,
});

if (!CFG.ok) {
  console.error("[collab] STARTUP REFUSED: " + CFG.reason);
  process.exit(1);
}

if (CFG.devTokenless) {
  console.error(
    "[collab] WARNING: OBS_DEV_UNSAFE_TOKENLESS=1 — this server accepts " +
      "unauthenticated requests from any local process. Local development " +
      "only; never use on a shared machine or with a non-loopback bind.",
  );
}

/* Trusted proxies (G3/G4): X-Forwarded-For is honoured ONLY when the
 * direct socket peer is one of these (OBS_TRUSTED_PROXY, comma-separated
 * IPs). Otherwise the socket peer is the client — a spoofed header is
 * ignored. Empty = trust no proxy. All in-memory budgets are per-process
 * (single-instance limitation, see server/rate-limit.mjs). */
const TRUSTED_PROXIES = parseTrustedProxies(process.env.OBS_TRUSTED_PROXY);

const dataDir = process.env.OBS_DATA_DIR || path.join(__dirname, "data");
const projectsFile = path.join(dataDir, "projects.json");
const roomsFile = path.join(dataDir, "rooms.json");
const sharesFile = path.join(dataDir, "shares.json");
const uploadsDir = path.join(dataDir, "uploads");
// A rejected or interrupted upload could leave `<id>.tmp` behind (fixed in
// storeUploadStream). Clear any a previous process left: nothing can be in
// flight at boot, so every temp file here is litter.
try { sweepTempFiles(uploadsDir); } catch { /* startup must not fail on litter */ }

const PORT = Number(process.env.PORT || 4000);
const HOST = CFG.host;
const AUTH_TOKEN = CFG.token;
const ALLOWED_ORIGINS = CFG.origins
  ? new Set(CFG.origins)
  : parseAllowedOrigins();
/* Body limits (#92 item 5). JSON API bodies and binary uploads no longer
 * share one budget: the largest legitimate JSON body is a project PUT,
 * schema-bounded to OBS_MAX_PROJECT_BODY (8 MB default), and room changes are
 * capped at 2 MB, so a 16 MB JSON cap leaves 2x headroom. Uploads keep a
 * separate 200 MB bound because RVT/NWD/NWC files routinely exceed 100 MB;
 * that path already sniffs signatures, uses opaque ids, caps concurrency
 * at 3 and sweeps after 24 h. Both bounds stay overridable via env. */
const MAX_BODY = Number(process.env.OBS_MAX_BODY || 16 * 1024 * 1024);
const MAX_UPLOAD_BODY = Number(process.env.OBS_MAX_UPLOAD_BODY || 200 * 1024 * 1024);
const MAX_PROJECT_BODY = Number(process.env.OBS_MAX_PROJECT_BODY || 8 * 1024 * 1024);
const PRESENCE_TIMEOUT_MS = 45000;
const MAX_CHANGES_PER_ROOM = 500;
const MAX_CHANGE_PAYLOAD = Number(process.env.OBS_MAX_CHANGE_PAYLOAD || 2 * 1024 * 1024);

/* Rate budgets (per IP). Tunable for tests via env. */
const RATE_WINDOW_MS = Number(process.env.OBS_RATE_WINDOW_MS || 60_000);
const RATE_MAX_GENERAL = Number(process.env.OBS_RATE_MAX || 300);
const RATE_MAX_MUTATION = Number(process.env.OBS_RATE_MAX_MUTATION || 120);
const SSE_MAX_PER_IP = Number(process.env.OBS_SSE_MAX_PER_IP || 5);
const UPLOAD_RETENTION_MS = Number(process.env.OBS_UPLOAD_RETENTION_MS || 24 * 60 * 60_000);
const MAX_CONCURRENT_CONVERSIONS = Number(process.env.OBS_MAX_CONCURRENT_CONVERSIONS || 3);
/* Pending agent orders (#92): each exec long-polls up to
 * OBS_AGENT_ORDER_TIMEOUT_MS waiting for a studio. Without a cap, a token
 * holder could open an unbounded number of 20 s holds. 20 is far above any
 * legitimate use (one terminal agent issues orders serially). */
const AGENT_MAX_PENDING = Number(process.env.OBS_AGENT_MAX_PENDING || 20);

const httpRate = createRateLimiter({ windowMs: RATE_WINDOW_MS, max: RATE_MAX_GENERAL });
const mutationRate = createRateLimiter({ windowMs: RATE_WINDOW_MS, max: RATE_MAX_MUTATION });
/* Per-route budgets (G5): the general budget (300/min) is too coarse —
 * one client polling convert status or minting shares could crowd out
 * everyone else while staying under it. Each budget below is per route +
 * per resolved client IP (see resolveClientIp: X-Forwarded-For is only
 * honoured from a trusted proxy). All tunable for tests via env. */
const RATE_MAX_SHARE_CREATE = Number(process.env.OBS_RATE_MAX_SHARE_CREATE || 10);
const RATE_MAX_CONVERT_READ = Number(process.env.OBS_RATE_MAX_CONVERT_STATUS || 60);
const RATE_MAX_READ = Number(process.env.OBS_RATE_MAX_READ || 120);
const shareCreateRate = createRateLimiter({ windowMs: RATE_WINDOW_MS, max: RATE_MAX_SHARE_CREATE });
const convertReadRate = createRateLimiter({ windowMs: RATE_WINDOW_MS, max: RATE_MAX_CONVERT_READ });
const readRate = createRateLimiter({ windowMs: RATE_WINDOW_MS, max: RATE_MAX_READ });

/* Upload quotas (G6): per-IP daily bytes + total bytes on disk. Defaults
 * are generous for legitimate use (a 200 MB file is the per-upload cap,
 * so 2 GB/day/IP is ~10 full-size uploads; 10 GB on disk is ~50) and
 * overridable via env. Both are enforced BEFORE the body is consumed,
 * and again as a streaming cap on the actual bytes received (the
 * Content-Length header is advisory and may be absent on chunked
 * uploads). Quotas are in-memory per process — see the single-instance
 * note in server/rate-limit.mjs. */
const UPLOAD_DAILY_BYTES_PER_IP = Number(process.env.OBS_UPLOAD_DAILY_BYTES_PER_IP || 2 * 1024 * 1024 * 1024);
const UPLOAD_TOTAL_BYTES = Number(process.env.OBS_UPLOAD_TOTAL_BYTES || 10 * 1024 * 1024 * 1024);
const uploadDailyQuota = createDailyByteQuota({ maxBytesPerDay: UPLOAD_DAILY_BYTES_PER_IP });

/* APS manifest cache (G5): status polling used to hit the APS manifest
 * endpoint on every poll. Manifests are cached ~10 s per URN, so a
 * polling client costs one upstream call per 10 s no matter how fast it
 * polls (the 60/min/IP convert-read budget is the second layer). */
const CONVERT_MANIFEST_CACHE_MS = Number(process.env.OBS_CONVERT_MANIFEST_CACHE_MS || 10_000);
const apsManifestCache = new Map(); // urn -> { at, manifest }

/** Per-route rate check. Returns true when the request was refused with
 * 429 (and the response already sent) — callers `return` immediately.
 * Fails closed via safeRateCheck: a throwing limiter refuses. */
function checkRouteRate(res, reqId, limiter, key, scope) {
  const r = safeRateCheck(limiter, key);
  if (!r.allowed) {
    securityLog(console.log, "rate_limited", { requestId: reqId, scope });
    res.setHeader("Retry-After", Math.ceil(r.retryAfterMs / 1000));
    send(res, 429, { error: "Too many requests", requestId: reqId });
    return true;
  }
  return false;
}
/* Failed-auth budget (#92 item 5): tighter than the general budget, and
 * keyed per route + IP, so credential guessing on one route is throttled
 * without blocking legitimate traffic on other routes. */
const AUTH_FAIL_WINDOW_MS = Number(process.env.OBS_AUTH_FAIL_WINDOW_MS || 60_000);
const AUTH_FAIL_MAX = Number(process.env.OBS_AUTH_FAIL_MAX || 20);
const failedAuthRate = createRateLimiter({ windowMs: AUTH_FAIL_WINDOW_MS, max: AUTH_FAIL_MAX });
const ssePerIp = new Map(); // ip -> active SSE connection count
let activeConversions = 0;

const sseClients = new Map();

/* AI agent relay state — studio sessions (browsers) + orders awaiting results */
const AGENT_ORDER_TIMEOUT_MS = Number(process.env.OBS_AGENT_ORDER_TIMEOUT_MS || 20_000);
const AGENT_SSE_MAX_PER_IP = Number(process.env.OBS_AGENT_SSE_MAX_PER_IP || 5);
const agentStudioClients = new Set();
const agentPendingOrders = new Map(); // orderId -> { resolve, timer }
const agentSsePerIp = new Map(); // ip -> active agent stream count

function broadcastAgent(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of agentStudioClients) {
    try { res.write(payload); } catch { agentStudioClients.delete(res); }
  }
}

/* Files quarantined as corrupt during this process lifetime (#91). */
const quarantinedThisBoot = new Set();

function ensureStore() {
  fs.mkdirSync(dataDir, { recursive: true });

  // A file quarantined during this boot (#91) stays gone until the next
  // successful save recreates it: re-creating it here as "{}" would
  // silently undo the quarantine one loadJson call later (the rooms load
  // runs after the projects load, and vice versa for saves).
  if (!quarantinedThisBoot.has(projectsFile) && !fs.existsSync(projectsFile)) {
    fs.writeFileSync(projectsFile, "{}", "utf8");
  }

  if (!quarantinedThisBoot.has(roomsFile) && !fs.existsSync(roomsFile)) {
    fs.writeFileSync(roomsFile, "{}", "utf8");
  }

  if (!fs.existsSync(sharesFile)) {
    fs.writeFileSync(sharesFile, "{}", "utf8");
  }
}

/* ── Backup-on-load (#91) ───────────────────────────────────────────────
 * A corrupt store must never be silently discarded: the old `loadJson`
 * returned `{}` on ANY failure, and the next save then backed up the
 * corrupt file and overwrote the good copy — irreversible data loss.
 * The load path now:
 *   1. snapshots the exact bytes about to be parsed (verified on
 *      read-back; an unverifiable snapshot is deleted, never retained);
 *   2. on parse/shape failure logs LOUDLY and serves the last VERIFIED
 *      backup, restoring the live file from it;
 *   3. with no verified backup, quarantines the corrupt bytes aside
 *      (never deletes them, never backs them up as if good) and starts
 *      from the empty fallback — the next save then writes a fresh file
 *      instead of overwriting the only copy of anything.
 */
function loadJson(file, fallback) {
  const existed = fs.existsSync(file);
  ensureStore();

  // Fresh store: nothing on disk to preserve — unless backups survive a
  // deleted live file (#244): recover the newest verified backup first,
  // exactly as readJsonWithRecovery did for a missing live file.
  if (!existed) {
    const good = findLastVerifiedBackup(file);
    if (good) {
      const restored = restoreBackup(file, good.path);
      if (restored.ok) {
        console.error(`[collab] RESTORED ${path.basename(file)} from verified backup ${path.basename(good.path)} (live file was missing).`);
        return restored.value;
      }
      securityLog(console.error, "restore_failed", {
        file: path.basename(file),
        backup: path.basename(good.path),
        error: restored.error?.code || "unknown",
      });
    }
    return fallback;
  }

  // 1. Snapshot-on-load, before parsing.
  const snapshot = snapshotOnLoad(file);
  if (snapshot.error) {
    securityLog(console.error, "backup_on_load_failed", {
      file: path.basename(file),
      error: snapshot.error?.code || "unknown",
    });
    console.error(
      `[collab] BACKUP-ON-LOAD FAILED for ${path.basename(file)}: ${snapshot.error?.message || snapshot.error} — ` +
        `continuing with the load, but no new snapshot was taken.`,
    );
  }

  // 2. Parse. Anything unparseable, unreadable or wrong-shaped is corrupt.
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    return loadFromBackupOrFallback(file, fallback, error);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return loadFromBackupOrFallback(file, fallback, new Error("store is not a JSON object"));
  }
  return value;
}

function loadFromBackupOrFallback(file, fallback, error) {
  const name = path.basename(file);
  securityLog(console.error, "load_corrupt", {
    file: name,
    error: String(error?.message || error).slice(0, 120),
  });
  console.error(
    `[collab] CORRUPT ${name}: ${error?.message || error} — the live file is NOT trusted. ` +
      `Trying the last verified backup; the store is NEVER silently emptied.`,
  );
  const good = findLastVerifiedBackup(file);
  if (good) {
    const restored = restoreBackup(file, good.path);
    if (restored.ok) {
      console.error(`[collab] RESTORED ${name} from verified backup ${path.basename(good.path)}.`);
      return restored.value;
    }
    securityLog(console.error, "restore_failed", {
      file: name,
      backup: path.basename(good.path),
      error: restored.error?.code || "unknown",
    });
    console.error(
      `[collab] RESTORE FAILED for ${name} from ${path.basename(good.path)}: ` +
        `${restored.error?.message || restored.error} — starting from an empty store.`,
    );
  } else {
    console.error(`[collab] NO VERIFIED BACKUP for ${name} — starting from an empty store.`);
  }
  // No recoverable backup (or the restore failed): quarantine the corrupt
  // bytes so the next save cannot back them up as if they were good.
  const quarantined = quarantineFile(file);
  if (quarantined.quarantined) {
    quarantinedThisBoot.add(file);
    console.error(
      `[collab] QUARANTINED corrupt ${name} as ${path.basename(quarantined.target)} — ` +
        `it was not deleted; restore it manually if it holds anything (see docs/engineering/SERVER-BACKUP-RECOVERY.md).`,
    );
  } else if (quarantined.error) {
    console.error(
      `[collab] WARNING: could not quarantine corrupt ${name}: ${quarantined.error?.message || quarantined.error} — ` +
        `the corrupt file is still in place and the next write to it will be refused until it is moved aside.`,
    );
  }
  return fallback;
}

function saveJson(file, value) {
  ensureStore();
  try {
    writeJsonWithBackup(file, value);
    return { ok: true };
  } catch (error) {
    // Fail closed (#91): the destructive write did NOT happen. The last
    // known-good file on disk is untouched; the new state stays in memory
    // only and is lost on restart. Loud on purpose — silence here is the
    // bug that destroyed projects. Callers check the result: the project
    // PUT returns 503, presence writes keep serving from memory.
    const backupFailed = error?.code === "backup_failed";
    securityLog(console.error, backupFailed ? "backup_failed_blocks_write" : "save_failed", {
      file: path.basename(file),
      error: error?.code || "unknown",
    });
    console.error(
      `[collab] WRITE BLOCKED for ${path.basename(file)}: ` +
        (backupFailed
          ? `pre-write backup failed (${error?.message || error}). The last known-good file on disk was NOT overwritten; the new state is in memory only.`
          : `write failed (${error?.message || error}). The live file was not replaced.`),
    );
    return { ok: false, error };
  }
}

let projects = loadJson(projectsFile, {});
let rooms = loadJson(roomsFile, {});
let shares = loadJson(sharesFile, {});

/* Per-user credentials (P0-03 G1/G8): operator-managed accounts in
 * <dataDir>/users.json (or OBS_USERS_FILE). Each user holds their own
 * Bearer token; only SHA-256 hashes are stored. The master OBS_SERVER_TOKEN
 * still authenticates as the operator (admin). See server/users.mjs. */
const usersFile = process.env.OBS_USERS_FILE || path.join(dataDir, "users.json");
let users = [];
{
  const loaded = loadUsersFile(usersFile);
  users = loaded.users;
  if (loaded.corrupt) {
    console.error("[collab] WARNING: users file is corrupt or invalid — starting with an empty user list; accounts must be re-created via the admin endpoint.");
  } else if (users.length) {
    console.log(`[collab] Per-user auth: ${users.length} user account(s) loaded.`);
  }
}
/** Persist the user list. Fail-closed like the other stores: on failure
 *  the in-memory change is kept but loudly reported (the caller decides
 *  whether to commit it). */
function saveUsers() {
  const r = saveUsersFile(usersFile, users);
  if (!r.ok) console.error("[collab] WARNING: users file could not be persisted: " + r.error);
  return r;
}

/* Share links (differentiation item 1) — signed, single-room, role-scoped
 * tokens; see server/share-tokens.mjs. The registry is the revocation list:
 * a token whose sid has no live registry record does not authenticate.
 * The signing secret is the master token. In the explicit dev-tokenless
 * mode (OBS_DEV_UNSAFE_TOKENLESS=1, loopback only) it is an ephemeral
 * per-process secret, so shares created there do not survive a server
 * restart — and are only as trustworthy as unauthenticated loopback
 * access itself, i.e. not at all outside local development.
 */
const SHARE_SECRET = AUTH_TOKEN || randomUUID();

function saveShares() {
  saveJson(sharesFile, shares);
}

/** @returns the live registry record for sid, or null when revoked/expired/absent. */
function shareIsLive(sid) {
  const s = shares[sid];
  if (!s || s.revoked) return null;
  if (typeof s.expiresAt !== "number" || s.expiresAt <= Date.now()) return null;
  return s;
}

/** Drop expired registry records (revoked ones are kept so a revoke is auditable). */
function pruneExpiredShares() {
  let changed = false;
  const now = Date.now();
  for (const sid of Object.keys(shares)) {
    const s = shares[sid];
    if (s && !s.revoked && typeof s.expiresAt === "number" && s.expiresAt <= now) {
      delete shares[sid];
      changed = true;
    }
  }
  if (changed) saveShares();
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return ""; }
}

function bearerToken(header) {
  const h = String(header || "");
  if (h.length >= 7 && h.slice(0, 7).toLowerCase() === "bearer ") return h.slice(7).trim();
  return "";
}

/**
 * Verify a presented share token for one room. Returns the session
 * { ok: true, role, room, sid } when the token is cryptographically valid
 * AND its sid is live in the registry, or { ok: false, reason } otherwise.
 */
function authenticateShareToken(candidate, roomId) {
  const v = verifyShareToken(candidate, SHARE_SECRET, { room: roomId });
  if (!v.ok) return { ok: false, reason: v.reason };
  const live = shareIsLive(v.payload.sid);
  if (!live) return { ok: false, reason: "revoked-or-expired" };
  if (live.room !== roomId || live.role !== v.payload.role) return { ok: false, reason: "mismatch" };
  return { ok: true, role: v.payload.role, room: roomId, sid: v.payload.sid };
}

/**
 * Resolve credentials for a route. A presented Bearer token authenticates as
 * the master token (operator, admin), a per-user token (that user, admin
 * iff the account is flagged admin), or a share token (role-scoped session
 * for the room in the path); when no credential is presented, the loopback
 * default applies (authed iff no server token is configured). Share tokens
 * never authenticate non-room routes — callers only pass a roomId for
 * room/project/central paths. The returned `auth` is the verified identity
 * every enforcement point below uses: { kind: "admin" | "user" | "share" |
 * "none", userId, name, memberKey }. `memberKey` is the central-room
 * membership key for admin/user identities (`user:<id>`); share and
 * tokenless callers get their key from the connection label at the point
 * of use (see memberKeyFor).
 */
function resolveRoomAuth(bearer, roomId) {
  if (bearer) {
    if (AUTH_TOKEN && tokenOk(`Bearer ${bearer}`, undefined, AUTH_TOKEN)) {
      return { authed: true, share: null, auth: { kind: "admin", userId: "__operator__", name: "operator", memberKey: "user:__operator__" } };
    }
    const u = verifyUserToken(users, bearer);
    if (u) {
      return { authed: true, share: null, auth: { kind: u.admin ? "admin" : "user", userId: u.id, name: u.name, memberKey: `user:${u.id}` } };
    }
    if (!roomId) return { authed: false, share: null, auth: null };
    const s = authenticateShareToken(bearer, roomId);
    return s.ok
      ? { authed: true, share: s, auth: { kind: "share", userId: null, name: "share guest", memberKey: null, share: s } }
      : { authed: false, share: null, auth: null, reason: s.reason };
  }
  return { authed: !AUTH_TOKEN, share: null, auth: { kind: "none", userId: null, name: "guest", memberKey: null } };
}

/** Verified central-room member key for an identity. Admin/user callers
 *  are keyed by their stable user id; share callers by their
 *  per-connection label under the `share:` prefix — the label alone never
 *  identifies anyone, the credential does. Tokenless callers keep the bare
 *  label, exactly as before the upgrade: there is no identity to verify
 *  on a dev server, and the member record's `kind: "guest"` still marks
 *  how the role was assigned. */
function memberKeyFor(auth, clientId) {
  if (auth && auth.memberKey) return auth.memberKey;
  if (auth && auth.kind === "share") return `share:${clientId}`;
  return clientId;
}

/** Project access control (P0-03 G1/G8). A project record carries
 *  `ownerId` + `members` ({ userId: "owner" | "editor" | "viewer" }).
 *  Legacy records (written before per-user auth) have neither: they stay
 *  readable by any authenticated user, and the first authenticated user
 *  to write one claims it as owner. That is a deliberate one-time
 *  migration, logged by the caller. Admin (operator) bypasses both
 *  checks; tokenless dev mode bypasses both (the server is open there
 *  by design). Share sessions are room-scoped: they may read the
 *  snapshot of the room's project and, with an edit share, write it —
 *  but never claim ownership. */
function projectCanRead(project, auth, share) {
  if (!project) return false;
  if (!auth || auth.kind === "admin" || auth.kind === "none") return true;
  if (share) return true;
  // Legacy-open applies only to records with neither owner nor members;
  // once an admin has assigned any member, the ACL governs.
  if (!project.ownerId && !(project.members && Object.keys(project.members).length)) return true;
  return Boolean(project.members && project.members[auth.userId]);
}
function projectCanWrite(project, auth, share) {
  if (!project) return true;
  if (!auth || auth.kind === "admin" || auth.kind === "none") return true;
  if (share) return share.role === "edit";
  if (!project.ownerId && !(project.members && Object.keys(project.members).length)) return true;
  const role = project.members && project.members[auth.userId];
  return role === "owner" || role === "editor";
}

function send(res, status, body) {
  const data =
    typeof body === "string"
      ? body
      : JSON.stringify(body ?? {}, null, 2);

  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...(res.obsCors || {}),
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
  });

  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;

      if (size > MAX_BODY) {
        // Stop consuming (paused stream = no more buffering) and reject.
        // The handler answers 413 and Node closes the connection because
        // the request stream is incomplete — the client sees the 413 instead
        // of a reset. (Destroying the socket here used to kill the response
        // too, so the documented 413 never arrived.)
        req.removeAllListeners("data");
        reject(Object.assign(new Error("Payload too large"), { code: "payload_too_large" }));
        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", reject);
  });
}

function getRoom(roomId) {
  if (!rooms[roomId]) {
    rooms[roomId] = {
      id: roomId,
      clients: {},
      changes: [],
      updatedAt: new Date().toISOString(),
    };
  }

  return rooms[roomId];
}

function touchRoom(room) {
  room.updatedAt = new Date().toISOString();
  // Fail-closed (#91) is enforced inside saveJson: on backup failure the
  // rooms file is NOT overwritten and the failure is logged loudly there.
  // Presence is ephemeral — the in-memory room stays authoritative — so
  // there is no client-visible error to return here; the last known-good
  // rooms.json on disk is what a restart will load.
  saveJson(roomsFile, rooms);
}

function presenceList(roomId) {
  const room = getRoom(roomId);
  const now = Date.now();

  const list = [];

  for (const c of Object.values(room.clients)) {
    if (!c || !c.clientId) continue;
    if (now - Number(c.updatedAt || 0) > PRESENCE_TIMEOUT_MS) continue;

    list.push({
      clientId: c.clientId,
      name: c.name || "Guest",
      cursor: c.cursor || null,
      updatedAt: c.updatedAt,
    });
  }

  return list;
}

function broadcast(roomId, event, payload) {
  const set = sseClients.get(roomId);

  if (!set || !set.size) {
    return;
  }

  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;

  /* central-op carries the worksharing model itself: on a server with
   * any credential configured, only streams whose verified member key is
   * currently a member of the room receive it — a valid token for another
   * room (or no room at all) must not read this room's model over SSE.
   * Presence and legacy change events go to every connected stream: they
   * are the discovery/presence channel, and a user joins central before
   * the model matters. On a tokenless dev server there is no boundary at
   * all (documented), so nothing is filtered there. Membership is checked
   * at broadcast time, so a leave/revoke takes effect on the next event,
   * not only on the next connection. */
  let membersOnly = null;
  if (event === "central-op" && AUTH_TOKEN) {
    const store = centralStores.get(roomId);
    membersOnly = store ? store.state.members : {};
  }

  for (const conn of set) {
    if (membersOnly && !(conn.memberKey && membersOnly[conn.memberKey])) continue;
    try {
      conn.res.write(msg);
    } catch {
      try {
        conn.res.end();
      } catch {
        // ignore
      }
    }
  }
}

function addSse(roomId, res, memberKey = null) {
  if (!sseClients.has(roomId)) {
    sseClients.set(roomId, new Set());
  }

  const conn = { res, memberKey };
  sseClients.get(roomId).add(conn);

  res.on("close", () => {
    const set = sseClients.get(roomId);

    if (set) {
      set.delete(conn);

      if (!set.size) {
        sseClients.delete(roomId);
      }
    }
  });
}

function addChange(roomId, change) {
  const room = getRoom(roomId);

  const item = {
    id: change.id || `chg-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    clientId: change.clientId,
    type: change.type || "unknown",
    payload: change.payload ?? {},
    at: new Date().toISOString(),
  };

  room.changes.push(item);

  if (room.changes.length > MAX_CHANGES_PER_ROOM) {
    room.changes = room.changes.slice(-MAX_CHANGES_PER_ROOM);
  }

  touchRoom(room);
  broadcast(roomId, "change", item);

  return item;
}

/* ── Central model (server-authoritative worksharing) ─────────────────
 * One durable CentralStore per room (snapshot + fsynced journal + audit).
 * Commit order per mutation: append journal + fsync → apply effects →
 * rewrite snapshot → broadcast over the room SSE channel → ack. See
 * server/central-model.mjs (consistency model) and
 * docs/engineering/COLLABORATION_SYNC.md.
 */
const centralStores = new Map();
function centralStore(roomId) {
  if (!centralStores.has(roomId)) {
    centralStores.set(roomId, new CentralStore(dataDir, roomId));
  }
  return centralStores.get(roomId);
}

/** Expire stale borrows. The removal is itself a journal entry, so a
 * restart replays the same outcome instead of resurrecting the borrow. */
function sweepCentral(store) {
  const effects = sweepExpiredBorrows(store.state);
  if (!effects.length) return;
  const seq = store.state.revision + 1;
  const entry = {
    seq, opId: null, actor: "system", kind: "borrow-expire", at: Date.now(),
    payload: { elementIds: effects.map((e) => e.elementId) },
    effects: [...effects, { type: "set-revision", revision: seq }],
    applied: { expired: effects.length }, conflicts: [],
  };
  store.commit(entry);
  store.audit("borrow_expired", { count: effects.length });
}

const CENTRAL_MAX_BODY = 1024 * 1024; // central ops are small element edits, not file uploads

setInterval(() => {
  let changed = false;
  const now = Date.now();

  for (const roomId of Object.keys(rooms)) {
    const room = rooms[roomId];

    if (!room || !room.clients) continue;

    for (const clientId of Object.keys(room.clients)) {
      const c = room.clients[clientId];

      if (!c || now - Number(c.updatedAt || 0) > PRESENCE_TIMEOUT_MS) {
        delete room.clients[clientId];
        changed = true;
      }
    }

    if (changed) {
      broadcast(roomId, "presence", presenceList(roomId));
    }
  }

  if (changed) {
    saveJson(roomsFile, rooms);
  }
}, 15000);

/* Top-level handler guard (#92): an uncaught throw in any route used to
 * crash the whole server process — one bad request was a denial of service
 * for every client (found live: a ReferenceError in the convert handler
 * killed the process mid-test). A handler failure now answers a generic
 * 500 and logs the error class, never a stack or request detail. */
async function handleRequest(req, res) {
  const origin = req.headers.origin;
  const allowedOrigin = originAllowed(origin, ALLOWED_ORIGINS);
  res.obsCors = corsHeaders(origin, ALLOWED_ORIGINS);

  // Correlation id — every response carries it; every security log cites it.
  const reqId = correlationId(req);
  res.obsReqId = reqId;
  res.setHeader("X-Request-Id", reqId);
  const key = clientKey(req, { trustedProxies: TRUSTED_PROXIES });

  // A page from another site must not be able to drive this server through the visitor's browser.
  if (allowedOrigin === false) {
    securityLog(console.log, "origin_blocked", { requestId: reqId, origin: origin });
    return send(res, 403, { error: "Origin not allowed", requestId: reqId });
  }

  // Per-IP request budget (general). Floods get 429 + Retry-After.
  // safeRateCheck fails CLOSED: a throwing limiter refuses, never un-limits.
  const general = safeRateCheck(httpRate, key);
  if (!general.allowed) {
    securityLog(console.log, "rate_limited", { requestId: reqId, scope: "general", count: general.count });
    res.setHeader("Retry-After", Math.ceil(general.retryAfterMs / 1000));
    return send(res, 429, { error: "Too many requests", requestId: reqId });
  }

  if (req.method === "OPTIONS") {
    return send(res, 204, "");
  }

  const url = new URL(
    req.url || "/",
    `http://${req.headers.host || "localhost"}`,
  );

  const isSseEvents = /^\/api\/rooms\/[^/]+\/events$/.test(url.pathname);
  const isAgentEvents = url.pathname === "/api/agent/events";

  /* Token policy (remediation Phase 1.2, extended for share links; #92 items 5 + security hardening):
   *  - Non-SSE /api/ routes: Authorization: Bearer only. Query-string tokens
   *    are refused (they leak into logs, proxies and history).
   *  - SSE routes (room events + agent events): EventSource cannot set
   *    headers, so a signed short-lived ?sse= token is accepted — minted
   *    from POST /api/rooms/:id/sse-token (room scope, 5-min TTL, room-
   *    bound) or POST /api/agent/sse-token (agent scope, bound to the
   *    reserved "__agent__" subject, no room). Bearer also accepted.
   *    The long-lived ?token= form is NOT accepted on ANY route any more:
   *    the agent relay was the last exception and is closed by the
   *    agent-scoped token above (see docs/security/SECURITY_GAP_CLOSURE.md).
   *    A token minted for one scope never opens the other route.
   *  - Room SSE also accepts a ?share= share token (role-scoped, revocable).
   *  - Share tokens: single-room, role-scoped (view/edit). A presented
   *    Bearer is tried as the master token first, then as a share token for
   *    the room in the path. When a share token authenticates, reqShare is
   *    set and the route handlers enforce the role (view may read, join and
   *    lock; only edit may POST changes or PUT the project snapshot).
   *    Share tokens never authenticate non-room routes.
   */
  let reqShare = null;
  /* Verified identity for this request (P0-03 G1/G8): set by the gate
   * below from the presented credential; every enforcement point reads
   * it instead of re-deriving identity from a self-asserted body field. */
  let reqAuth = { kind: "none", userId: null, name: "guest", memberKey: null };
  if (url.pathname.startsWith("/api/")) {
    let authed = false;
    // Room id for share-token auth (share tokens are single-room scoped).
    // Central routes for the share's own room count as room routes.
    const roomPathMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)(?:\/.*)?$/);
    const projectPathMatch = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
    const centralPathMatch = url.pathname.match(/^\/api\/central\/([^/]+)(?:\/.*)?$/);
    const shareRoomId = roomPathMatch
      ? safeDecode(roomPathMatch[1])
      : projectPathMatch ? safeDecode(projectPathMatch[1])
      : centralPathMatch ? safeDecode(centralPathMatch[1]) : null;
    if (isAgentEvents || isSseEvents) {
      const roomId = isSseEvents
        ? safeDecode((url.pathname.match(/^\/api\/rooms\/([^/]+)\/events$/) || [])[1] || "")
        : null;
      const shareParam = isSseEvents ? url.searchParams.get("share") : null;
      const sseToken = url.searchParams.get("sse");
      if (shareParam) {
        const s = authenticateShareToken(shareParam, roomId);
        if (!s.ok) {
          securityLog(console.log, "share_token_rejected", { requestId: reqId, reason: s.reason });
          return send(res, 401, { error: "Invalid or expired share token", requestId: reqId });
        }
        authed = true;
        reqShare = s;
        reqAuth = { kind: "share", userId: null, name: "share guest", memberKey: null, share: s };
      } else if (sseToken) {
        const scope = isAgentEvents
          ? { room: AGENT_SSE_ROOM, scope: AGENT_SSE_SCOPE }
          : { room: roomId, scope: ROOM_SSE_SCOPE };
        const v = verifySseToken(sseToken, AUTH_TOKEN, scope);
        if (!v.ok) {
          securityLog(console.log, "sse_token_rejected", { requestId: reqId, reason: v.reason, route: url.pathname });
          return send(res, 401, { error: "Invalid or expired SSE token", requestId: reqId });
        }
        authed = true;
        // The minted token's subject IS the verified member key (the mint
        // endpoint bound it at issuance); agent tokens carry "__agent__".
        reqAuth = { kind: "sse", userId: v.payload.sub || null, name: "sse", memberKey: v.payload.sub || null };
      } else {
        // No ?token= fallback: the long-lived token must never appear in a
        // URL. Bearer (master or share) or a minted short-lived ?sse= token only.
        const r = resolveRoomAuth(bearerToken(req.headers.authorization), roomId);
        authed = r.authed;
        reqShare = r.share || null;
        if (r.auth) reqAuth = r.auth;
        if (!authed && r.reason) {
          securityLog(console.log, "share_token_rejected", { requestId: reqId, reason: r.reason });
        }
      }
    } else {
      const r = resolveRoomAuth(bearerToken(req.headers.authorization), shareRoomId || null);
      authed = r.authed;
      reqShare = r.share || null;
      if (r.auth) reqAuth = r.auth;
      if (!authed && r.reason) {
        securityLog(console.log, "share_token_rejected", { requestId: reqId, reason: r.reason });
      }
    }
    if (!authed) {
      securityLog(console.log, "auth_failed", { requestId: reqId, route: url.pathname, sse: isSseEvents || isAgentEvents });
      // Tighter budget for failed authentications than for traffic in
      // general: credential guessing is per route + IP, so a flood of bad
      // tokens on one route is throttled without blocking other routes.
      const authFail = safeRateCheck(failedAuthRate, `${url.pathname}|${key}`);
      if (!authFail.allowed) {
        securityLog(console.log, "auth_rate_limited", { requestId: reqId, route: url.pathname });
        res.setHeader("Retry-After", Math.ceil(authFail.retryAfterMs / 1000));
        return send(res, 429, { error: "Too many failed authentication attempts", requestId: reqId });
      }
      return send(res, 401, { error: "Missing or invalid access token", requestId: reqId });
    }
  }

  // Malformed percent-encoding in the path is a client error (400), not a
  // crash: decodeURIComponent throws URIError, which the handler guard
  // would otherwise turn into a generic 500. Checked after the auth gate
  // so unauthenticated requests still answer 401 first.
  try {
    decodeURIComponent(url.pathname);
  } catch {
    return send(res, 400, { error: "Invalid URL encoding", requestId: reqId });
  }
  /* ── Share links ────────────────────────────────────────────────────
   * A share link opens one model (one room) in any browser with no account
   * and no licence. Creation/revocation require the master token (in
   * loopback mode there is none, so anyone on the machine can create one —
   * same trust model as the rest of the loopback server). The issued token
   * is single-room, role-scoped and revocable; see server/share-tokens.mjs.
   * Share tokens never authenticate these management routes (the gate only
   * resolves them for room/project paths), so a link holder cannot mint
   * further links or revoke other people's.
   */
  if (url.pathname === "/api/shares" && req.method === "POST") {
    // Share creation mints credentials: 10/min/IP (G5), so a token holder
    // cannot mint links in a loop.
    if (checkRouteRate(res, reqId, shareCreateRate, `share-create|${key}`, "share-create")) return;
    let body = {};
    try {
      const raw = await readBody(req);
      body = raw ? JSON.parse(raw) : {};
    } catch (e) {
      const tooLarge = e && e.code === "payload_too_large";
      if (tooLarge) securityLog(console.log, "body_too_large", { requestId: reqId, route: "share_create" });
      return send(res, tooLarge ? 413 : 400, {
        error: tooLarge ? "Payload too large" : "Invalid JSON body",
        requestId: reqId,
      });
    }
    const room = typeof body.room === "string" ? body.room.trim() : "";
    if (!validId(room)) return send(res, 400, { error: "Invalid room id", requestId: reqId });
    const role = typeof body.role === "string" ? body.role.trim() : "";
    if (!isShareRole(role)) return send(res, 400, { error: "role must be 'view' or 'edit'", requestId: reqId });
    // Per-user rule (P0-03 G1/G8): minting a link hands out access to the
    // room, so only a member who may edit it (central editor+ or project
    // write access) — or the operator — may mint one. A viewer may not
    // invite viewers, and a stranger may not invite anyone.
    if (reqAuth.kind === "user") {
      const cStore = centralStore(room);
      const cm = cStore.state.members[`user:${reqAuth.userId}`];
      const centralOk = cm && (cm.role === "owner" || cm.role === "editor");
      const proj = projects[room];
      const projOk = proj && projectCanWrite(proj, reqAuth, reqShare);
      if (!centralOk && !projOk) {
        return send(res, 403, { error: "Only a member with edit access may create a share link for this room", requestId: reqId });
      }
    }
    const ttlMs = clampShareTtlMs(body.ttlMs ?? SHARE_TOKEN_DEFAULT_TTL_MS);
    const now = Date.now();
    const sid = randomUUID();
    pruneExpiredShares();
    shares[sid] = {
      sid,
      room,
      role,
      createdAt: now,
      expiresAt: now + ttlMs,
      revoked: false,
    };
    saveShares();
    const token = issueShareToken(SHARE_SECRET, { room, role, sid, ttlMs, now });
    securityLog(console.log, "share_created", { requestId: reqId, sid, room, role });
    return send(res, 201, {
      sid,
      room,
      role,
      createdAt: now,
      expiresAt: now + ttlMs,
      token,
    });
  }

  if (url.pathname === "/api/shares" && req.method === "GET") {
    pruneExpiredShares();
    const list = Object.values(shares)
      .filter((s) => s && !s.revoked && typeof s.expiresAt === "number" && s.expiresAt > Date.now())
      // Per-user rule (P0-03 G1/G8): a user lists only the shares for rooms
      // they belong to (central member, or project reader); the operator
      // lists all. The sid is not the token, but the list still discloses
      // which rooms are shared and with what role.
      .filter((s) => {
        if (reqAuth.kind === "admin" || reqAuth.kind === "none") return true;
        if (reqAuth.kind !== "user") return false;
        const cStore = centralStores.get(s.room);
        if (cStore && cStore.state.members[`user:${reqAuth.userId}`]) return true;
        const proj = projects[s.room];
        return proj ? projectCanRead(proj, reqAuth, null) : false;
      })
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .map((s) => ({
        sid: s.sid,
        room: s.room,
        role: s.role,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
      }));
    return send(res, 200, { shares: list });
  }

  const shareRevokeMatch = url.pathname.match(/^\/api\/shares\/([^/]+)\/revoke$/);
  if (shareRevokeMatch && req.method === "POST") {
    const sid = safeDecode(shareRevokeMatch[1]);
    const entry = shares[sid];
    if (!entry) return send(res, 404, { error: "Unknown share", requestId: reqId });
    // Per-user rule (P0-03 G1/G8): revoking is the same authority as
    // creating — a member with edit access for the share's room, or the
    // operator. Anyone else gets the same 404 as an unknown sid.
    if (reqAuth.kind === "user") {
      const cStore = centralStores.get(entry.room);
      const cm = cStore && cStore.state.members[`user:${reqAuth.userId}`];
      const centralOk = cm && (cm.role === "owner" || cm.role === "editor");
      const proj = projects[entry.room];
      const projOk = proj && projectCanWrite(proj, reqAuth, reqShare);
      if (!centralOk && !projOk) {
        return send(res, 404, { error: "Unknown share", requestId: reqId });
      }
    }
    if (!entry.revoked) {
      entry.revoked = true;
      saveShares();
      securityLog(console.log, "share_revoked", { requestId: reqId, sid, room: entry.room });
    }
    return send(res, 200, { ok: true, sid, revoked: true });
  }

  if ((url.pathname === "/api/shares" || shareRevokeMatch) && req.method !== "GET" && req.method !== "POST") {
    return send(res, 405, { error: "Method not allowed" });
  }

  const projectMatch = url.pathname.match(/^\/api\/projects\/([^/]+)$/);

  if (projectMatch) {
    const id = decodeURIComponent(projectMatch[1]);
    if (!validId(id)) return send(res, 400, { error: "Invalid project id" });

    if (req.method === "GET") {
      // Read budget (G5): 120/min/IP for project reads, so a polling
      // client cannot crowd out writes under the general budget.
      if (checkRouteRate(res, reqId, readRate, `project-get|${key}`, "project-get")) return;
      const project = projects[id];

      if (!project) {
        return send(res, 404, { error: "Project not found" });
      }

      // Per-user ACL (P0-03 G1/G8): a non-member gets the same 404 as an
      // unknown id, so project existence is not disclosed by the read.
      if (!projectCanRead(project, reqAuth, reqShare)) {
        return send(res, 404, { error: "Project not found" });
      }

      return send(res, 200, project);
    }

    if (req.method === "PUT") {
      // Mutation budget: a PUT rewrites the whole project file (+ backup),
      // so a flood is write amplification, not just traffic.
      const mut = safeRateCheck(mutationRate, `project-put|${key}`);
      if (!mut.allowed) {
        securityLog(console.log, "rate_limited", { requestId: reqId, scope: "mutation", action: "project-put" });
        res.setHeader("Retry-After", Math.ceil(mut.retryAfterMs / 1000));
        return send(res, 429, { error: "Too many requests", requestId: reqId });
      }
      // A view-only share link may read the snapshot but never overwrite it.
      if (reqShare && reqShare.role === "view") {
        return send(res, 403, { error: "View-only share link cannot save the model", requestId: reqId });
      }
      // Per-user ACL (P0-03 G1/G8): a non-member gets the same 404 as an
      // unknown id; a member with a read-only role gets 403.
      const existingProject = projects[id];
      if (existingProject && !projectCanWrite(existingProject, reqAuth, reqShare)) {
        const isMember = Boolean(existingProject.members && reqAuth.userId && existingProject.members[reqAuth.userId]);
        return send(res, isMember ? 403 : 404, {
          error: isMember ? "Read-only role cannot save the project" : "Project not found",
          requestId: reqId,
        });
      }
      try {
        const raw = await readBody(req);
        const body = raw ? JSON.parse(raw) : {};
        const v = validateProjectBody(body, MAX_PROJECT_BODY);
        if (!v.ok) {
          const tooLarge = /too large/.test(v.reason);
          if (tooLarge) securityLog(console.log, "body_too_large", { requestId: reqId, route: "project_put" });
          return send(res, tooLarge ? 413 : 400, {
            error: tooLarge ? "Project body too large" : "Invalid project body",
            requestId: reqId,
          });
        }

        // Ownership: a fresh project belongs to its creator; a legacy
        // record (no owner AND no members) is claimed by its first
        // authenticated writer; an existing ACL is preserved untouched.
        // The creator is any identity with a user id — a plain user, an
        // admin user, or the operator (`__operator__`). Shares never
        // claim ownership, and tokenless dev mode stamps none (open).
        const prev = projects[id];
        let ownerId = prev ? prev.ownerId || null : null;
        let members = prev ? prev.members || null : null;
        const isLegacy = !ownerId && !(members && Object.keys(members).length);
        if (isLegacy && reqAuth.userId) {
          ownerId = reqAuth.userId;
          members = { [reqAuth.userId]: "owner" };
          if (prev) securityLog(console.log, "project_claimed", { requestId: reqId, project: id, user: reqAuth.userId });
        }
        const project = {
          id,
          name: v.name || id,
          data: v.data,
          updatedAt: new Date().toISOString(),
          ...(ownerId ? { ownerId, members } : {}),
        };

        projects[id] = project;
        const saved = saveJson(projectsFile, projects);
        if (!saved.ok) {
          // Fail closed (#91): the write was refused to protect the last
          // known-good copy on disk. The change is kept in memory only.
          return send(res, 503, {
            error: "Project could not be persisted: backup failed, so the write was refused to protect the last known-good copy on disk. The change is kept in memory only.",
            requestId: reqId,
          });
        }

        return send(res, 200, project);
      } catch (e) {
        const tooLarge = e && e.code === "payload_too_large";
        if (tooLarge) securityLog(console.log, "body_too_large", { requestId: reqId, route: "project_put" });
        return send(res, tooLarge ? 413 : 400, {
          error: tooLarge ? "Payload too large" : "Invalid JSON body",
          requestId: reqId,
        });
      }
    }

    return send(res, 405, { error: "Method not allowed" });
  }

  const roomEventsMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/events$/);

  if (roomEventsMatch && req.method === "GET") {
    const roomId = decodeURIComponent(roomEventsMatch[1]);
    if (!validId(roomId)) return send(res, 400, { error: "Invalid room id", requestId: reqId });

    // Concurrent SSE budget per IP (remediation Phase 1.2).
    const ipCount = ssePerIp.get(key) || 0;
    if (ipCount >= SSE_MAX_PER_IP) {
      securityLog(console.log, "sse_limit", { requestId: reqId, active: ipCount });
      return send(res, 429, { error: "Too many event streams", requestId: reqId });
    }
    ssePerIp.set(key, ipCount + 1);

    getRoom(roomId);

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      ...SECURITY_HEADERS,
      "Cache-Control": "no-cache, no-transform",
      ...(res.obsCors || {}),
    });

    res.write("retry: 2000\n\n");
    res.write(`event: hello\ndata: ${JSON.stringify({ roomId, at: Date.now() })}\n\n`);
    res.write(`event: presence\ndata: ${JSON.stringify(presenceList(roomId))}\n\n`);

    // The stream's verified member key (from the minted ?sse= subject, the
    // Bearer identity, or null for a ?share= / tokenless stream): the
    // broadcast filter uses it to decide which streams receive central-op.
    addSse(roomId, res, reqAuth.memberKey || null);
    res.on("close", () => {
      const n = (ssePerIp.get(key) || 1) - 1;
      if (n <= 0) ssePerIp.delete(key);
      else ssePerIp.set(key, n);
    });
    return;
  }

  /* POST /api/rooms/:id/sse-token — mint a short-lived, room-bound SSE
   * token (#92 item 5). Bearer-authenticated (the /api/ gate above refuses
   * ?token= here); the client fetches this before opening the EventSource,
   * so the long-lived token never appears in a URL. */
  const sseTokenMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/sse-token$/);

  if (sseTokenMatch) {
    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
    const roomId = decodeURIComponent(sseTokenMatch[1]);
    if (!validId(roomId)) return send(res, 400, { error: "Invalid room id", requestId: reqId });

    // Minting issues credentials: same per-IP mutation budget as the other
    // room writes, so a token holder cannot mint in a loop.
    const mut = safeRateCheck(mutationRate, `sse-token|${key}`);
    if (!mut.allowed) {
      securityLog(console.log, "rate_limited", { requestId: reqId, scope: "mutation", action: "sse-token" });
      res.setHeader("Retry-After", Math.ceil(mut.retryAfterMs / 1000));
      return send(res, 429, { error: "Too many requests", requestId: reqId });
    }

    // No server secret, no short-lived tokens: a tokenless (loopback) server
    // authenticates nothing, so there is nothing to mint from. The client
    // opens the stream without a credential in that mode.
    if (!AUTH_TOKEN) {
      return send(res, 503, { error: "SSE tokens unavailable: server runs without a token", requestId: reqId });
    }

    // Bind the minted token's subject to the caller's verified member key,
    // so the events stream can tell members from non-members (P0-03 G1/G8).
    // Users are keyed by their stable id; a share guest by the member key
    // they joined central with — and only when that member exists, so a
    // forged label cannot borrow another member's stream (a non-member
    // share mint opens a presence-only stream, sub "client"). Tokenless
    // servers answer 503 above, before this point.
    let sub = "client";
    if (reqAuth.memberKey) {
      sub = reqAuth.memberKey;
    } else if (reqAuth.kind === "share") {
      let connClientId = "";
      try {
        const raw = await readBody(req);
        const parsed = raw ? JSON.parse(raw) : {};
        if (typeof parsed.clientId === "string") connClientId = parsed.clientId.trim();
      } catch { /* no body: presence-only token */ }
      const key = connClientId && validClientId(connClientId) ? `share:${connClientId}` : null;
      const store = key ? centralStore(roomId) : null;
      sub = store && store.state.members[key] ? key : "client";
    }
    const token = issueSseToken(AUTH_TOKEN, { room: roomId, sub });
    return send(res, 200, {
      sseToken: token,
      room: roomId,
      ttlMs: SSE_TOKEN_DEFAULT_TTL_MS,
      expiresAt: Date.now() + SSE_TOKEN_DEFAULT_TTL_MS,
    });
  }

  const roomBaseMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)$/);

  if (roomBaseMatch && req.method === "GET") {
    const roomId = decodeURIComponent(roomBaseMatch[1]);
    if (!validId(roomId)) return send(res, 400, { error: "Invalid room id" });
    const room = getRoom(roomId);

    return send(res, 200, {
      id: roomId,
      presence: presenceList(roomId),
      changes: room.changes.slice(-80),
      updatedAt: room.updatedAt,
    });
  }

  const roomActionMatch = url.pathname.match(
    /^\/api\/rooms\/([^/]+)\/(join|heartbeat|leave|change)$/,
  );

  if (roomActionMatch && req.method === "POST") {
    const roomId = decodeURIComponent(roomActionMatch[1]);
    if (!validId(roomId)) return send(res, 400, { error: "Invalid room id", requestId: reqId });
    const action = roomActionMatch[2];

    // Mutation budget (join/heartbeat/leave/change) — per IP.
    const mut = safeRateCheck(mutationRate, `${action}|${key}`);
    if (!mut.allowed) {
      securityLog(console.log, "rate_limited", { requestId: reqId, scope: "mutation", action });
      res.setHeader("Retry-After", Math.ceil(mut.retryAfterMs / 1000));
      return send(res, 429, { error: "Too many requests", requestId: reqId });
    }

    let body = {};

    try {
      const raw = await readBody(req);
      body = raw ? JSON.parse(raw) : {};
    } catch (e) {
      const tooLarge = e && e.code === "payload_too_large";
      if (tooLarge) securityLog(console.log, "body_too_large", { requestId: reqId, route: "room_action" });
      return send(res, tooLarge ? 413 : 400, {
        error: tooLarge ? "Payload too large" : "Invalid JSON",
        requestId: reqId,
      });
    }

    const room = getRoom(roomId);
    const v = validateRoomActionBody(body, action);
    if (!v.ok) {
      const tooLarge = /too large/.test(v.reason);
      return send(res, tooLarge ? 413 : 400, {
        error: tooLarge ? "Room action body too large" : "Invalid room action body",
        requestId: reqId,
      });
    }
    const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";

    if (!validClientId(clientId)) {
      return send(res, 400, { error: "clientId must be a safe identifier (1-96 characters)", requestId: reqId });
    }

    if (action === "join" || action === "heartbeat") {
      room.clients[clientId] = {
        clientId,
        name: safeDisplayName(body.name),
        cursor: body.cursor ?? null,
        updatedAt: Date.now(),
      };

      touchRoom(room);
      broadcast(roomId, "presence", presenceList(roomId));

      return send(res, 200, { ok: true, presence: presenceList(roomId) });
    }

    if (action === "leave") {
      delete room.clients[clientId];
      touchRoom(room);
      broadcast(roomId, "presence", presenceList(roomId));

      return send(res, 200, { ok: true });
    }

    if (action === "change") {
      // A view-only share link may still send selection locks (presence), but
      // no model change of any other type — the server is the authority, the
      // client's disabled tools are only a mirror of this rule.
      if (reqShare && reqShare.role === "view" && body.type !== "lock" && body.type !== "unlock") {
        return send(res, 403, { error: "View-only share link cannot change the model", requestId: reqId });
      }
      // Per-user rule (P0-03 G1/G8): locks are presence, open to any
      // authenticated identity; any other change is a model write, so a
      // per-user caller needs central membership (editor+) or project
      // write access for this room. Without either they cannot inject
      // fake "snapshot" notifications into a room they do not work in.
      if (body.type !== "lock" && body.type !== "unlock" && reqAuth.kind === "user") {
        const cStore = centralStore(roomId);
        const cm = cStore.state.members[`user:${reqAuth.userId}`];
        const centralOk = cm && (cm.role === "owner" || cm.role === "editor");
        const proj = projects[roomId];
        const projOk = proj && projectCanWrite(proj, reqAuth, reqShare);
        if (!centralOk && !projOk) {
          return send(res, 403, { error: "Not a member of this room", requestId: reqId });
        }
      }
      const payloadCheck = boundedJsonValue(body.payload ?? {}, MAX_CHANGE_PAYLOAD);
      if (!payloadCheck.ok) {
        return send(res, 413, { error: "Change payload too large or not JSON-serializable", requestId: reqId });
      }
      const type = typeof body.type === "string" ? body.type.trim().slice(0, 120) : "unknown";
      const change = addChange(roomId, {
        id: body.id,
        clientId,
        type,
        payload: payloadCheck.value,
      });

      return send(res, 200, { ok: true, change });
    }
  }

  /* ═══════════ AI agent relay — terminal AI agents (AlphaCLI / AlphaCode)
     POST an order; the connected openBIMstudio browser session executes it in
     the engine and POSTs the result back; the original request resolves with
     that result. Browsers subscribe over SSE (opt-in from the Agent Bridge). */
  if (url.pathname === "/api/agent/exec" && req.method === "POST") {
    const budget = safeRateCheck(mutationRate, `agent-exec|${key}`);
    if (!budget.allowed) {
      securityLog(console.log, "rate_limited", { requestId: reqId, scope: "agent-exec" });
      res.setHeader("Retry-After", Math.ceil(budget.retryAfterMs / 1000));
      return send(res, 429, { error: "Too many agent orders", requestId: reqId });
    }

    let body = {};
    try {
      const raw = await readBody(req);
      body = raw ? JSON.parse(raw) : {};
    } catch (e) {
      const tooLarge = e && e.code === "payload_too_large";
      if (tooLarge) securityLog(console.log, "body_too_large", { requestId: reqId, route: "agent_exec" });
      return send(res, tooLarge ? 413 : 400, { error: tooLarge ? "Payload too large" : "Invalid JSON body", requestId: reqId });
    }

    const cmd = typeof body.cmd === "string" ? body.cmd.trim().slice(0, 4000) : "";
    const ask = typeof body.ask === "string" ? body.ask.trim().slice(0, 4000) : "";
    if (!cmd && !ask) {
      return send(res, 400, { error: "Provide a \"cmd\" (CAD command line) or an \"ask\" (natural language for the AI copilot)", requestId: reqId });
    }
    if (agentStudioClients.size === 0) {
      securityLog(console.log, "agent_no_studio", { requestId: reqId });
      return send(res, 503, { error: "No openBIMstudio session is connected to the relay. Open the app and press AI Agent Bridge → Connect Relay.", requestId: reqId });
    }

    const orderId = typeof body.orderId === "string" && body.orderId ? body.orderId.slice(0, 128) : randomUUID();
    // A pending orderId is single-use: reusing one would overwrite the
    // earlier waiter's resolver and let a second caller hijack its result.
    if (agentPendingOrders.has(orderId)) {
      return send(res, 409, { error: "orderId already pending", requestId: reqId });
    }
    // Bound the long-poll holds: each pending order waits up to
    // AGENT_ORDER_TIMEOUT_MS for a studio to answer.
    if (agentPendingOrders.size >= AGENT_MAX_PENDING) {
      securityLog(console.log, "agent_pending_full", { requestId: reqId, pending: agentPendingOrders.size });
      res.setHeader("Retry-After", "5");
      return send(res, 503, { error: "Too many pending agent orders — retry shortly", requestId: reqId });
    }
    securityLog(console.log, "agent_order", { requestId: reqId, orderId, kind: cmd ? "cmd" : "ask", user: reqAuth.userId });
    broadcastAgent("agent-order", {
      orderId,
      cmd: cmd || undefined,
      ask: ask || undefined,
      agent: typeof body.agent === "string" ? body.agent.slice(0, 120) : "external",
    });

    const result = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        agentPendingOrders.delete(orderId);
        resolve({ ok: false, error: "timeout", note: "The studio did not answer within 20s" });
      }, AGENT_ORDER_TIMEOUT_MS);
      // Per-user rule (P0-03 G1/G8): the order belongs to the caller — only
      // they (or the operator) may resolve it. A second user guessing the
      // orderId gets the same 404 as an unknown order.
      agentPendingOrders.set(orderId, { resolve, timer, userId: reqAuth.userId, kind: reqAuth.kind });
    });
    return send(res, 200, { orderId, ...result });
  }

  if (url.pathname === "/api/agent/result" && req.method === "POST") {
    // Mutation budget: result delivery resolves someone else's long-poll,
    // so it must not be floodable (and a flood must not evict the exec
    // budget — it has its own key).
    const budget = safeRateCheck(mutationRate, `agent-result|${key}`);
    if (!budget.allowed) {
      securityLog(console.log, "rate_limited", { requestId: reqId, scope: "agent-result" });
      res.setHeader("Retry-After", Math.ceil(budget.retryAfterMs / 1000));
      return send(res, 429, { error: "Too many agent results", requestId: reqId });
    }
    let body = {};
    try {
      const raw = await readBody(req);
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return send(res, 400, { error: "Invalid JSON body", requestId: reqId });
    }
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    const pending = orderId ? agentPendingOrders.get(orderId) : undefined;
    if (!pending) {
      return send(res, 404, { error: "Unknown or already-resolved orderId", requestId: reqId });
    }
    // Per-user rule (P0-03 G1/G8): only the user who placed the order (or
    // the operator) may resolve it. Anyone else gets the same 404 as an
    // unknown order — the orderId is not a capability to be guessed.
    // Orders placed in tokenless dev mode (no owner) stay open, as the
    // whole server is open there.
    if (pending.userId && pending.userId !== reqAuth.userId && reqAuth.kind !== "admin") {
      return send(res, 404, { error: "Unknown or already-resolved orderId", requestId: reqId });
    }
    // The state snapshot is relayed verbatim to the waiting exec caller, so
    // it gets its own bound instead of riding the 16 MB body cap through.
    let state;
    if (body.state != null) {
      const stateCheck = boundedJsonValue(body.state, MAX_CHANGE_PAYLOAD);
      if (!stateCheck.ok) {
        return send(res, 413, { error: "Result state too large or not JSON-serializable", requestId: reqId });
      }
      state = stateCheck.value;
    }
    clearTimeout(pending.timer);
    agentPendingOrders.delete(orderId);
    pending.resolve({
      ok: body.ok === true,
      ...(body.error != null ? { error: String(body.error).slice(0, 2000) } : {}),
      ...(state !== undefined ? { state } : {}),
    });
    return send(res, 200, { ok: true });
  }

  /* POST /api/agent/sse-token — mint a short-lived, agent-scoped SSE token
   * (#92). Bearer-authenticated (the /api/ gate above refuses ?token=
   * here); the Agent Bridge fetches this before opening its EventSource,
   * so the long-lived token never appears in a URL. The token is bound to
   * the reserved "__agent__" subject, not to a room, and cannot open any
   * room events route (wrong-scope). Tokenless servers answer 503: there
   * is no secret to mint from, and the bridge opens the stream bare. */
  if (url.pathname === "/api/agent/sse-token") {
    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
    const mut = safeRateCheck(mutationRate, `agent-sse-token|${key}`);
    if (!mut.allowed) {
      securityLog(console.log, "rate_limited", { requestId: reqId, scope: "mutation", action: "agent-sse-token" });
      res.setHeader("Retry-After", Math.ceil(mut.retryAfterMs / 1000));
      return send(res, 429, { error: "Too many requests", requestId: reqId });
    }
    if (!AUTH_TOKEN) {
      return send(res, 503, { error: "SSE tokens unavailable: server runs without a token", requestId: reqId });
    }
    const token = issueSseToken(AUTH_TOKEN, { room: AGENT_SSE_ROOM, scope: AGENT_SSE_SCOPE });
    return send(res, 200, {
      sseToken: token,
      scope: AGENT_SSE_SCOPE,
      ttlMs: SSE_TOKEN_DEFAULT_TTL_MS,
      expiresAt: Date.now() + SSE_TOKEN_DEFAULT_TTL_MS,
    });
  }

  if (url.pathname === "/api/agent/status" && req.method === "GET") {
    // Read budget (G5): 120/min/IP, same as the other cheap GETs.
    if (checkRouteRate(res, reqId, readRate, `agent-status|${key}`, "agent-status")) return;
    return send(res, 200, {
      studios: agentStudioClients.size,
      pending: agentPendingOrders.size,
      updatedAt: new Date().toISOString(),
    });
  }

  if (isAgentEvents && req.method === "GET") {
    const ipCount = agentSsePerIp.get(key) || 0;
    if (ipCount >= AGENT_SSE_MAX_PER_IP) {
      securityLog(console.log, "agent_sse_limit", { requestId: reqId, active: ipCount });
      return send(res, 429, { error: "Too many agent event streams", requestId: reqId });
    }
    agentSsePerIp.set(key, ipCount + 1);

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      ...SECURITY_HEADERS,
      ...(res.obsCors || {}),
    });
    res.write("retry: 2000\n\n");
    res.write(`event: hello\ndata: ${JSON.stringify({ role: "studio", at: Date.now() })}\n\n`);

    agentStudioClients.add(res);
    securityLog(console.log, "agent_stream_open", { requestId: reqId, active: agentStudioClients.size });
    res.on("close", () => {
      agentStudioClients.delete(res);
      const n = (agentSsePerIp.get(key) || 1) - 1;
      if (n <= 0) agentSsePerIp.delete(key);
      else agentSsePerIp.set(key, n);
      securityLog(console.log, "agent_stream_close", { active: agentStudioClients.size });
    });
    return;
  }

  /* ═══════════ Admin — per-user auth management (P0-03 G1/G8) ═══════
     Operator-only endpoints (master token or an admin user; on a tokenless
     dev server the operator is whoever runs it). The admin endpoints are
     the only writers of the user list and the only way to assign project
     ownership or re-grant a central role after the per-user upgrade.
     Every write is persisted before it is acknowledged; a failed persist
     answers 503 and changes nothing in memory. */
  const adminMatch = url.pathname === "/api/admin/users"
    || url.pathname.startsWith("/api/admin/users/")
    || url.pathname.startsWith("/api/admin/projects/")
    || url.pathname.startsWith("/api/admin/rooms/");
  if (adminMatch) {
    // Admin-only: an authenticated non-admin gets 403 (not 401 — the
    // credential was valid, the authority is missing).
    if (reqAuth.kind !== "admin" && reqAuth.kind !== "none") {
      return send(res, 403, { error: "Admin access required", requestId: reqId });
    }
    // Writes share the mutation budget; reads do not consume it.
    if (req.method === "POST") {
      const adminMut = safeRateCheck(mutationRate, `admin|${key}`);
      if (!adminMut.allowed) {
        securityLog(console.log, "rate_limited", { requestId: reqId, scope: "admin" });
        res.setHeader("Retry-After", Math.ceil(adminMut.retryAfterMs / 1000));
        return send(res, 429, { error: "Too many requests", requestId: reqId });
      }
    }
    const readAdminBody = async () => {
      try {
        const raw = await readBody(req);
        return raw ? JSON.parse(raw) : {};
      } catch {
        return null;
      }
    };

    // GET /api/admin/users — list accounts (never with token hashes).
    if (url.pathname === "/api/admin/users" && req.method === "GET") {
      return send(res, 200, { ok: true, users: users.map(publicUser) });
    }

    // POST /api/admin/users — create an account; the token is returned
    // ONCE, in this response only. It is never stored raw or logged.
    if (url.pathname === "/api/admin/users" && req.method === "POST") {
      const body = await readAdminBody();
      if (!body || typeof body !== "object") return send(res, 400, { error: "Invalid JSON body", requestId: reqId });
      const created = createUser(users, { name: body.name, admin: body.admin === true });
      if (created.error) return send(res, 400, { error: created.error, requestId: reqId });
      const next = [...users, created.user];
      const saved = saveUsersFile(usersFile, next);
      if (!saved.ok) {
        return send(res, 503, { error: "User could not be persisted; nothing was created", requestId: reqId });
      }
      users = next;
      securityLog(console.log, "admin_user_created", { requestId: reqId, user: created.user.id, name: created.user.name, admin: created.user.admin });
      return send(res, 201, { ok: true, user: publicUser(created.user), token: created.token });
    }

    // POST /api/admin/users/:id/disable — revoke (or restore) an account.
    // Disabling takes effect on the next request: live SSE streams are
    // not force-closed, but their next central-op is filtered by current
    // membership and their next HTTP call is rejected.
    const disableMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/disable$/);
    if (disableMatch && req.method === "POST") {
      const body = await readAdminBody();
      if (!body || typeof body !== "object" || typeof body.disabled !== "boolean") {
        return send(res, 400, { error: "Body must be { disabled: boolean }", requestId: reqId });
      }
      const target = users.find((u) => u.id === disableMatch[1]);
      if (!target) return send(res, 404, { error: "Unknown user", requestId: reqId });
      const next = users.map((u) => (u.id === target.id ? { ...u, disabled: body.disabled } : u));
      const saved = saveUsersFile(usersFile, next);
      if (!saved.ok) {
        return send(res, 503, { error: "User could not be persisted; nothing changed", requestId: reqId });
      }
      users = next;
      securityLog(console.log, "admin_user_disabled", { requestId: reqId, user: target.id, disabled: body.disabled });
      return send(res, 200, { ok: true, user: publicUser({ ...target, disabled: body.disabled }) });
    }

    // POST /api/admin/projects/:id/members — set a user's project role
    // (owner/editor/viewer). Setting owner transfers ownership: the
    // previous owner, if any, drops to editor. The project must exist.
    const projMembersMatch = url.pathname.match(/^\/api\/admin\/projects\/([^/]+)\/members$/);
    if (projMembersMatch && req.method === "POST") {
      const id = safeDecode(projMembersMatch[1]);
      if (!validId(id)) return send(res, 400, { error: "Invalid project id", requestId: reqId });
      const body = await readAdminBody();
      if (!body || typeof body !== "object") return send(res, 400, { error: "Invalid JSON body", requestId: reqId });
      const userId = typeof body.userId === "string" ? body.userId.trim() : "";
      const role = typeof body.role === "string" ? body.role.trim() : "";
      if (!["owner", "editor", "viewer"].includes(role)) return send(res, 400, { error: "role must be owner, editor or viewer", requestId: reqId });
      if (!userId || (userId !== "__operator__" && !users.some((u) => u.id === userId))) {
        return send(res, 404, { error: "Unknown user", requestId: reqId });
      }
      const project = projects[id];
      if (!project) return send(res, 404, { error: "Project not found", requestId: reqId });
      const members = { ...(project.members || {}) };
      if (role === "owner" && project.ownerId && project.ownerId !== userId) {
        members[project.ownerId] = "editor";
      }
      members[userId] = role;
      project.members = members;
      if (role === "owner") project.ownerId = userId;
      const saved = saveJson(projectsFile, projects);
      if (!saved.ok) {
        return send(res, 503, { error: "Project could not be persisted; nothing changed", requestId: reqId });
      }
      securityLog(console.log, "admin_project_member", { requestId: reqId, project: id, user: userId, role });
      return send(res, 200, { ok: true, project });
    }

    // POST /api/admin/rooms/:room/members — set a user's central role in a
    // room (owner/editor/viewer). The migration path after the per-user
    // upgrade: legacy rooms carry members keyed by bare clientIds, so the
    // first verified user claims ownership on join and the operator
    // re-grants the rest here. The user must exist.
    const roomMembersMatch = url.pathname.match(/^\/api\/admin\/rooms\/([^/]+)\/members$/);
    if (roomMembersMatch && req.method === "POST") {
      const roomId = safeDecode(roomMembersMatch[1]);
      if (!validId(roomId)) return send(res, 400, { error: "Invalid room id", requestId: reqId });
      const body = await readAdminBody();
      if (!body || typeof body !== "object") return send(res, 400, { error: "Invalid JSON body", requestId: reqId });
      const userId = typeof body.userId === "string" ? body.userId.trim() : "";
      const role = typeof body.role === "string" ? body.role.trim() : "";
      if (!["owner", "editor", "viewer"].includes(role)) return send(res, 400, { error: "role must be owner, editor or viewer", requestId: reqId });
      const target = userId === "__operator__"
        ? { id: "__operator__", name: "operator" }
        : users.find((u) => u.id === userId);
      if (!target) return send(res, 404, { error: "Unknown user", requestId: reqId });
      const store = centralStore(roomId);
      sweepCentral(store);
      const r = adminSetRole(store.state, { memberKey: `user:${target.id}`, name: target.name, role });
      if (r.error) return send(res, r.error.status || 400, { error: r.error.error, requestId: reqId });
      store.commit(r.entry);
      store.audit("set_role", { actor: "admin", target: `user:${target.id}`, role });
      broadcast(roomId, "central-op", store.publicEntry(r.entry));
      securityLog(console.log, "admin_room_member", { requestId: reqId, room: roomId, user: target.id, role });
      return send(res, 200, { ok: true, revision: store.state.revision, role });
    }

    return send(res, 404, { error: "Unknown admin action", requestId: reqId });
  }

  /* ═══════════ Central model — server-authoritative worksharing ═══
     POST /api/central/:room/join|leave|role|op|workset|workset-owner|
       borrow|relinquish|borrow-request|borrow-respond|resolve|restore
     GET  /api/central/:room/state|sync?since=N|history|audit
     All routes are behind the /api/ Bearer gate above. Ops are sequenced
     by the server, journalled (fsync) before ack, and broadcast as
     `central-op` events on the room's existing SSE channel. */
  const centralMatch = url.pathname.match(/^\/api\/central\/([^/]+)(?:\/(state|sync|history|audit|join|leave|role|op|workset|workset-owner|borrow|relinquish|borrow-request|borrow-respond|resolve|restore))?$/);
  if (centralMatch) {
    const roomId = decodeURIComponent(centralMatch[1]);
    if (!validId(roomId)) return send(res, 400, { error: "Invalid room id", requestId: reqId });
    const sub = centralMatch[2] || "";
    const store = centralStore(roomId);
    sweepCentral(store);
    getRoom(roomId); // legacy room record so SSE broadcast has a channel

    const centralErr = (status, error) => send(res, status, { error, requestId: reqId });
    const commitAndBroadcast = (r, auditAction, auditDetail = {}) => {
      if (r.error) {
        store.audit("rejected", { kind: auditAction, actor: auditDetail.actor, error: r.error.error, status: r.error.status });
        return centralErr(r.error.status || 400, r.error.error);
      }
      store.commit(r.entry);
      store.audit(auditAction, { actor: r.entry.actor, seq: r.entry.seq, ...auditDetail });
      broadcast(roomId, "central-op", store.publicEntry(r.entry));
      return send(res, 200, {
        ok: true, revision: store.state.revision,
        entry: store.publicEntry(r.entry),
        applied: r.entry.applied || {},
        rejected: r.entry.rejected || {},
        conflicts: r.entry.conflicts || [],
      });
    };

    if (req.method === "GET" && (sub === "state" || sub === "sync" || sub === "history" || sub === "audit" || sub === "")) {
      // Read budget (G5): 120/min/IP for central reads — state/sync are
      // the polling endpoints, so they get their own budget, not the
      // shared mutation budget used by central POSTs.
      if (checkRouteRate(res, reqId, readRate, `central-get|${key}`, "central-get")) return;
      // Per-user rule (P0-03 G1/G8): the model is readable only by its
      // members (any role — viewers read), the operator, or a share
      // session for this room (the gate already verified the share).
      // A non-member gets 404, the same as an unknown room: the room's
      // existence and revision are not disclosed. Join first, then read.
      if (reqAuth.kind === "user" && !store.state.members[`user:${reqAuth.userId}`]) {
        return centralErr(404, "Room not found");
      }
      if (sub === "state" || sub === "") {
        return send(res, 200, { ok: true, ...publicState(store.state) });
      }
      if (sub === "sync") {
        const since = Number(url.searchParams.get("since") || "0");
        if (!Number.isInteger(since) || since < 0) return centralErr(400, "since must be a non-negative integer");
        const { entries, oldestRetainedSeq, truncated } = store.entriesSince(since);
        const out = { ok: true, revision: store.state.revision, oldestRetainedSeq, truncated, entries: entries.map((e) => store.publicEntry(e)) };
        if (truncated) out.state = publicState(store.state);
        return send(res, 200, out);
      }
      if (sub === "history") {
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || "100") || 100));
        const list = store.entries.slice(-limit).map((e) => store.publicEntry(e));
        return send(res, 200, { ok: true, revision: store.state.revision, entries: list });
      }
      if (sub === "audit") {
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || "200") || 200));
        return send(res, 200, { ok: true, entries: store.readAudit(limit) });
      }
    }

    if (req.method === "POST") {
      const mut = mutationRate.check(`central|${key}`);
      if (!mut.allowed) {
        securityLog(console.log, "rate_limited", { requestId: reqId, scope: "central" });
        res.setHeader("Retry-After", Math.ceil(mut.retryAfterMs / 1000));
        return send(res, 429, { error: "Too many requests", requestId: reqId });
      }
      let body = {};
      try {
        const raw = await readBody(req);
        if (raw.length > CENTRAL_MAX_BODY) {
          securityLog(console.log, "body_too_large", { requestId: reqId, route: "central" });
          return send(res, 413, { error: "Payload too large", requestId: reqId });
        }
        body = raw ? JSON.parse(raw) : {};
      } catch (e) {
        return send(res, 400, { error: "Invalid JSON", requestId: reqId });
      }
      const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
      if (!validClientId(clientId)) {
        return send(res, 400, { error: "clientId must be a safe identifier (1-96 characters)", requestId: reqId });
      }
      // The actor is the VERIFIED identity, never the body label: the body
      // clientId is only the per-connection presence label. A user who
      // asserts someone else's clientId gets their own (non-)membership.
      const actor = memberKeyFor(reqAuth, clientId);
      const memberKind = reqAuth.kind === "share" ? "share" : reqAuth.kind === "admin" ? "admin" : reqAuth.kind === "user" ? "user" : "guest";

      if (sub === "join") {
        const r = joinRoom(store.state, { clientId: actor, connClientId: clientId, name: body.name, kind: memberKind, shareRole: reqShare ? reqShare.role : undefined });
        return commitAndBroadcast(r, "join", { actor });
      }
      if (sub === "leave") {
        const r = leaveRoom(store.state, { clientId: actor });
        return commitAndBroadcast(r, "leave", { actor });
      }
      if (sub === "role") {
        const target = typeof body.targetClientId === "string" ? body.targetClientId.trim() : "";
        if (!validClientId(target)) return centralErr(400, "targetClientId must be a safe identifier");
        const r = setRole(store.state, { actor, clientId: target, role: body.role });
        return commitAndBroadcast(r, "set_role", { actor, target });
      }
      if (sub === "op") {
        if (body.type !== "upsert" && body.type !== "delete") {
          return centralErr(400, "type must be 'upsert' or 'delete'");
        }
        const op = {
          opId: body.opId, actor,
          elementId: body.elementId, worksetId: body.worksetId,
          fields: body.fields, baseRevision: body.baseRevision,
        };
        const r = body.type === "delete"
          ? submitDelete(store.state, op)
          : submitUpsert(store.state, op);
        if (r.duplicate) {
          const orig = store.entries.find((e) => e.opId === body.opId);
          return send(res, 200, {
            ok: true, duplicate: true, revision: store.state.revision,
            entry: orig ? store.publicEntry(orig) : null,
            applied: orig ? orig.applied || {} : {},
            conflicts: orig ? orig.conflicts || [] : [],
          });
        }
        return commitAndBroadcast(r, body.type === "delete" ? "delete_element" : "upsert_element", { actor, elementId: body.elementId });
      }
      if (sub === "workset") {
        const r = createWorkset(store.state, { actor, name: body.name, kind: body.kind });
        return commitAndBroadcast(r, "create_workset", { actor });
      }
      if (sub === "workset-owner") {
        const owner = body.owner === null ? null : (typeof body.owner === "string" ? body.owner.trim() : "");
        if (owner !== null && !validClientId(owner)) return centralErr(400, "owner must be a member clientId or null");
        const r = setWorksetOwner(store.state, { actor, worksetId: body.worksetId, owner });
        return commitAndBroadcast(r, "set_workset_owner", { actor });
      }
      if (sub === "borrow") {
        const r = borrowElement(store.state, { actor, elementId: body.elementId, actorName: body.name });
        return commitAndBroadcast(r, "borrow", { actor, elementId: body.elementId });
      }
      if (sub === "relinquish") {
        const r = relinquishBorrow(store.state, { actor, elementId: body.elementId });
        return commitAndBroadcast(r, "relinquish", { actor, elementId: body.elementId });
      }
      if (sub === "borrow-request") {
        const r = submitBorrowRequest(store.state, { actor, elementId: body.elementId });
        return commitAndBroadcast(r, "borrow_request", { actor, elementId: body.elementId });
      }
      if (sub === "borrow-respond") {
        const r = respondBorrowRequest(store.state, { actor, requestId: body.requestId, grant: body.grant === true, message: body.message });
        return commitAndBroadcast(r, "borrow_respond", { actor, requestId: body.requestId });
      }
      if (sub === "resolve") {
        const r = resolveConflict(store.state, { actor, conflictId: body.conflictId, choice: body.choice });
        return commitAndBroadcast(r, "resolve_conflict", { actor, conflictId: body.conflictId });
      }
      if (sub === "restore") {
        const r = restoreToRevision(store.state, store.entries, { actor, revision: body.revision });
        return commitAndBroadcast(r, "restore", { actor, revision: body.revision });
      }
      return send(res, 404, { error: "Unknown central action", requestId: reqId });
    }

    return send(res, 405, { error: "Method not allowed", requestId: reqId });
  }

  if (isConvertRoute(url, req)) {
    await handleConvert(req, res, url, reqId, reqAuth);
    return;
  }

  return send(res, 404, {
    error:
      "Not found. Use /api/projects/:id or /api/rooms/:room or /api/rooms/:room/events or /api/rooms/:room/sse-token or /api/rooms/:room/join or /api/shares or /api/convert or /api/agent/exec or /api/agent/result or /api/agent/status or /api/agent/sse-token or /api/central/:room/{state,sync,history,audit,join,leave,role,op,workset,workset-owner,borrow,relinquish,borrow-request,borrow-respond,resolve,restore}",
  });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((e) => {
    // The request id lives on the response once assigned; without it the
    // error is still answered generically — never with the exception.
    securityLog(console.log, "handler_error", { requestId: res.obsReqId || "unknown", error: String((e && e.name) || "Error") });
    try {
      if (!res.headersSent) send(res, 500, { error: "Internal error", requestId: res.obsReqId });
      else res.destroy();
    } catch { /* response already gone */ }
  });
});

/* ═════════════════════════════════════════════════════════════════════════
   RVT / NWD / NWC → IFC conversion endpoint
   ═════════════════════════════════════════════════════════════════════════

   Uses Autodesk Platform Services (APS, formerly Forge) Model Derivative
   API to convert proprietary BIM files (RVT, NWD, NWC) to IFC format.

   Flow:
     1. Client uploads file via POST /api/convert
     2. Server authenticates with APS (client credentials)
      3. Server uploads to APS OSS bucket
     4. Server submits translation job (output: IFC)
     5. Server returns job URN + status endpoint
     6. Client polls GET /api/convert/:urn/status
     7. When done, client downloads IFC via GET /api/convert/:urn/download
*/

const APS_CLIENT_ID = process.env.APS_CLIENT_ID || "";
const APS_CLIENT_SECRET = process.env.APS_CLIENT_SECRET || "";
const APS_BUCKET = process.env.APS_BUCKET || "openbimstudio-convert";
const conversionJobs = new Map();

async function getAPSToken() {
  if (!APS_CLIENT_ID || !APS_CLIENT_SECRET) return null;
  try {
    const res = await fetch("https://developer.api.autodesk.com/authentication/v1/authenticate", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: APS_CLIENT_ID,
        client_secret: APS_CLIENT_SECRET,
        grant_type: "client_credentials",
        scope: "data:read data:write bucket:read bucket:create",
      }),
    });
    const data = await res.json();
    return data.access_token;
  } catch (e) {
    console.error("[convert] APS auth failed:", e.message);
    return null;
  }
}

function isConvertRoute(url, req) {
  if (url.pathname === "/api/convert" && req.method === "POST") return true;
  return req.method === "GET" && /^\/api\/convert\/[^/]+\/(status|download)$/.test(url.pathname);
}

/** APS manifest fetch with a short per-URN cache (G5). A polling client
 * must not cost one upstream APS call per poll: within
 * CONVERT_MANIFEST_CACHE_MS the cached manifest is reused. Throws on a
 * failed fetch, exactly like the uncached call did — callers answer 500. */
async function fetchApsManifest(urn, token) {
  const now = Date.now();
  const cached = apsManifestCache.get(urn);
  if (cached && now - cached.at < CONVERT_MANIFEST_CACHE_MS) return cached.manifest;
  const manifestRes = await fetch(
    `https://developer.api.autodesk.com/modelderivative/v2/designdata/${urn}/manifest`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const manifest = await manifestRes.json();
  apsManifestCache.set(urn, { at: now, manifest });
  // Bound the cache: drop the oldest entry past 1000 URNs.
  if (apsManifestCache.size > 1000) {
    apsManifestCache.delete(apsManifestCache.keys().next().value);
  }
  return manifest;
}

async function handleConvert(req, res, url, reqId, reqAuth = { kind: "none", userId: null }) {
  const key = clientKey(req, { trustedProxies: TRUSTED_PROXIES });
  // POST /api/convert — upload RVT/NWD/NWC file and start conversion
  if (url.pathname === "/api/convert" && req.method === "POST") {
    // Mutation budget: the per-IP rate is the first line of defence
    // against upload floods (the conversion concurrency cap is the second).
    const budget = safeRateCheck(mutationRate, `convert|${key}`);
    if (!budget.allowed) {
      securityLog(console.log, "rate_limited", { requestId: reqId, scope: "convert" });
      res.setHeader("Retry-After", Math.ceil(budget.retryAfterMs / 1000));
      return send(res, 429, { error: "Too many conversion uploads", requestId: reqId });
    }
    const fileName = safeUploadName(req.headers["x-file-name"]);
    if (!fileName) {
      return send(res, 400, { error: "Unsupported or missing file name (accepted: .rvt .nwd .nwc .ifc .dwg .dxf)", requestId: reqId });
    }
    const fileSize = parseInt(req.headers["content-length"] || "0", 10);

    if (fileSize > MAX_UPLOAD_BODY) return send(res, 413, { error: "File too large", requestId: reqId });

    // Conversion concurrency cap — conversion is expensive (memory + APS quota).
    if (activeConversions >= MAX_CONCURRENT_CONVERSIONS) {
      securityLog(console.log, "convert_busy", { requestId: reqId, active: activeConversions });
      res.setHeader("Retry-After", "30");
      return send(res, 429, { error: "Conversion capacity reached — retry shortly", requestId: reqId });
    }

    // Upload quotas (G6), checked BEFORE the body is consumed: per-IP
    // daily bytes + total bytes on disk. Content-Length is advisory (a
    // chunked upload may omit it), so the same bounds are re-enforced as
    // the streaming cap below, on the actual bytes received.
    const ext = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
    const dailyRemaining = uploadDailyQuota.remaining(key);
    const diskRemaining = Math.max(0, UPLOAD_TOTAL_BYTES - uploadDirUsageBytes(uploadsDir));
    const streamCap = Math.min(MAX_UPLOAD_BODY, dailyRemaining, diskRemaining);
    if (diskRemaining <= 0) {
      securityLog(console.log, "upload_disk_quota", { requestId: reqId });
      return send(res, 507, { error: "Upload storage quota exceeded", requestId: reqId });
    }
    if (dailyRemaining <= 0) {
      securityLog(console.log, "upload_daily_quota", { requestId: reqId });
      res.setHeader("Retry-After", Math.ceil(uploadDailyQuota.retryAfterMs() / 1000));
      return send(res, 429, { error: "Daily upload quota exceeded", requestId: reqId });
    }

    // Stream straight to disk (G6): the upload is never buffered in
    // memory — only the first 4 KB are held, for the signature sniff.
    // A rejected upload leaves no readable file behind (the temp file
    // is removed by the store). Unexpected storage failures throw and
    // reach the handler guard as a generic 500, never a success.
    const stored = await storeUploadStream(uploadsDir, req, { originalName: fileName, ext, maxBytes: streamCap });
    if (!stored.ok) {
      if (stored.reason === "too-large") {
        // Which bound fired: the streaming cap is the smallest of the
        // per-upload, daily-quota and disk-quota bounds.
        if (streamCap === diskRemaining) {
          securityLog(console.log, "upload_disk_quota", { requestId: reqId });
          return send(res, 507, { error: "Upload storage quota exceeded", requestId: reqId });
        }
        if (streamCap === dailyRemaining) {
          securityLog(console.log, "upload_daily_quota", { requestId: reqId });
          res.setHeader("Retry-After", Math.ceil(uploadDailyQuota.retryAfterMs() / 1000));
          return send(res, 429, { error: "Daily upload quota exceeded", requestId: reqId });
        }
        securityLog(console.log, "upload_too_large", { requestId: reqId, name: redactFileName(fileName) });
        return send(res, 413, { error: "File too large", requestId: reqId });
      }
      if (stored.reason === "bad-signature") {
        securityLog(console.log, "upload_signature_rejected", { requestId: reqId, name: redactFileName(fileName), note: stored.note });
        return send(res, 400, { error: "File content does not match its extension", requestId: reqId });
      }
      securityLog(console.log, "upload_read_failed", { requestId: reqId, name: redactFileName(fileName) });
      return send(res, 400, { error: "Upload failed", requestId: reqId });
    }

    // Persist under a SERVER-GENERATED opaque id. The client-supplied name is
    // metadata only — never a storage key, never echoed as a path.
    const meta = stored.meta;
    uploadDailyQuota.record(key, meta.size);
    securityLog(console.log, "upload_stored", { requestId: reqId, uploadId: meta.id, name: redactFileName(fileName), bytes: meta.size, signatureChecked: stored.signatureChecked });

    // Check if APS credentials are configured
    if (!APS_CLIENT_ID || !APS_CLIENT_SECRET) {
      // Fallback: keep the upload for manual conversion. Explicitly NOT sent
      // anywhere; client UI must tell the user this (privacy notice).
      return send(res, 200, {
        ok: true,
        mode: "manual",
        uploadId: meta.id,
        message:
          "APS credentials not configured. File stored for manual conversion. " +
          "Configure APS_CLIENT_ID and APS_CLIENT_SECRET in environment " +
          "to enable automatic RVT→IFC conversion.",
        hint: "In BIM: File → Export → IFC, then import the .ifc here.",
      });
    }

    // APS conversion flow (explicit configuration = explicit consent scope;
    // the client must present the privacy notice before uploading — Phase 3.3).
    activeConversions++;
    try {
      const token = await getAPSToken();
      if (!token) throw new Error("APS authentication failed");

      // The APS OSS PUT still sends from a buffer (the previously proven
      // path): the ingest path no longer buffers 200 MB in memory, but
      // streaming the APS leg itself is follow-up work — the stored file
      // is read back from disk here, only when APS is configured.
      const storedFile = readUpload(uploadsDir, meta.id);
      if (!storedFile) throw new Error("stored upload missing");
      const fileBuffer = storedFile.buffer;

      // 1. Ensure bucket exists
      try {
        await fetch(`https://developer.api.autodesk.com/oss/v2/buckets/${APS_BUCKET}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ bucketKey: APS_BUCKET, policyKey: "transient" }),
        });
      } catch { /* bucket may already exist */ }

      // 2. Upload file to OSS (opaque server-side object key)
      const objectKey = `${meta.id}${ext}`;
      const uploadRes = await fetch(
        `https://developer.api.autodesk.com/oss/v2/buckets/${APS_BUCKET}/objects/${encodeURIComponent(objectKey)}`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/octet-stream",
          },
          body: fileBuffer,
        },
      );
      const uploadData = await uploadRes.json();
      const urn = Buffer.from(uploadData.objectId).toString("base64");

      // 3. Submit translation job (RVT/NWD → IFC)
      await fetch("https://developer.api.autodesk.com/modelderivative/v2/designdata/job", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          input: { urn },
          output: { formats: [{ type: "ifc", views: ["3d"] }] },
        }),
      });

      // 4. Store job info (APS token kept out of logs; job retention sweeps below)
      // Per-user rule (P0-03 G1/G8): the job belongs to the caller — only
      // they (or the operator) may poll it or download its IFC. A second
      // user guessing the URN gets the same 404 as an unknown job.
      conversionJobs.set(urn, {
        urn,
        uploadId: meta.id,
        ext,
        status: "inprogress",
        startedAt: Date.now(),
        token,
        userId: reqAuth.userId,
        kind: reqAuth.kind,
      });

      securityLog(console.log, "convert_started", { requestId: reqId, uploadId: meta.id, name: redactFileName(fileName) });

      return send(res, 200, {
        ok: true,
        mode: "aps",
        urn,
        status: "inprogress",
        message: "Uploaded. Conversion to IFC started. Poll /api/convert/:urn/status for progress.",
      });
    } catch (e) {
      securityLog(console.log, "convert_failed", { requestId: reqId, detail: String(e && e.message || e) });
      return send(res, 500, { error: "Conversion failed", requestId: reqId });
    } finally {
      activeConversions--;
    }
  }

  // GET /api/convert/:urn/status|download — 60/min/IP (G5). The check
  // runs before the job lookup, so polling unknown URNs is budgeted too.
  if (req.method === "GET") {
    if (checkRouteRate(res, reqId, convertReadRate, `convert-read|${key}`, "convert-read")) return;
  }

  // GET /api/convert/:urn/status — check conversion status
  const convertMatch = url.pathname.match(/^\/api\/convert\/([^/]+)\/status$/);
  if (convertMatch && req.method === "GET") {
    const urn = decodeURIComponent(convertMatch[1]);
    if (!/^[A-Za-z0-9_=-]{1,300}$/.test(urn)) return send(res, 400, { error: "Invalid job id" });
    const job = conversionJobs.get(urn);

    if (!job) return send(res, 404, { error: "Unknown conversion job" });
    // Per-user rule (P0-03 G1/G8): a job belongs to its creator.
    if (job.userId && job.userId !== reqAuth.userId && reqAuth.kind !== "admin") {
      return send(res, 404, { error: "Unknown conversion job" });
    }

    try {
      const manifest = await fetchApsManifest(urn, job.token);

      const status = manifest.status; // "pending" | "inprogress" | "success" | "failed"
      const progress = manifest.progress || "0%";

      if (status === "success") {
        // Find the IFC derivative
        const ifcDerivative = manifest.derivatives?.find((d) => d.outputType === "ifc");
        job.status = "success";
        job.ifcUrn = ifcDerivative?.urn || urn;
        securityLog(console.log, "convert_completed", { uploadId: job.uploadId });
      } else if (status === "failed") {
        job.status = "failed";
        securityLog(console.log, "convert_job_failed", { uploadId: job.uploadId });
      }

      return send(res, 200, {
        urn,
        uploadId: job.uploadId,
        status,
        progress,
        message: status === "success"
          ? "Conversion complete. Use /api/convert/:urn/download to get the IFC."
          : status === "failed"
          ? "Conversion failed. Check APS dashboard for details."
          : `Converting: ${progress}`,
      });
    } catch (e) {
      securityLog(console.log, "convert_status_failed", { detail: String(e && e.message || e) });
      return send(res, 500, { error: "Status check failed" });
    }
  }

  // GET /api/convert/:urn/download — download converted IFC
  const downloadMatch = url.pathname.match(/^\/api\/convert\/([^/]+)\/download$/);
  if (downloadMatch && req.method === "GET") {
    const urn = decodeURIComponent(downloadMatch[1]);
    if (!/^[A-Za-z0-9_=-]{1,300}$/.test(urn)) return send(res, 400, { error: "Invalid job id" });
    const job = conversionJobs.get(urn);

    if (!job) return send(res, 404, { error: "Unknown conversion job" });
    // Per-user rule (P0-03 G1/G8): a job belongs to its creator.
    if (job.userId && job.userId !== reqAuth.userId && reqAuth.kind !== "admin") {
      return send(res, 404, { error: "Unknown conversion job" });
    }
    if (job.status !== "success") return send(res, 400, { error: "Conversion not complete" });

    try {
      // Get the manifest to find the IFC derivative URL (cached ~10 s,
      // so a status poll just before the download does not re-fetch).
      const manifest = await fetchApsManifest(urn, job.token);

      const ifcDerivative = manifest.derivatives?.find((d) => d.outputType === "ifc");
      if (!ifcDerivative) return send(res, 404, { error: "IFC derivative not found" });

      // Download the IFC file from APS
      const ifcRes = await fetch(
        `https://developer.api.autodesk.com/modelderivative/v2/designdata/${urn}/manifest/${ifcDerivative.urn}`,
        { headers: { Authorization: `Bearer ${job.token}` } },
      );
      const ifcBuffer = Buffer.from(await ifcRes.arrayBuffer());

      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${job.uploadId}.ifc"`,
        "Content-Length": ifcBuffer.length,
      });
      res.end(ifcBuffer);

      // Clean up job + the stored upload after a successful download
      // (retention policy: downloaded temporary files are deleted).
      conversionJobs.delete(urn);
      try { fs.rmSync(path.join(uploadsDir, job.uploadId), { force: true }); } catch { /* */ }
      try { fs.rmSync(path.join(uploadsDir, `${job.uploadId}.json`), { force: true }); } catch { /* */ }
      securityLog(console.log, "convert_downloaded", { uploadId: job.uploadId });
      return;
    } catch (e) {
      securityLog(console.log, "convert_download_failed", { detail: String(e && e.message || e) });
      return send(res, 500, { error: "Download failed" });
    }
  }
}

/* Retention sweep (Phase 1.3): expired uploads + stale conversion jobs. */
setInterval(() => {
  const removed = sweepExpired(uploadsDir, UPLOAD_RETENTION_MS);
  if (removed.length) {
    securityLog(console.log, "upload_retention_sweep", { removed: removed.length });
  }
  // Drop stale APS manifest cache entries (the per-URN cache is ~10 s,
  // so anything older is dead weight).
  const now = Date.now();
  for (const [urn, entry] of apsManifestCache) {
    if (now - entry.at > CONVERT_MANIFEST_CACHE_MS) apsManifestCache.delete(urn);
  }
  for (const [urn, job] of conversionJobs) {
    if (now - Number(job.startedAt || 0) > UPLOAD_RETENTION_MS) {
      conversionJobs.delete(urn);
      try { fs.rmSync(path.join(uploadsDir, job.uploadId), { force: true }); } catch { /* */ }
      try { fs.rmSync(path.join(uploadsDir, `${job.uploadId}.json`), { force: true }); } catch { /* */ }
    }
  }
}, 10 * 60_000).unref();

server.listen(PORT, HOST, () => {
  console.log(
    `[collab] Open BIM Studio server running on http://${HOST}:${PORT}` + (AUTH_TOKEN ? " (token required)" : ""),
  );
  if (process.env.PORT === "0" && server.address() && typeof server.address() === "object") {
    // Ephemeral-port mode for integration tests.
    console.log(`[collab] PORT=${server.address().port}`);
  }
  console.log(`[collab] Projects API:   /api/projects/:id`);
  console.log(`[collab] Rooms API:      /api/rooms/:room`);
  console.log(`[collab] Live SSE API:   /api/rooms/:room/events`);
  console.log(`[collab] Shares API:     /api/shares (create/list/revoke; ?share= opens a room)`);
  console.log(`[collab] Convert API:    /api/convert (RVT/NWD → IFC)`);
});

// Protect the HTTP parser from slow-client and idle-connection exhaustion.
// Uploads are still bounded by MAX_UPLOAD_BODY and can use the full request timeout.
server.requestTimeout = Number(process.env.OBS_REQUEST_TIMEOUT_MS || 120_000);
server.headersTimeout = Number(process.env.OBS_HEADERS_TIMEOUT_MS || 15_000);
server.keepAliveTimeout = Number(process.env.OBS_KEEPALIVE_TIMEOUT_MS || 5_000);

